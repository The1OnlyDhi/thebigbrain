/** Configuration loader with validation and environment overrides */

import { readFileSync, existsSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
import type { Config } from "../types.js";
import { migrateConfig, needsMigration, checkAndMigrateUserConfigs } from "./migration.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const ConfigSchema = z.object({
  version: z.number().int().min(1),
  storage: z.object({
    rootPath: z.string(),
    maxSessionLogs: z.number().int().min(100).max(10000),
    maxSessionAgeDays: z.number().int().min(30).max(3650),
  }),
  privacy: z.object({
    enabled: z.boolean(),
    patterns: z.array(
      z.object({
        name: z.string(),
        pattern: z.string(),
        replacement: z.string(),
      })
    ),
    customPatterns: z.array(
      z.object({
        name: z.string(),
        pattern: z.string(),
        replacement: z.string(),
      })
    ),
  }),
  llm: z.object({
    provider: z.enum(["google", "openai", "anthropic"]),
    model: z.string(),
    apiKeyEnv: z.string(),
    temperature: z.number().min(0).max(2),
    maxTokens: z.number().int().min(100).max(8000),
    timeoutMs: z.number().int().min(5000).max(120000),
  }),
  hooks: z.object({
    enabled: z.boolean(),
    sessionStartTimeoutMs: z.number().int().min(1000).max(30000),
    sessionEndTimeoutMs: z.number().int().min(1000).max(60000),
  }),
  extraction: z.object({
    enabled: z.boolean(),
    ruleBased: z.boolean(),
    llmBased: z.boolean(),
    minSessionDurationMs: z.number().int().min(1000),
    minCommandsForExtraction: z.number().int().min(1),
  }),
  projects: z.object({
    autoDetect: z.boolean(),
    detectionMethod: z.enum(["git-remote", "folder-name", "manual"]),
    fallbackToFolderName: z.boolean(),
  }),
  contextInjection: z.object({
    maxTokens: z.number().int().min(1000).max(16000),
    includeGlobalTaste: z.boolean(),
    includeProjectContext: z.boolean(),
    includeGotchas: z.boolean(),
    includeRecentDecisions: z.number().int().min(0).max(20),
  }),
});

let cachedConfig: Config | null = null;

export function loadConfig(configPath?: string, { diagnostic = false } = {}): Config {
  // Only use cache if no explicit config path provided
  if (!diagnostic && !configPath && cachedConfig) return cachedConfig;

  // Run migrations on user configs
  if (!diagnostic) checkAndMigrateUserConfigs();

  // 1. Load default config
  const defaultPath = join(__dirname, "..", "..", "config", "default-config.json");
  const defaultConfig = JSON.parse(readFileSync(defaultPath, "utf-8"));

  // 2. Load user config if exists
  let userConfig: Partial<Config> = {};
  const userConfigPaths = [
    configPath,
    process.env.THEBIGBRAIN_CONFIG,
    join(homedir(), ".thebigbrain", "config.json"),
    join(process.cwd(), ".thebigbrain.json"),
  ].filter(Boolean) as string[];

  const explicitPath = configPath ?? process.env.THEBIGBRAIN_CONFIG;
  if (diagnostic && explicitPath && !existsSync(explicitPath)) {
    throw new Error(`Configuration file not found: ${explicitPath}`);
  }

  for (const path of userConfigPaths) {
    if (existsSync(path)) {
      try {
        const rawConfig = JSON.parse(readFileSync(path, "utf-8"));
        if (diagnostic && (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig))) {
          throw new Error("Expected a JSON object.");
        }
        // Migrate if needed
        userConfig = needsMigration(rawConfig) ? migrateConfig(rawConfig) : rawConfig;
        break;
      } catch {
        if (diagnostic) throw new Error(`Cannot read a JSON configuration object from ${path}`);
      }
    }
  }

  // 3. Merge configs (user overrides default)
  const merged = deepMerge(defaultConfig, userConfig);

  // 4. Apply environment variable overrides
  applyEnvOverrides(merged);

  // 5. Validate
  const result = ConfigSchema.safeParse(merged);
  if (!result.success) {
    if (diagnostic) {
      const fields = result.error.issues.map(issue => issue.path.join(".")).join(", ");
      throw new Error(`Invalid configuration fields: ${fields}`);
    }
    throw new Error(`Invalid configuration: ${result.error.message}`);
  }

  if (!diagnostic) cachedConfig = result.data;
  return result.data;
}

export function getConfig(): Config {
  if (!cachedConfig) {
    return loadConfig();
  }
  return cachedConfig;
}

export function resetConfig(): void {
  cachedConfig = null;
}

function deepMerge<T extends Record<string, any>>(target: T, source: Partial<T>): T {
  const result = { ...target };
  for (const key of Object.keys(source) as (keyof T)[]) {
    const sourceValue = source[key];
    const targetValue = target[key];

    if (
      sourceValue !== null &&
      typeof sourceValue === "object" &&
      !Array.isArray(sourceValue) &&
      targetValue !== null &&
      typeof targetValue === "object" &&
      !Array.isArray(targetValue)
    ) {
      (result as any)[key] = deepMerge(targetValue, sourceValue);
    } else if (sourceValue !== undefined) {
      (result as any)[key] = sourceValue;
    }
  }
  return result;
}

function applyEnvOverrides(config: Config): void {
  // Storage
  if (process.env.THEBIGBRAIN_STORAGE_ROOT) {
    config.storage.rootPath = process.env.THEBIGBRAIN_STORAGE_ROOT;
  }

  // LLM
  if (process.env.THEBIGBRAIN_LLM_PROVIDER) {
    config.llm.provider = process.env.THEBIGBRAIN_LLM_PROVIDER as Config["llm"]["provider"];
  }
  if (process.env.THEBIGBRAIN_LLM_MODEL) {
    config.llm.model = process.env.THEBIGBRAIN_LLM_MODEL;
  }
  if (process.env.THEBIGBRAIN_LLM_API_KEY) {
    // Allow direct API key via env (takes precedence over apiKeyEnv)
    config.llm.apiKeyEnv = "THEBIGBRAIN_LLM_API_KEY";
  }

  // Privacy
  if (process.env.THEBIGBRAIN_PRIVACY_ENABLED !== undefined) {
    config.privacy.enabled = process.env.THEBIGBRAIN_PRIVACY_ENABLED === "true";
  }

  // Hooks
  if (process.env.THEBIGBRAIN_HOOKS_ENABLED !== undefined) {
    config.hooks.enabled = process.env.THEBIGBRAIN_HOOKS_ENABLED === "true";
  }

  // Extraction
  if (process.env.THEBIGBRAIN_EXTRACTION_ENABLED !== undefined) {
    config.extraction.enabled = process.env.THEBIGBRAIN_EXTRACTION_ENABLED === "true";
  }
}

export function resolveStoragePath(rootPath: string): string {
  if (rootPath.startsWith("~")) {
    return join(homedir(), rootPath.slice(1));
  }
  return resolve(rootPath);
}
