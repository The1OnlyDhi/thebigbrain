/** CLI command to validate configuration */

import { loadConfig, resolveStoragePath } from "./index.js";
import { existsSync } from "fs";
import { access, constants } from "fs/promises";
import chalk from "chalk";

export async function validateConfig(configPath?: string): Promise<void> {
  console.log(chalk.blue("🔍 Validating TheBigBrain configuration...\n"));

  try {
    const config = loadConfig(configPath);

    console.log(chalk.green("✓ Configuration schema valid"));
    console.log(chalk.gray(`  Version: ${config.version}`));

    // Check storage path
    const storagePath = resolveStoragePath(config.storage.rootPath);
    console.log(chalk.gray(`  Storage: ${storagePath}`));
    
    const storageExists = existsSync(storagePath);
    if (storageExists) {
      console.log(chalk.green("  ✓ Storage directory exists"));
      
      // Check write permissions
      try {
        await access(storagePath, constants.W_OK);
        console.log(chalk.green("  ✓ Storage directory is writable"));
      } catch {
        console.log(chalk.red("  ✗ Storage directory is NOT writable"));
      }
    } else {
      console.log(chalk.yellow("  ⚠ Storage directory does not exist (will be created on first run)"));
      
      // Check parent directory write permissions
      const parentDir = storagePath.substring(0, storagePath.lastIndexOf("\\") || storagePath.lastIndexOf("/"));
      if (existsSync(parentDir)) {
        try {
          await access(parentDir, constants.W_OK);
          console.log(chalk.green("  ✓ Parent directory is writable (storage will be created)"));
        } catch {
          console.log(chalk.red("  ✗ Parent directory is NOT writable"));
        }
      }
    }

    // Check LLM API key
    const apiKey = process.env[config.llm.apiKeyEnv];
    if (apiKey) {
      console.log(chalk.green(`  ✓ LLM API key found in ${config.llm.apiKeyEnv}`));
    } else {
      console.log(chalk.yellow(`  ⚠ LLM API key not set in ${config.llm.apiKeyEnv} (extraction will be limited)`));
    }

    // Privacy patterns
    const totalPatterns = config.privacy.patterns.length + config.privacy.customPatterns.length;
    console.log(chalk.gray(`  Privacy patterns: ${totalPatterns} (${config.privacy.patterns.length} built-in, ${config.privacy.customPatterns.length} custom)`));

    console.log(chalk.green("\n✅ Configuration is valid and ready to use!"));
  } catch (error) {
    console.error(chalk.red("❌ Configuration validation failed:"));
    console.error(chalk.red(error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
}

// Allow running directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const configPath = process.argv[2];
  await validateConfig(configPath);
}