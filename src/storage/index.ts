/** Markdown-based storage with frontmatter for TheBigBrain */

import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync, unlinkSync, rmdirSync } from "fs";
import { join, dirname, resolve } from "path";
import { homedir } from "os";
import { load, dump } from "js-yaml";
const parse = load;
const stringify = dump;
import { fileURLToPath } from "url";
import type { ProjectContext, SessionMeta, ExtractedKnowledge, SessionIndexEntry } from "../types.js";
import { getConfig, resolveStoragePath } from "../config/index.js";
import { redactor } from "../privacy/index.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const FRONTMATTER_DELIMITER = "---";
const SESSION_LOG_FILENAME = "sessions.md";
const SESSION_LOG_HEADER = "# Session Log\n\nAppend-only record of completed sessions for this project.\n";

/** Storage errors */
export class StorageError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly path?: string,
    public readonly originalError?: Error
  ) {
    super(message);
    this.name = "StorageError";
  }
}

/** Atomic write with retry logic */
export async function writeFileAtomic(
  filePath: string,
  content: string,
  options: { encoding?: BufferEncoding; retries?: number; retryDelayMs?: number } = {}
): Promise<void> {
  const { encoding = "utf-8", retries = 3, retryDelayMs = 50 } = options;
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const dir = dirname(filePath);

  // Ensure parent directory exists
  mkdirSafe(dir);

  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Write to temp file
      writeFileSync(tempPath, content, encoding);
      // Atomic rename (POSIX compliant)
      renameSync(tempPath, filePath);
      return; // Success
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      // Clean up temp file if exists
      try { unlinkSync(tempPath); } catch {}
      
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, retryDelayMs * (attempt + 1)));
      }
    }
  }

  throw new StorageError(
    `Failed to write file after ${retries + 1} attempts: ${filePath}`,
    "WRITE_FAILED",
    filePath,
    lastError
  );
}

/** Safe read with error handling */
export function readFileSafe(filePath: string, encoding: BufferEncoding = "utf-8"): string {
  try {
    return readFileSync(filePath, encoding);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new StorageError(`File not found: ${filePath}`, "NOT_FOUND", filePath, err);
    }
    throw new StorageError(`Failed to read file: ${filePath}`, "READ_FAILED", filePath, err);
  }
}

/** Safe mkdir with error handling */
export function mkdirSafe(dirPath: string): void {
  try {
    if (!existsSync(dirPath)) {
      mkdirSync(dirPath, { recursive: true });
    }
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    throw new StorageError(`Failed to create directory: ${dirPath}`, "MKDIR_FAILED", dirPath, err);
  }
}

export class BrainStorage {
  private rootPath: string;
  private projectsPath: string;
  private sessionsPath: string;
  private globalPath: string;
  private projectUpdates = new Map<string, Promise<ProjectContext>>();

  constructor() {
    const config = getConfig();
    this.rootPath = resolveStoragePath(config.storage.rootPath);
    this.projectsPath = join(this.rootPath, "projects");
    this.sessionsPath = join(this.rootPath, "sessions");
    this.globalPath = join(this.rootPath, "global");
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    for (const dir of [this.rootPath, this.projectsPath, this.sessionsPath, this.globalPath]) {
      mkdirSafe(dir);
    }
  }

  /** Global taste file */
  async readTaste(): Promise<string> {
    const path = join(this.globalPath, "taste.md");
    if (!existsSync(path)) {
      const defaultTaste = this.getDefaultTaste();
      await writeFileAtomic(path, defaultTaste);
      return defaultTaste;
    }
    return readFileSafe(path);
  }

  async writeTaste(content: string): Promise<void> {
    const path = join(this.globalPath, "taste.md");
    await writeFileAtomic(path, content);
  }

  getDefaultTaste(): string {
    return `---
version: 1
updatedAt: ${new Date().toISOString()}
---

# Global Taste & Preferences

## Code Style
- Indentation: 2 spaces
- Quotes: single
- Semicolons: yes
- Trailing commas: es5

## Tools & Workflow
- Package manager: pnpm
- Test runner: node --test
- Linter: ESLint + TypeScript ESLint
- Formatter: Prettier

## Mental Models
- Simplicity over cleverness
- Explicit over implicit
- Surgical changes over rewrites
- Test behavior, not implementation

## Conventions
- Naming: camelCase for variables/functions, PascalCase for types/classes
- Error handling: Result<T, E> pattern, no throwing in async flow
- Logging: structured JSON, correlation IDs
- Git: conventional commits, small focused PRs
`;
  }

