/** Hooks entry point */

export { handleSessionStart } from "./session-start.js";
export type { InjectedContext } from "./session-start.js";
export { handleSessionEnd } from "./session-end.js";
export { SessionCollector, startSession, getCurrentSession, endSession, recordCommand, recordFileEdit, recordError } from "./session-collector.js";