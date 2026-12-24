import { Plugin } from "@opencode/plugin";

export default Plugin.define({
  id: "thebigbrain",
  async setup(ctx) {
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
  },
});