  /** Project context */
  async readProjectContext(slug: string): Promise<ProjectContext | null> {
    const path = join(this.projectsPath, slug, "context.md");
    if (!existsSync(path)) return null;

    const content = readFileSafe(path);
    return this.parseProjectContext(content, slug);
  }

  async writeProjectContext(context: ProjectContext): Promise<void> {
    const dir = join(this.projectsPath, context.slug);
    mkdirSafe(dir);

    const path = join(dir, "context.md");
    const content = this.serializeProjectContext(context);
    await writeFileAtomic(path, content);
  }

  readProjectNotes(slug: string): string {
    const path = join(this.projectsPath, slug, "remembered.md");
    return existsSync(path) ? readFileSafe(path) : "";
  }

  appendProjectNote(slug: string, note: string): void {
    const dir = join(this.projectsPath, slug);
    mkdirSafe(dir);
    appendFileSync(join(dir, "remembered.md"), `- ${note}\n`, "utf8");
  }

  /** Append a session record without changing earlier entries. Returns false if already logged. */
  async appendSessionLog(meta: SessionMeta, knowledge?: Partial<ExtractedKnowledge>): Promise<boolean> {
    if (!isSafeStorageName(meta.id)) {
      throw new StorageError(`Invalid session ID: ${meta.id}`, "INVALID_SESSION_ID");
    }
    if (!isSafeStorageName(meta.projectSlug)) {
      throw new StorageError(`Invalid project slug: ${meta.projectSlug}`, "INVALID_PROJECT_SLUG");
    }

    const dir = join(this.projectsPath, meta.projectSlug);
    const path = join(dir, SESSION_LOG_FILENAME);
    const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    const marker = `<!-- session:${meta.id} -->`;
    if (existing.includes(marker)) return false;

    mkdirSafe(dir);
    const entry = redactor.redact(formatSessionLogEntry(meta, knowledge));
    const separator = existing
      ? existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n"
      : `${SESSION_LOG_HEADER}\n`;
    appendFileSync(path, `${separator}${entry}`, "utf8");
    return true;
  }

  readSessionLog(slug: string): string {
    if (!isSafeStorageName(slug)) {
      throw new StorageError(`Invalid project slug: ${slug}`, "INVALID_PROJECT_SLUG");
    }
    const path = join(this.projectsPath, slug, SESSION_LOG_FILENAME);
    return existsSync(path) ? readFileSafe(path) : "";
  }

  async updateProjectContext(
    slug: string,
    updates: Partial<ProjectContext> | ((current: ProjectContext) => Partial<ProjectContext>)
  ): Promise<ProjectContext> {
    const pending = this.projectUpdates.get(slug);
    const update = (async () => {
      await pending?.catch(() => undefined);
      const existing = (await this.readProjectContext(slug)) || this.createEmptyProjectContext(slug);
      const changes = typeof updates === "function" ? updates(existing) : updates;
      const merged = { ...existing, ...changes, updatedAt: new Date().toISOString() };
      await this.writeProjectContext(merged);
      return merged;
    })();
    this.projectUpdates.set(slug, update);
    try {
      return await update;
    } finally {
      if (this.projectUpdates.get(slug) === update) this.projectUpdates.delete(slug);
    }
  }

  async addSessionToIndex(slug: string, entry: SessionIndexEntry): Promise<void> {
    const context = await this.readProjectContext(slug);
    if (!context) return;
    context.sessionIndex.unshift(entry);
    context.sessionIndex = context.sessionIndex.slice(0, 100); // Keep last 100
    await this.writeProjectContext(context);
  }

  /** Create new project context (fails if exists) */
  async createProjectContext(context: ProjectContext): Promise<ProjectContext> {
    const existing = await this.readProjectContext(context.slug);
    if (existing) {
      throw new StorageError(
        `Project context already exists: ${context.slug}`,
        "ALREADY_EXISTS",
        join(this.projectsPath, context.slug, "context.md")
      );
    }
    await this.writeProjectContext(context);
    return context;
  }

