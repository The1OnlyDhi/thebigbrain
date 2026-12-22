/** Markdown-based storage with frontmatter for TheBigBrain */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "fs";
import { join, dirname, resolve } from "path";
import { homedir } from "os";
import { load, dump } from "js-yaml";
const parse = load;
const stringify = dump;
import { fileURLToPath } from "url";
import type { ProjectContext, SessionMeta, ExtractedKnowledge, SessionIndexEntry } from "../types.js";
import { getConfig, resolveStoragePath } from "../config/index.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const FRONTMATTER_DELIMITER = "---";

export class BrainStorage {
  private rootPath: string;
  private projectsPath: string;
  private sessionsPath: string;
  private globalPath: string;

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
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }
  }

  /** Global taste file */
  async readTaste(): Promise<string> {
    const path = join(this.globalPath, "taste.md");
    if (!existsSync(path)) {
      const defaultTaste = this.getDefaultTaste();
      writeFileSync(path, defaultTaste, "utf-8");
      return defaultTaste;
    }
    return readFileSync(path, "utf-8");
  }

  async writeTaste(content: string): Promise<void> {
    const path = join(this.globalPath, "taste.md");
    writeFileSync(path, content, "utf-8");
  }

  private getDefaultTaste(): string {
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

    const content = readFileSync(path, "utf-8");
    return this.parseProjectContext(content, slug);
  }

  async writeProjectContext(context: ProjectContext): Promise<void> {
    const dir = join(this.projectsPath, context.slug);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    const path = join(dir, "context.md");
    const content = this.serializeProjectContext(context);
    writeFileSync(path, content, "utf-8");
  }

  async updateProjectContext(slug: string, updates: Partial<ProjectContext>): Promise<ProjectContext> {
    const existing = (await this.readProjectContext(slug)) || this.createEmptyProjectContext(slug);
    const merged = { ...existing, ...updates, updatedAt: new Date().toISOString() };
    await this.writeProjectContext(merged);
    return merged;
  }

  async addSessionToIndex(slug: string, entry: SessionIndexEntry): Promise<void> {
    const context = await this.readProjectContext(slug);
    if (!context) return;
    context.sessionIndex.unshift(entry);
    context.sessionIndex = context.sessionIndex.slice(0, 100); // Keep last 100
    await this.writeProjectContext(context);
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
      sessionIndex: attributes.sessionIndex || [],
    };
  }

  private serializeProjectContext(context: ProjectContext): string {
    const frontmatter = {
      version: 1,
      name: context.name,
      createdAt: context.createdAt,
      updatedAt: context.updatedAt,
      decisions: context.decisions,
      gotchas: context.gotchas,
      conventions: context.conventions,
      sessionIndex: context.sessionIndex,
    };
    return `${FRONTMATTER_DELIMITER}\n${stringify(frontmatter)}${FRONTMATTER_DELIMITER}\n\n${context.context}\n`;
  }

  /** Session logs */
  async writeSession(meta: SessionMeta): Promise<void> {
    const path = join(this.sessionsPath, `${meta.id}.json`);
    writeFileSync(path, JSON.stringify(meta, null, 2), "utf-8");
  }

  async readSession(id: string): Promise<SessionMeta | null> {
    const path = join(this.sessionsPath, `${id}.json`);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf-8"));
  }

  async listSessions(projectSlug?: string, limit = 50): Promise<SessionMeta[]> {
    const files = readdirSync(this.sessionsPath)
      .filter(f => f.endsWith(".json"))
      .map(f => join(this.sessionsPath, f))
      .map(f => ({ file: f, mtime: statSync(f).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);

    const sessions = await Promise.all(files.map(async ({ file }) => {
      const meta = JSON.parse(readFileSync(file, "utf-8"));
      if (projectSlug && meta.projectSlug !== projectSlug) return null;
      return meta;
    }));

    return sessions.filter((s): s is SessionMeta => s !== null);
  }

  /** Extracted knowledge */
  async writeExtractedKnowledge(knowledge: ExtractedKnowledge): Promise<void> {
    const path = join(this.sessionsPath, `${knowledge.sessionId}.extracted.json`);
    writeFileSync(path, JSON.stringify(knowledge, null, 2), "utf-8");
  }

  async readExtractedKnowledge(sessionId: string): Promise<ExtractedKnowledge | null> {
    const path = join(this.sessionsPath, `${sessionId}.extracted.json`);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf-8"));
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

export const storage = new BrainStorage();