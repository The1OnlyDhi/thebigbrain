/** Markdown-based storage with frontmatter for TheBigBrain */

import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync, unlinkSync, rmdirSync, copyFileSync, rmSync } from "fs";
import { join, dirname } from "path";
import { load, dump } from "js-yaml";
const parse = load;
const stringify = dump;
import type { ProjectContext, ProjectInfo, SessionMeta, ExtractedKnowledge, SessionIndexEntry } from "../types.js";
import { getConfig, resolveStoragePath } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import { canonicalRootPath, normalizeGitRemote, projectIdentityHash } from "../project-detection/index.js";

const FRONTMATTER_DELIMITER = "---";
const SESSION_LOG_FILENAME = "sessions.md";
const SESSION_LOG_HEADER = "# Session Log\n\nAppend-only record of completed sessions for this project.\n";
const PROJECT_RECORD_FILENAME = "project.json";
const DURABLE_PROJECT_FILES = ["context.md", "remembered.md", SESSION_LOG_FILENAME] as const;

export type ProjectPreparation =
  | { status: "ready" }
  | { status: "migrated"; legacySlug: string }
  | { status: "ambiguous"; legacySlug: string }
  | { status: "conflict"; legacySlug: string };

export interface LegacyMigrationResult {
  status: "migrated" | "already-migrated";
  legacySlug: string;
  projectId: string;
}

interface ProjectRecord {
  version: 1;
  id: string;
  slug: string;
  identityHash: string;
  migration?: {
    fromLegacySlug: string;
    migratedAt: string;
  };
}