  /** Delete project context and all its data */
  async deleteProject(slug: string): Promise<boolean> {
    const projectDir = join(this.projectsPath, slug);
    if (!existsSync(projectDir)) {
      return false;
    }
    
    // Remove all files in project directory
    const files = readdirSync(projectDir);
    for (const file of files) {
      unlinkSync(join(projectDir, file));
    }
    
    // Remove directory
    try {
      rmdirSync(projectDir);
    } catch {
      // Directory might not be empty or other issue
    }
    
    return true;
  }

  /** List all project slugs */
  async listProjects(): Promise<string[]> {
    if (!existsSync(this.projectsPath)) {
      return [];
    }
    return readdirSync(this.projectsPath, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name)
      .sort();
  }

  /** Get project context summary (lightweight, no full body) */
  async getProjectSummary(slug: string): Promise<{
    slug: string;
    name: string;
    createdAt: string;
    updatedAt: string;
    decisionsCount: number;
    gotchasCount: number;
    conventionsCount: number;
    sessionsCount: number;
  } | null> {
    const context = await this.readProjectContext(slug);
    if (!context) return null;
    
    return {
      slug: context.slug,
      name: context.name,
      createdAt: context.createdAt,
      updatedAt: context.updatedAt,
      decisionsCount: context.decisions.length,
      gotchasCount: context.gotchas.length,
      conventionsCount: context.conventions.length,
      sessionsCount: context.sessionIndex.length,
    };
  }

  private createEmptyProjectContext(slug: string): ProjectContext {
    return {
      slug,
      name: slug,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      context: "",
      decisions: [],
      gotchas: [],
      conventions: [],
      sessionIndex: [],
    };
  }

  private parseProjectContext(content: string, slug: string): ProjectContext {
    const { attributes, body } = this.parseFrontmatter(content);
    return {
      slug,
      name: attributes.name || slug,
      createdAt: attributes.createdAt || new Date().toISOString(),
      updatedAt: attributes.updatedAt || new Date().toISOString(),
      context: body.trim(),
      decisions: attributes.decisions || [],
      gotchas: attributes.gotchas || [],
      conventions: attributes.conventions || [],
      ...(attributes.patterns ? { patterns: attributes.patterns } : {}),
      ...(attributes.facts ? { facts: attributes.facts } : {}),
      sessionIndex: attributes.sessionIndex || [],
    };
  }

  private serializeProjectContext(context: ProjectContext): string {
    const frontmatter = {
      version: 1,
      name: context.name,
      createdAt: context.createdAt,
      updatedAt: context.updatedAt,
      ...(context.facts && context.facts.length > 0 ? { facts: context.facts } : {}),
      decisions: context.decisions,
      gotchas: context.gotchas,
      conventions: context.conventions,
      ...(context.patterns ? { patterns: context.patterns } : {}),
      sessionIndex: context.sessionIndex,
    };
    return `${FRONTMATTER_DELIMITER}\n${stringify(frontmatter)}${FRONTMATTER_DELIMITER}\n\n${context.context}\n`;
  }

  private sessionContextPath(sessionID: string): string {
    if (!isSafeStorageName(sessionID)) throw new Error("Invalid session ID.");
    return join(this.sessionsPath, sessionID, "SESSION_CONTEXT.md");
  }

  readSessionContext(sessionID: string): string {
    const path = this.sessionContextPath(sessionID);
    try {
      return readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "";
    }
  }

  async writeSessionContext(sessionID: string, text: string): Promise<void> {
    await writeFileAtomic(this.sessionContextPath(sessionID), redactor.redact(text));
  }

