/** Configuration migration system */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";
import type { Config } from "../types.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const CURRENT_VERSION = 1;

/** Migration functions for each version */
const migrations: Record<number, (config: any) => any> = {
  // Version 1 is current, no migration needed
};

/** Check if config needs migration */
export function needsMigration(config: any): boolean {
  return config.version !== CURRENT_VERSION;
}

/** Migrate config to current version */
export function migrateConfig(config: any): Config {
  let migrated = { ...config };
  
  // If no version, assume v1
  if (!migrated.version) {
    migrated.version = 1;
  }
  
  // Run migrations sequentially
  for (let v = migrated.version + 1; v <= CURRENT_VERSION; v++) {
    const migration = migrations[v];
    if (migration) {
      migrated = migration(migrated);
      migrated.version = v;
    }
  }
  
  return migrated as Config;
}

/** Check and migrate user config files */
export function checkAndMigrateUserConfigs(): { migrated: boolean; paths: string[] } {
  const userConfigPaths = [
    process.env.THEBIGBRAIN_CONFIG,
    join(homedir(), ".thebigbrain", "config.json"),
    join(process.cwd(), ".thebigbrain.json"),
  ].filter(Boolean) as string[];

  const migratedPaths: string[] = [];
  let anyMigrated = false;

  for (const path of userConfigPaths) {
    if (existsSync(path)) {
      try {
        const config = JSON.parse(readFileSync(path, "utf-8"));
        if (needsMigration(config)) {
          const migrated = migrateConfig(config);
          writeFileSync(path, JSON.stringify(migrated, null, 2), "utf-8");
          migratedPaths.push(path);
          anyMigrated = true;
        }
      } catch {
        // Ignore invalid config files
      }
    }
  }

  return { migrated: anyMigrated, paths: migratedPaths };
}

/** Get current schema version */
export function getCurrentVersion(): number {
  return CURRENT_VERSION;
}