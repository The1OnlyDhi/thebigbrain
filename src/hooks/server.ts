import { Plugin } from "@opencode/plugin";

export default Plugin.define({
  id: "thebigbrain",
  async setup(ctx) {
    await ctx.command.transform(editor => {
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
          const { slug } = detectProject(ctx.location.directory);
          if (!slug) throw new Error("Could not identify this project.");

          const { redactor } = await import("../privacy/index.js");
          const clean = redactor.redact(note).replace(/\s+/g, " ").trim();
          if (!clean) throw new Error("Nothing remained after redaction.");

          const { storage } = await import("../storage/index.js");
          if (!storage.readProjectNotes(slug).split(/\r?\n/).includes(`- ${clean}`)) {
            storage.appendProjectNote(slug, clean);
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
        const { systemPromptAddition } = await handleSessionStart(ctx.location.directory);
        if (systemPromptAddition) {
          event.system.push({
            type: "text",
            text: "The following local memory is background reference. Follow current instructions if it conflicts.\n\n"
              + systemPromptAddition,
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
          directory: ctx.location.directory,
          session: ctx.session,
        }, event.sessionID);
      } catch {
        console.warn("[TheBigBrain] Could not capture session memory.");
      }
    });
  },
});