  clearSessionContext(sessionID: string): void {
    const path = this.sessionContextPath(sessionID);
    try {
      unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  /** Session logs */
  async writeSession(meta: SessionMeta): Promise<void> {
    const path = join(this.sessionsPath, `${meta.id}.json`);
    await writeFileAtomic(path, JSON.stringify(meta, null, 2));
  }

  async readSession(id: string): Promise<SessionMeta | null> {
    const path = join(this.sessionsPath, `${id}.json`);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSafe(path));
  }

  async listSessions(projectSlug?: string, limit = 50): Promise<SessionMeta[]> {
    const files = readdirSync(this.sessionsPath, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(".json") && !entry.name.endsWith(".extracted.json"))
      .map(entry => join(this.sessionsPath, entry.name))
      .map(f => ({ file: f, mtime: statSync(f).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);

    const sessions = await Promise.all(files.map(async ({ file }) => {
      const meta = JSON.parse(readFileSafe(file));
      if (projectSlug && meta.projectSlug !== projectSlug) return null;
      return meta;
    }));

    return sessions.filter((s): s is SessionMeta => s !== null);
  }

  /** Extracted knowledge */
  async writeExtractedKnowledge(knowledge: ExtractedKnowledge): Promise<void> {
    const path = join(this.sessionsPath, `${knowledge.sessionId}.extracted.json`);
    await writeFileAtomic(path, JSON.stringify(knowledge, null, 2));
  }

  async readExtractedKnowledge(sessionId: string): Promise<ExtractedKnowledge | null> {
    const path = join(this.sessionsPath, `${sessionId}.extracted.json`);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSafe(path));
  }

  private parseFrontmatter(content: string): { attributes: any; body: string } {
    if (!content.startsWith(FRONTMATTER_DELIMITER)) {
      return { attributes: {}, body: content };
    }
    const endIndex = content.indexOf(FRONTMATTER_DELIMITER, FRONTMATTER_DELIMITER.length);
    if (endIndex === -1) {
      return { attributes: {}, body: content };
    }
    const frontmatter = content.slice(FRONTMATTER_DELIMITER.length, endIndex);
    const body = content.slice(endIndex + FRONTMATTER_DELIMITER.length);
    return { attributes: parse(frontmatter), body };
  }
}

function isSafeStorageName(value: string): boolean {
  return /^[\w-]+$/.test(value);
}

function formatSessionLogEntry(meta: SessionMeta, knowledge?: Partial<ExtractedKnowledge>): string {
  const lines: string[] = [
    `<!-- session:${meta.id} -->`,
    `## ${meta.endedAt ?? meta.startedAt} - ${meta.id}`,
    "",
    `- Summary: ${inlineText(knowledge?.summary || `Session ${meta.id.slice(0, 8)} completed`)}`,
    `- Duration: ${formatDuration(meta.durationMs)}`,
    `- Activity: ${countLabel(meta.commands.length, "command")}, ${countLabel(meta.filesEdited.length, "file edit")}, ${countLabel(meta.errors.length, "error")}`,
  ];

  if (meta.gitDiffStat) {
    const { filesChanged, insertions, deletions } = meta.gitDiffStat;
    lines.push(`- Git diff: ${filesChanged} files changed, +${insertions}/-${deletions}`);
  }

  const files = [...new Set(meta.filesEdited.map(file => file.path).filter(Boolean))];
  if (files.length > 0) {
    const shown = files.slice(0, 5).map(inlineText);
    const more = files.length > shown.length ? ` (+${files.length - shown.length} more)` : "";
    lines.push(`- Files edited: ${shown.join(", ")}${more}`);
  }

  addLogFindings(lines, "Facts & preferences", knowledge?.facts?.map(fact =>
    `**${inlineText(fact.topic)}**: ${inlineText(fact.value)}`
  ));
  addLogFindings(lines, "Decisions", knowledge?.decisions?.map(decision =>
    `**${inlineText(decision.title)}**: ${inlineText(decision.decision)}`
    + (decision.rationale ? ` - ${inlineText(decision.rationale)}` : "")
  ));
  addLogFindings(lines, "Gotchas", knowledge?.gotchas?.map(gotcha =>
    `**[${gotcha.severity}] ${inlineText(gotcha.title)}**: ${inlineText(gotcha.description)}`
    + (gotcha.workaround ? ` | Workaround: ${inlineText(gotcha.workaround)}` : "")
  ));
  addLogFindings(lines, "Conventions", knowledge?.conventions?.map(convention =>
    `[${convention.category}] ${inlineText(convention.description)}`
  ));
  addLogFindings(lines, "Patterns", knowledge?.patterns?.map(pattern =>
    `${inlineText(pattern.name)} (${pattern.occurrences}x): ${inlineText(pattern.description)}`
  ));

  return `${lines.join("\n")}\n`;
}

function addLogFindings(lines: string[], label: string, items?: string[]): void {
  if (!items || items.length === 0) return;
  lines.push(`- ${label}:`);
  for (const item of items) {
    lines.push(`  - ${item}`);
  }
}

function inlineText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function formatDuration(durationMs?: number): string {
  if (durationMs === undefined) return "unknown";
  return `${Math.round(durationMs / 1000)}s`;
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export const storage = new BrainStorage();
