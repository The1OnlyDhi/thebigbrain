/** TheBigBrain - Main entry point */

export { BrainStorage, storage } from "./storage/index.js";
export { PrivacyRedactor, redactor } from "./privacy/index.js";
export { detectProject, registerProject } from "./project-detection/index.js";
export { handleSessionStart, handleSessionEnd, SessionCollector } from "./hooks/index.js";
export { runExtraction } from "./extractor/index.js";
export { loadConfig, getConfig, resolveStoragePath } from "./config/index.js";

export type {
  Config,
  ProjectInfo,
  SessionMeta,
  ExtractedKnowledge,
  ProjectContext,
  Convention,
  Decision,
  Pattern,
  Gotcha,
  ToolUsage,
} from "./types.js";