/** CLI configuration and local installation checks */

import { constants } from "node:fs";
import { access, mkdtemp, readFile, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import chalk from "chalk";
import { parse, type ParseError } from "jsonc-parser";
import { loadConfig, resolveStoragePath } from "./index.js";

export async function validateConfig(
  configPath?: string,
  { checkHooks = false } = {}
): Promise<boolean> {
  let config;
  try {
    config = loadConfig(configPath, { diagnostic: true });
    console.log(chalk.green("✓ Configuration schema valid"));
  } catch (error) {
    console.error(chalk.red(`✗ Configuration: ${(error as Error).message}`));
    return false;
  }

  const storagePath = resolveStoragePath(config.storage.rootPath);
  console.log(`Storage: ${storagePath}`);
  let healthy = true;
  try {
    const writableDirectory = await existingStorageParent(storagePath);
    const paths = new Set([writableDirectory]);
    if (writableDirectory === storagePath) {
      for (const name of ["global", "projects", "sessions"]) {
        paths.add(await existingStorageParent(join(storagePath, name)));
      }
    }
    for (const directory of paths) {
      const probe = await mkdtemp(join(directory, ".thebigbrain-doctor-"));
      await rmdir(probe);
    }
    if (writableDirectory === storagePath) {
      console.log(chalk.green("✓ Storage directory is writable"));
    } else {
      console.log(chalk.yellow(`⚠ Storage is not initialized; writable ancestor: ${writableDirectory}`));
    }
  } catch (error) {
    console.error(chalk.red(`✗ Storage: ${(error as Error).message}`));
    healthy = false;
  }

  if (checkHooks) {
    try {
      if (!config.hooks.enabled) throw new Error("Disabled in TheBigBrain configuration.");
      const registration = await findLocalHookRegistration();
      console.log(chalk.green(`✓ OpenCode hook entrypoint found via ${registration}`));
    } catch (error) {
      console.error(chalk.red(`✗ OpenCode hooks: ${(error as Error).message}`));
      healthy = false;
    }
  }

  if (config.extraction.enabled && config.extraction.llmBased && config.llm.provider === "google") {
    const status = process.env[config.llm.apiKeyEnv] ? "present (not verified)" : "not set";
    console.log(`Gemini credential: ${config.llm.apiKeyEnv} ${status}`);
  }
  return healthy;
}

async function existingStorageParent(path: string): Promise<string> {
  for (let directory = path; ; directory = dirname(directory)) {
    try {
      if (!(await stat(directory)).isDirectory()) throw new Error(`Expected a directory at ${directory}`);
      return directory;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(directory) === directory) throw error;
    }
  }
}

async function findLocalHookRegistration(): Promise<string> {
  const global = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode");
  const directories = new Set([global]);
  for (let directory = process.cwd(); ; directory = dirname(directory)) {
    directories.add(directory);
    directories.add(join(directory, ".opencode"));
    if (dirname(directory) === directory) break;
  }

  let registration: string | undefined;
  let missingBuild: string | undefined;
  for (const directory of directories) {
    for (const filename of ["opencode.json", "opencode.jsonc"]) {
      const configPath = join(directory, filename);
      let source: string;
      try {
        source = await readFile(configPath, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      const errors: ParseError[] = [];
      const config = parse(source.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true });
      if (errors.length || !config || typeof config !== "object" || Array.isArray(config)) {
        throw new Error(`Invalid JSON/JSONC in ${configPath}`);
      }
      if (config.plugins === undefined) continue;
      if (!Array.isArray(config.plugins)) throw new Error(`Expected a plugins array in ${configPath}`);

      for (const plugin of config.plugins) {
        const specifier = typeof plugin === "string" ? plugin : plugin?.package;
        if (typeof specifier !== "string") continue;
        const path = specifier.startsWith("file:") ? fileURLToPath(specifier)
          : specifier.startsWith("~/") ? join(homedir(), specifier.slice(2))
            : resolve(directory, specifier);
        if (basename(path) !== "hooks" || basename(dirname(path)) !== "dist") continue;

        const entry = join(path, "server.js");
        try {
          await access(entry, constants.R_OK);
          if (!(await stat(entry)).isFile()) throw new Error("Not a file.");
          registration = configPath;
        } catch {
          missingBuild = entry;
        }
      }
    }
  }
  if (registration) return registration;
  if (missingBuild) throw new Error(`Configured entrypoint is missing or unreadable: ${missingBuild}. Run pnpm build.`);
  throw new Error("Local dist/hooks plugin not found in user or project opencode.json(c).");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!await validateConfig(process.argv[2])) process.exitCode = 1;
}
