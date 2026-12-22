/** SessionEnd hook - captures session metadata and triggers extraction */

import { storage } from "../storage/index.js";
import { detectProject } from "../project-detection/index.js";
import { redactor } from "../privacy/index.js";
import { getConfig } from "../config/index.js";
import { runExtraction } from "../extractor/index.js";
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
  const config = getConfig();

  if (!config.hooks.enabled) return;

  const endedAt = new Date().toISOString();
  const startedAt = new Date(sessionData.startedAt);
  const durationMs = Date.now() - startedAt.getTime();

  // Build session meta (always save session log)
  const meta: SessionMeta = {
    id: sessionData.id,
    projectSlug: sessionData.projectSlug,
    startedAt: sessionData.startedAt,
    endedAt,
    durationMs,
    commands: sessionData.commands.map(redactCommand),
    filesEdited: sessionData.filesEdited,
    errors: sessionData.errors.map(redactError),
    workingDirectory: sessionData.workingDirectory,
  };

  // Redact sensitive data
  const redactedMeta = redactor.redactObject(meta);

  // Save session log
  await storage.writeSession(redactedMeta);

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
    runExtraction(redactedMeta).catch(err => {
      console.error("[TheBigBrain] Extraction failed:", err);
    });
  }

  console.log(`[TheBigBrain] Session ${sessionData.id} saved (${durationMs}ms, ${sessionData.commands.length} commands)`);
}

function redactCommand(cmd: CommandRecord): CommandRecord {
  return {
    ...cmd,
    command: redactor.redact(cmd.command),
  };
}

function redactError(err: ErrorRecord): ErrorRecord {
  return {
    ...err,
    message: redactor.redact(err.message),
    stack: err.stack ? redactor.redact(err.stack) : undefined,
  };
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