type LegacyProof = "match" | "different" | "ambiguous";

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
      try { unlinkSync(tempPath); } catch { /* The failed write may not have created a file. */ }
      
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
  private migrationQueue: Promise<unknown> = Promise.resolve();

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

  /**
   * Resolve identity migration before reading or writing memory. Legacy memory is
   * copied only when its own metadata proves it belongs to this project; ambiguous
   * old files stay untouched and are never injected.
   */
  async prepareProject(project: ProjectInfo): Promise<ProjectPreparation> {
    return this.serializeMigration(async () => {
      if (!isSafeStorageName(project.id)) {
        throw new StorageError(`Invalid project id: ${project.id}`, "INVALID_PROJECT_SLUG");
      }
      const targetDir = join(this.projectsPath, project.id);
      if (hasDurableProjectFiles(targetDir)) return { status: "ready" as const };

      const legacySlug = project.legacySlug;
      if (!legacySlug || legacySlug === project.id || !isSafeStorageName(legacySlug)) {
        return { status: "ready" as const };
      }
      const legacyDir = join(this.projectsPath, legacySlug);
      if (!hasDurableProjectFiles(legacyDir)) return { status: "ready" as const };

      const proof = legacyIdentityProof(legacyDir, project);
      if (proof === "different") return { status: "ready" as const };
      if (proof === "ambiguous") return { status: "ambiguous" as const, legacySlug };

      const otherMapping = this.findLegacyMapping(legacySlug, project.id);
      if (otherMapping || existsSync(targetDir)) {
        return { status: "conflict" as const, legacySlug };
      }
      this.copyLegacyProject(legacyDir, targetDir, project, legacySlug);
      return { status: "migrated" as const, legacySlug };
    });
  }

  /**
   * Explicitly attach a legacy slug directory to a detected project. Used when old
   * memory lacks provenance metadata. Never overwrites existing project memory.
   */
  async migrateLegacyProject(project: ProjectInfo, legacySlug: string): Promise<LegacyMigrationResult> {
    return this.serializeMigration(async () => {
      if (!isSafeStorageName(project.id)) {
        throw new StorageError(`Invalid project id: ${project.id}`, "INVALID_PROJECT_SLUG");
      }
      if (!isSafeStorageName(legacySlug)) {
        throw new StorageError(`Invalid legacy project slug: ${legacySlug}`, "INVALID_PROJECT_SLUG");
      }
      if (legacySlug === project.id) {
        throw new StorageError("Legacy slug and project id are identical.", "LEGACY_SAME_PROJECT");
      }
      const legacyDir = join(this.projectsPath, legacySlug);
      if (!hasDurableProjectFiles(legacyDir)) {
        throw new StorageError(`Legacy project memory not found: ${legacySlug}`, "NOT_FOUND", legacyDir);
      }
      if (legacyIdentityProof(legacyDir, project) === "different") {
        throw new StorageError("Legacy memory belongs to a different project identity.", "LEGACY_IDENTITY_MISMATCH");
      }
      const otherMapping = this.findLegacyMapping(legacySlug, project.id);
      if (otherMapping) {
        throw new StorageError(`Legacy memory is already mapped to ${otherMapping}.`, "LEGACY_ALREADY_MAPPED");
      }

      const targetDir = join(this.projectsPath, project.id);
      const currentHash = projectIdentityHash(project.identity);
      if (hasDurableProjectFiles(targetDir)) {
        const record = readProjectRecord(targetDir);
        if (record?.identityHash === currentHash && record.migration?.fromLegacySlug === legacySlug) {
          return { status: "already-migrated" as const, legacySlug, projectId: project.id };
        }
        throw new StorageError("Target project already has memory; refusing to overwrite.", "PROJECT_EXISTS", targetDir);
      }
      if (existsSync(targetDir)) {
        const entries = readdirSync(targetDir);
        if (entries.some(name => name !== PROJECT_RECORD_FILENAME)) {
          throw new StorageError("Target project directory is not empty; refusing to overwrite.", "PROJECT_EXISTS", targetDir);
        }
        rmSync(targetDir, { recursive: true, force: true });
      }

      this.copyLegacyProject(legacyDir, targetDir, project, legacySlug);
      return { status: "migrated" as const, legacySlug, projectId: project.id };
    });
  }

  /** Serialize legacy migration checks/copies so parallel sessions cannot duplicate or race. */
  private serializeMigration<T>(task: () => Promise<T> | T): Promise<T> {
    const result = this.migrationQueue.catch(() => undefined).then(task);
    this.migrationQueue = result.catch(() => undefined);
    return result;
  }

  private findLegacyMapping(legacySlug: string, currentId: string): string | null {
    if (!existsSync(this.projectsPath)) return null;
    for (const entry of readdirSync(this.projectsPath, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === legacySlug || entry.name === currentId) continue;
      const record = readProjectRecord(join(this.projectsPath, entry.name));
      if (record?.migration?.fromLegacySlug === legacySlug && isSafeStorageName(record.id)) {
        return record.id;
      }
    }
    return null;
  }

  private copyLegacyProject(legacyDir: string, targetDir: string, project: ProjectInfo, legacySlug: string): void {
    const stagingDir = join(this.rootPath, `.migrating-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    try {
      mkdirSafe(stagingDir);
      for (const name of DURABLE_PROJECT_FILES) {
        const source = join(legacyDir, name);
        if (existsSync(source)) copyFileSync(source, join(stagingDir, name));
      }
      const record: ProjectRecord = {
        version: 1,
        id: project.id,
        slug: project.slug,
        identityHash: projectIdentityHash(project.identity),
        migration: {
          fromLegacySlug: legacySlug,
          migratedAt: new Date().toISOString(),
        },
      };
      writeFileSync(join(stagingDir, PROJECT_RECORD_FILENAME), `${JSON.stringify(record, null, 2)}\n`, "utf8");
      mkdirSafe(this.projectsPath);
      renameSync(stagingDir, targetDir);
    } catch (error) {
      try { rmSync(stagingDir, { recursive: true, force: true }); } catch { /* staging is disposable */ }
      throw new StorageError(
        `Failed to migrate legacy project memory: ${legacySlug}`,
        "MIGRATION_FAILED",
        targetDir,
        error instanceof Error ? error : new Error(String(error))
      );
    }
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

function hasDurableProjectFiles(dir: string): boolean {
  return DURABLE_PROJECT_FILES.some(name => existsSync(join(dir, name)));
}

function readProjectRecord(dir: string): ProjectRecord | null {
  const path = join(dir, PROJECT_RECORD_FILENAME);
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSafe(path));
    return parsed && typeof parsed === "object" ? parsed as ProjectRecord : null;
  } catch {
    return null;
  }
}

function readContextAttributes(dir: string): Record<string, unknown> | null {
  const path = join(dir, "context.md");
  if (!existsSync(path)) return null;
  const content = readFileSafe(path);
  if (!content.startsWith(FRONTMATTER_DELIMITER)) return null;
  const end = content.indexOf(FRONTMATTER_DELIMITER, FRONTMATTER_DELIMITER.length);
  if (end === -1) return null;
  try {
    const parsed: unknown = parse(content.slice(FRONTMATTER_DELIMITER.length, end));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** Prove whether a legacy directory belongs to the current identity from metadata it carries. */
function legacyIdentityProof(dir: string, project: ProjectInfo): LegacyProof {
  const currentHash = projectIdentityHash(project.identity);
  const record = readProjectRecord(dir);
  if (record) {
    const legacyIdentity = (record as unknown as Record<string, unknown>).identity;
    const candidate = record.identityHash
      || (typeof legacyIdentity === "string" && legacyIdentity ? projectIdentityHash(legacyIdentity) : "");
    if (candidate) return candidate === currentHash ? "match" : "different";
  }

  const attributes = readContextAttributes(dir);
  if (attributes) {
    const hashes = ["identityHash"];
    for (const key of hashes) {
      const value = attributes[key];
      if (typeof value === "string" && value) {
        return value === currentHash ? "match" : "different";
      }
    }
    if (typeof attributes.identity === "string" && attributes.identity) {
      return projectIdentityHash(attributes.identity) === currentHash ? "match" : "different";
    }
    if (typeof attributes.gitRemote === "string" && attributes.gitRemote) {
      if (!project.identity.startsWith("git:")) return "different";
      const normalized = `git:${normalizeGitRemote(attributes.gitRemote, project.rootPath)}`;
      return normalized === project.identity ? "match" : "different";
    }
    if (typeof attributes.rootPath === "string" && attributes.rootPath) {
      if (!project.identity.startsWith("path:")) return "different";
      return `path:${canonicalRootPath(attributes.rootPath)}` === project.identity ? "match" : "different";
    }
  }
  return "ambiguous";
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
