/** Session data collector - runs in-process during a session */

import { randomUUID } from "crypto";
import { detectProject } from "../project-detection/index.js";
import { getConfig } from "../config/index.js";
import { handleSessionEnd } from "./session-end.js";
import type { CommandRecord, FileEditRecord, ErrorRecord } from "../types.js";

interface SessionData {
  id: string;
  projectSlug: string;
  startedAt: string;
  commands: CommandRecord[];
  filesEdited: FileEditRecord[];
  errors: ErrorRecord[];
  workingDirectory: string;
}

export class SessionCollector {
  private sessionId: string;
  private projectSlug: string;
  private workingDirectory: string;
  private startedAt: string;
  private commands: CommandRecord[] = [];
  private filesEdited: FileEditRecord[] = [];
  private errors: ErrorRecord[] = [];
  private isActive: boolean = false;

  constructor(workingDirectory?: string) {
    this.workingDirectory = workingDirectory || process.cwd();
    this.projectSlug = detectProject(this.workingDirectory).slug;
    this.sessionId = randomUUID();
    this.startedAt = new Date().toISOString();
  }

  start(): void {
    this.isActive = true;
    console.log(`[TheBigBrain] Session started: ${this.sessionId} (project: ${this.projectSlug})`);
  }

  addCommand(command: string, exitCode?: number, durationMs?: number): void {
    if (!this.isActive) return;
    this.commands.push({
      command,
      timestamp: new Date().toISOString(),
      exitCode,
      durationMs,
    });
  }

  addFileEdit(path: string, operation: "create" | "edit" | "delete", linesChanged?: number): void {
    if (!this.isActive) return;
    this.filesEdited.push({
      path,
      timestamp: new Date().toISOString(),
      operation,
      linesChanged,
    });
  }

  addError(message: string, source?: string, stack?: string): void {
    if (!this.isActive) return;
    this.errors.push({
      message,
      timestamp: new Date().toISOString(),
      source,
      stack,
    });
  }

  async end(): Promise<void> {
    if (!this.isActive) return;
    this.isActive = false;

    const sessionData: SessionData = {
      id: this.sessionId,
      projectSlug: this.projectSlug,
      startedAt: this.startedAt,
      commands: this.commands,
      filesEdited: this.filesEdited,
      errors: this.errors,
      workingDirectory: this.workingDirectory,
    };

    await handleSessionEnd(sessionData);
    console.log(`[TheBigBrain] Session ended: ${this.sessionId}`);
  }

  getSessionId(): string {
    return this.sessionId;
  }

  getProjectSlug(): string {
    return this.projectSlug;
  }

  isSessionActive(): boolean {
    return this.isActive;
  }
}

// Global session collector instance (for single active session)
let globalCollector: SessionCollector | null = null;

export function startSession(workingDirectory?: string): SessionCollector {
  if (globalCollector && globalCollector.isSessionActive()) {
    console.warn("[TheBigBrain] Session already active, ending previous session");
    globalCollector.end().catch(console.error);
  }
  globalCollector = new SessionCollector(workingDirectory);
  globalCollector.start();
  return globalCollector;
}

export function getCurrentSession(): SessionCollector | null {
  return globalCollector;
}

export async function endSession(): Promise<void> {
  if (globalCollector) {
    await globalCollector.end();
    globalCollector = null;
  }
}

export function recordCommand(command: string, exitCode?: number, durationMs?: number): void {
  globalCollector?.addCommand(command, exitCode, durationMs);
}

export function recordFileEdit(path: string, operation: "create" | "edit" | "delete", linesChanged?: number): void {
  globalCollector?.addFileEdit(path, operation, linesChanged);
}

export function recordError(message: string, source?: string, stack?: string): void {
  globalCollector?.addError(message, source, stack);
}