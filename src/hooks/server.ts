// Type-only: Plugin.define is an identity helper, and a runtime import would put
// @opencode/plugin's transitive npm tooling in production dependencies.
import type * as OpenCodePlugin from "@opencode/plugin";

type PluginDefinition = Parameters<(typeof OpenCodePlugin.Plugin)["define"]>[0];

const plugin: PluginDefinition = {
  id: "thebigbrain",
  async setup(ctx) {
    await ctx.command.transform(editor => {
      editor.add({
        name: "brain-context",
        description: "Set temporary task context for this chat",
        async execute({ sessionID, prompt }) {
          const { getConfig } = await import("../config/index.js");
          if (!getConfig().hooks.enabled) throw new Error("TheBigBrain memory is disabled.");

          const text = prompt.text.trim();
          if (!text || Buffer.byteLength(text) > 360 || /[\r\n]/.test(text)) {
            throw new Error("Usage: /brain-context <one line, up to 360 UTF-8 bytes>");
          }
          const { storage } = await import("../storage/index.js");
          const session = await ctx.session.get({ sessionID });
          if (session.time.archived) throw new Error("Restore the session before setting task context.");
          await storage.writeSessionContext(sessionID, text);
        },
      });
      editor.add({
        name: "brain-remember",
        description: "Save a short note for future chats in this project",
        async execute({ sessionID, prompt }) {
          const { getConfig } = await import("../config/index.js");
          const config = getConfig();
          if (!config.hooks.enabled || !config.contextInjection.includeProjectContext) {
            throw new Error("TheBigBrain project memory is disabled.");
          }

          const note = prompt.text.trim();
          if (!note || note.length > 500 || /[\r\n]/.test(note)) {
            throw new Error("Usage: /brain-remember <one line, up to 500 characters>");
          }

          const { detectProject } = await import("../project-detection/index.js");
          const session = await ctx.session.get({ sessionID });
          const project = detectProject(session.location.directory);
          if (!project.id) throw new Error("Could not identify this project.");

          const { redactor } = await import("../privacy/index.js");
          const clean = redactor.redact(note).replace(/\s+/g, " ").trim();
          if (!clean) throw new Error("Nothing remained after redaction.");

          const { storage } = await import("../storage/index.js");
          await storage.prepareProject(project);
          if (!storage.readProjectNotes(project.id).split(/\r?\n/).includes(`- ${clean}`)) {
            storage.appendProjectNote(project.id, clean);
          }
          await ctx.session.synthetic({ sessionID, text: "TheBigBrain saved a note for this project." });
        },
      });
    });

    await ctx.session.hook("context", async event => {
      try {
        const { getConfig } = await import("../config/index.js");
        if (!getConfig().hooks.enabled) return;

        const { handleSessionStart } = await import("./session-start.js");
        const session = await ctx.session.get({ sessionID: event.sessionID });
        const { systemPromptAddition } = await handleSessionStart(session.location.directory, event.sessionID);
        if (systemPromptAddition) {
          event.system.push({
            type: "text",
            text: systemPromptAddition,
          });
        }
      } catch {
        console.warn("[TheBigBrain] Could not load local memory; continuing without it.");
      }
    });

    await ctx.session.hook("experimental.idle", async event => {
      try {
        const { captureChatSession } = await import("./capture.js");
        await captureChatSession({
          session: ctx.session,
        }, event.sessionID);
      } catch {
        console.warn("[TheBigBrain] Could not capture session memory.");
      }
    });

    const lifecycle = new AbortController();
    const events = ctx.event.subscribe({
      types: ["session.archived", "session.deleted"],
      signal: lifecycle.signal,
    });
    void (async () => {
      for await (const event of events) {
        try {
          const { storage } = await import("../storage/index.js");
          storage.clearSessionContext(event.data.sessionID);
        } catch {
          console.warn("[TheBigBrain] Could not clear temporary session context.");
        }
      }
    })().catch(() => {
      if (!lifecycle.signal.aborted) console.warn("[TheBigBrain] Session context cleanup subscription stopped.");
    });
    return () => lifecycle.abort();
  },
};

export default plugin;
