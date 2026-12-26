/** Core types for TheBigBrain */

export interface Config {
  version: number;
  storage: StorageConfig;
  privacy: PrivacyConfig;
  llm: LLMConfig;
  hooks: HooksConfig;
  extraction: ExtractionConfig;
  projects: ProjectsConfig;
  contextInjection: ContextInjectionConfig;
}

export interface StorageConfig {
  rootPath: string;
  maxSessionLogs: number;
  maxSessionAgeDays: number;
}

export interface PrivacyConfig {
  enabled: boolean;
  patterns: PrivacyPattern[];
  customPatterns: PrivacyPattern[];
}

export interface PrivacyPattern {
  name: string;
  pattern: string;
  replacement: string;
}

export interface LLMConfig {
  provider: "google" | "openai" | "anthropic";
  model: string;
  apiKeyEnv: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface HooksConfig {
  enabled: boolean;
  sessionStartTimeoutMs: number;
  sessionEndTimeoutMs: number;
}

export interface ExtractionConfig {
  enabled: boolean;
  ruleBased: boolean;
  llmBased: boolean;
  minSessionDurationMs: number;
  minCommandsForExtraction: number;
}

export interface ProjectsConfig {
  autoDetect: boolean;
  detectionMethod: "git-remote" | "folder-name" | "manual";
  fallbackToFolderName: boolean;
}

export interface ContextInjectionConfig {
  maxTokens: number;
  includeGlobalTaste: boolean;
  includeProjectContext: boolean;
  includeGotchas: boolean;
  includeRecentDecisions: number;
}

/** Project detection result */
export interface ProjectInfo {
  /** Identity-derived storage directory key, safe for filesystem names */
  id: string;
  /** Canonical remote (host + namespace) or canonical local root identity */
  identity: string;
  /** Human-readable slug; not unique across hosts or local folders */
  slug: string;
  /** Slug used by pre-identity storage layouts */
  legacySlug: string;
  name: string;
  rootPath: string;
  gitRemote?: string;
  detectedAt: string;
}

/** Session metadata captured during session */
export interface SessionMeta {
  id: string;
  projectSlug: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  commands: CommandRecord[];
  filesEdited: FileEditRecord[];
  errors: ErrorRecord[];
  gitDiffStat?: GitDiffStat;
  workingDirectory: string;
}

export interface CommandRecord {
  command: string;
  timestamp: string;
  exitCode?: number;
  durationMs?: number;
}

export interface FileEditRecord {
  path: string;
  timestamp: string;
  operation: "create" | "edit" | "delete";
  linesChanged?: number;
}

export interface ErrorRecord {
  message: string;
  timestamp: string;
  source?: string;
  stack?: string;
}

export interface GitDiffStat {
  filesChanged: number;
  insertions: number;
  deletions: number;
}

/** Extracted knowledge from a session */
export interface ExtractedKnowledge {
  sessionId: string;
  projectSlug: string;
  extractedAt: string;
  conventions: Convention[];
  decisions: Decision[];
  patterns: Pattern[];
  gotchas: Gotcha[];
  facts?: ProjectFact[];
  tools: ToolUsage[];
  summary: string;
}

/** A durable user or project fact stated in chat */
export interface ProjectFact {
  topic: string;
  value: string;
}

export interface Convention {
  category: "naming" | "formatting" | "architecture" | "testing" | "git" | "other";
  description: string;
  examples: string[];
  confidence: number; // 0-1
}

export interface Decision {
  title: string;
  context: string;
  decision: string;
  rationale: string;
  alternatives: string[];
  confidence: number;
}

export interface Pattern {
  name: string;
  description: string;
  occurrences: number;
  files: string[];
  confidence: number;
}

export interface Gotcha {
  title: string;
  description: string;
  severity: "low" | "medium" | "high";
  workaround?: string;
  relatedFiles: string[];
}

export interface ToolUsage {
  tool: string;
  count: number;
  context: string[];
}

/** Stored project context */
export interface ProjectContext {
  slug: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  context: string; // Markdown narrative
  decisions: Decision[];
  gotchas: Gotcha[];
  conventions: Convention[];
  patterns?: Pattern[];
  facts?: ProjectFact[];
  sessionIndex: SessionIndexEntry[];
}

export interface SessionIndexEntry {
  id: string;
  date: string;
  summary: string;
  durationMs: number;
}
