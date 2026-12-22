/** CLI entry point for TheBigBrain */

import { Command } from "commander";
import chalk from "chalk";
import { validateConfig } from "../config/validate.js";
import { storage } from "../storage/index.js";
import { detectProject } from "../project-detection/index.js";
import { getConfig, resolveStoragePath } from "../config/index.js";
import { handleSessionStart } from "../hooks/session-start.js";
import { BrainStorage } from "../storage/index.js";

const program = new Command();

program
  .name("brain")
  .description("TheBigBrain - Cross-session memory for OpenCode")
  .version("0.1.0");

program
  .command("init")
  .description("Initialize TheBigBrain storage and configuration")
  .option("-f, --force", "Overwrite existing configuration")
  .action(async (options) => {
    console.log(chalk.blue("🧠 Initializing TheBigBrain...\n"));

    const config = getConfig();
    const storagePath = resolveStoragePath(config.storage.rootPath);

    // Create storage directories
    const brainStorage = new BrainStorage();
    await brainStorage.readTaste(); // Creates default taste.md

    console.log(chalk.green("✓ Storage initialized at:"), storagePath);
    console.log(chalk.green("✓ Default taste.md created"));
    console.log(chalk.green("✓ Configuration loaded"));

    // Check for API key
    const apiKey = process.env[config.llm.apiKeyEnv];
    if (!apiKey) {
      console.log(chalk.yellow("\n⚠ LLM API key not set. Set " + config.llm.apiKeyEnv + " for AI-powered extraction."));
      console.log(chalk.gray("   Example: export GOOGLE_GENERATIVE_AI_API_KEY=your_key"));
    }

    console.log(chalk.green("\n✅ TheBigBrain ready! Run 'brain doctor' to verify."));
  });

program
  .command("doctor")
  .description("Check TheBigBrain health and configuration")
  .action(async () => {
    await validateConfig();
  });

program
  .command("show <project>")
  .description("Show project context, taste, and recent sessions")
  .action(async (projectSlug: string) => {
    console.log(chalk.blue(`📋 Project: ${projectSlug}\n`));

    const context = await storage.readProjectContext(projectSlug);
    if (!context) {
      console.log(chalk.red("Project not found"));
      return;
    }

    console.log(chalk.bold("Context:"));
    console.log(context.context || "(empty)");

    if (context.decisions.length > 0) {
      console.log(chalk.bold("\nDecisions:"));
      for (const d of context.decisions.slice(0, 10)) {
        console.log(`  - ${d.title}: ${d.decision}`);
      }
    }

    if (context.gotchas.length > 0) {
      console.log(chalk.bold("\nGotchas:"));
      for (const g of context.gotchas.slice(0, 10)) {
        console.log(`  - [${g.severity}] ${g.title}: ${g.description}`);
      }
    }

    if (context.conventions.length > 0) {
      console.log(chalk.bold("\nConventions:"));
      for (const c of context.conventions.slice(0, 10)) {
        console.log(`  - [${c.category}] ${c.description}`);
      }
    }

    if (context.sessionIndex.length > 0) {
      console.log(chalk.bold("\nRecent Sessions:"));
      for (const s of context.sessionIndex.slice(0, 10)) {
        console.log(`  - ${s.date.slice(0, 10)} | ${s.summary}`);
      }
    }
  });

program
  .command("taste")
  .description("View or edit global taste preferences")
  .action(async () => {
    const taste = await storage.readTaste();
    console.log(taste);
  });

program
  .command("session-start")
  .description("Test session start context injection (for debugging)")
  .option("-c, --cwd <path>", "Working directory", process.cwd())
  .action(async (options) => {
    const result = await handleSessionStart(options.cwd);
    console.log(chalk.bold("Global Taste:"));
    console.log(result.globalTaste.slice(0, 500) + "...");
    console.log(chalk.bold("\nProject Context:"));
    console.log(result.projectContext?.context?.slice(0, 500) + "..." || "(none)");
    console.log(chalk.bold("\nSystem Prompt Addition:"));
    console.log(result.systemPromptAddition.slice(0, 1000) + "...");
  });

program
  .command("detect")
  .description("Detect current project")
  .option("-c, --cwd <path>", "Working directory", process.cwd())
  .action((options) => {
    const project = detectProject(options.cwd);
    console.log(chalk.bold("Detected Project:"));
    console.log(JSON.stringify(project, null, 2));
  });

program
  .command("sync")
  .description("Sync brain data (placeholder for future cloud sync)")
  .option("--dry-run", "Show what would be synced")
  .action((options) => {
    console.log(chalk.yellow("Sync not yet implemented"));
    if (options.dryRun) {
      console.log("Would sync: ~/.opencode-brain/");
    }
  });

program
  .command("config")
  .description("Show current configuration")
  .action(() => {
    const config = getConfig();
    console.log(JSON.stringify(config, null, 2));
  });

program.parse();