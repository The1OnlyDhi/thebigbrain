/** SessionEnd hook - captures session metadata and triggers extraction */

import { storage } from "../storage/index.js";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { redactor } from "../privacy/index.js";
import { getConfig } from "../config/index.js";
import { runExtraction } from "../extractor/index.js";
import { extractRules } from "../extractor/rule-based.js";
import type { SessionMeta, CommandRecord, FileEditRecord, ErrorRecord } from "../types.js";

interface SessionData {
  id: string;
  projectSlug: string;
  startedAt: string;
  commands: CommandRecord[];
  filesEdited: FileEditRecord[];
  errors: ErrorRecord[];
  workingDirectory: string;
}

export async function handleSessionEnd(sessionData: SessionData): Promise<void> {
  storage.clearSessionContext(sessionData.id);
  const config = getConfig();

  if (!config.hooks.enabled) return;

  const { detectProject } = await import("../project-detection/index.js");
  const project = detectProject(sessionData.workingDirectory);
  await storage.prepareProject(project);
  const projectId = project.id;

  const endedAt = new Date().toISOString();
  const startedAt = new Date(sessionData.startedAt);
  const durationMs = Date.now() - startedAt.getTime();

  // Build session meta (always save session log)
  const meta: SessionMeta = {
    id: sessionData.id,
    projectSlug: projectId,
    startedAt: sessionData.startedAt,
    endedAt,
    durationMs,
    commands: sessionData.commands,
    filesEdited: sessionData.filesEdited,
    errors: sessionData.errors,
    workingDirectory: sessionData.workingDirectory,
  };

  // Redact sensitive data
  const redactedMeta = config.privacy.enabled
    ? {
        ...meta,
        commands: sessionData.commands.map(command => redactor.redactObject(command)),
        errors: sessionData.errors.map(error => redactor.redactObject(error)),
        filesEdited: sessionData.filesEdited.map(edit => {
          const path = relative(
            sessionData.workingDirectory,
            resolve(sessionData.workingDirectory, edit.path)
          );
          return {
            ...edit,
            path: path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)
              ? "[REDACTED_EXTERNAL_PATH]"
              : redactor.redact(path),
          };
        }),
        workingDirectory: ".",
      }
    : meta;

  // Save session metadata and append the readable session log
  await storage.writeSession(redactedMeta);
  const logKnowledge = config.extraction.enabled && config.extraction.ruleBased
    ? extractRules(redactedMeta)
    : undefined;
  await storage.appendSessionLog(redactedMeta, logKnowledge);

  // Check minimum duration for extraction
  if (durationMs < config.extraction.minSessionDurationMs) {
    console.log("[TheBigBrain] Session too short, skipping extraction");
    console.log(`[TheBigBrain] Session ${sessionData.id} saved (${durationMs}ms, ${sessionData.commands.length} commands)`);
    return;
  }

  // Check minimum commands for extraction
  if (sessionData.commands.length < config.extraction.minCommandsForExtraction) {
    console.log("[TheBigBrain] Not enough commands, skipping extraction");
    console.log(`[TheBigBrain] Session ${sessionData.id} saved (${durationMs}ms, ${sessionData.commands.length} commands)`);
    return;
  }

  // Trigger extraction (async, don't block)
  if (config.extraction.enabled) {
    runExtraction(redactedMeta).catch(() => {
      console.error("[TheBigBrain] Extraction failed.");
    });
  }

  console.log(`[TheBigBrain] Session ${sessionData.id} saved (${durationMs}ms, ${sessionData.commands.length} commands)`);
}

/** Helper to collect session data during a session */
export class SessionCollector {
  private data: SessionData;

  constructor(sessionId: string, projectSlug: string, workingDirectory: string) {
    this.data = {
      id: sessionId,
      projectSlug,
      startedAt: new Date().toISOString(),
      commands: [],
      filesEdited: [],
      errors: [],
      workingDirectory,
    };
  }

  addCommand(command: string, exitCode?: number, durationMs?: number): void {
    this.data.commands.push({
      command,
      timestamp: new Date().toISOString(),
      exitCode,
      durationMs,
    });
  }

  addFileEdit(path: string, operation: "create" | "edit" | "delete", linesChanged?: number): void {
    this.data.filesEdited.push({
      path,
      timestamp: new Date().toISOString(),
      operation,
      linesChanged,
    });
  }

  addError(message: string, source?: string, stack?: string): void {
    this.data.errors.push({
      message,
      timestamp: new Date().toISOString(),
      source,
      stack,
    });
  }

  getData(): SessionData {
    return { ...this.data };
  }
}
