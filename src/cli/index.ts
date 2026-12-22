/** CLI entry point for TheBigBrain */

import { Command } from "commander";
import chalk from "chalk";
import { validateConfig } from "../config/validate.js";
import { storage } from "../storage/index.js";
import { detectProject } from "../project-detection/index.js";
import { getConfig, resolveStoragePath } from "../config/index.js";
import { handleSessionStart } from "../hooks/session-start.js";
import { BrainStorage } from "../storage/index.js";
import { StorageError } from "../storage/index.js";
import { access, constants } from "fs/promises";
import { existsSync } from "fs";
import inquirer from "inquirer";

const program = new Command();

program
  .name("brain")
  .description("TheBigBrain - Cross-session memory for OpenCode")
  .version("0.1.0");

async function checkWritePermission(path: string): Promise<boolean> {
  try {
    await access(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function promptTastePreferences(): Promise<string> {
  console.log(chalk.cyan("\n🎨 Configure your coding taste preferences:\n"));

  const answers = await inquirer.prompt([
    {
      type: "list",
      name: "indent",
      message: "Indentation style:",
      choices: [
        { name: "2 spaces", value: "2 spaces" },
        { name: "4 spaces", value: "4 spaces" },
        { name: "Tab", value: "tab" },
      ],
      default: "2 spaces",
    },
    {
      type: "list",
      name: "quotes",
      message: "Quote style:",
      choices: [
        { name: "Single quotes", value: "single" },
        { name: "Double quotes", value: "double" },
      ],
      default: "single",
    },
    {
      type: "confirm",
      name: "semicolons",
      message: "Use semicolons?",
      default: true,
    },
    {
      type: "list",
      name: "trailingCommas",
      message: "Trailing commas:",
      choices: [
        { name: "ES5 (where valid)", value: "es5" },
        { name: "All", value: "all" },
        { name: "None", value: "none" },
      ],
      default: "es5",
    },
    {
      type: "list",
      name: "packageManager",
      message: "Package manager:",
      choices: [
        { name: "pnpm", value: "pnpm" },
        { name: "npm", value: "npm" },
        { name: "yarn", value: "yarn" },
        { name: "bun", value: "bun" },
      ],
      default: "pnpm",
    },
    {
      type: "list",
      name: "testRunner",
      message: "Test runner:",
      choices: [
        { name: "node --test", value: "node --test" },
        { name: "vitest", value: "vitest" },
        { name: "jest", value: "jest" },
        { name: "playwright", value: "playwright" },
      ],
      default: "node --test",
    },
    {
      type: "checkbox",
      name: "mentalModels",
      message: "Mental models that resonate with you (select all that apply):",
      choices: [
        { name: "Simplicity over cleverness", value: "Simplicity over cleverness", checked: true },
        { name: "Explicit over implicit", value: "Explicit over implicit", checked: true },
        { name: "Surgical changes over rewrites", value: "Surgical changes over rewrites", checked: true },
        { name: "Test behavior, not implementation", value: "Test behavior, not implementation", checked: true },
        { name: "YAGNI - You Aren't Gonna Need It", value: "YAGNI - You Aren't Gonna Need It" },
        { name: "DRY - Don't Repeat Yourself", value: "DRY - Don't Repeat Yourself" },
        { name: "Premature optimization is the root of all evil", value: "Premature optimization is the root of all evil" },
      ],
    },
    {
      type: "input",
      name: "customConventions",
      message: "Any custom conventions? (comma-separated, optional):",
      default: "",
    },
  ]);

  const mentalModels = answers.mentalModels.length > 0
    ? answers.mentalModels.map((m: string) => `- ${m}`).join("\n")
    : "- Simplicity over cleverness\n- Explicit over implicit\n- Surgical changes over rewrites\n- Test behavior, not implementation";

  const customConventions = answers.customConventions
    ? `\n## Custom Conventions\n${answers.customConventions.split(",").map((c: string) => `- ${c.trim()}`).join("\n")}`
    : "";

  return `---
version: 1
updatedAt: ${new Date().toISOString()}
---

# Global Taste & Preferences

## Code Style
- Indentation: ${answers.indent}
- Quotes: ${answers.quotes}
- Semicolons: ${answers.semicolons ? "yes" : "no"}
- Trailing commas: ${answers.trailingCommas}

## Tools & Workflow
- Package manager: ${answers.packageManager}
- Test runner: ${answers.testRunner}
- Linter: ESLint + TypeScript ESLint
- Formatter: Prettier

## Mental Models
${mentalModels}

## Conventions
- Naming: camelCase for variables/functions, PascalCase for types/classes
- Error handling: Result<T, E> pattern, no throwing in async flow
- Logging: structured JSON, correlation IDs
- Git: conventional commits, small focused PRs${customConventions}
`;
}

program
  .command("init")
  .description("Initialize TheBigBrain storage and configuration")
  .option("-f, --force", "Overwrite existing configuration")
  .option("-y, --yes", "Skip interactive prompts, use defaults")
  .action(async (options) => {
    console.log(chalk.blue("🧠 Initializing TheBigBrain...\n"));

    const config = getConfig();
    const storagePath = resolveStoragePath(config.storage.rootPath);

    // Check if already initialized
    if (existsSync(storagePath) && !options.force && !options.yes) {
      const { overwrite } = await inquirer.prompt([
        {
          type: "confirm",
          name: "overwrite",
          message: `Storage already exists at ${storagePath}. Overwrite?`,
          default: false,
        },
      ]);
      if (!overwrite) {
        console.log(chalk.yellow("Initialization cancelled."));
        return;
      }
    }

    // Validate write permissions
    const parentDir = storagePath.substring(0, storagePath.lastIndexOf("\\") || storagePath.lastIndexOf("/"));
    const canWrite = await checkWritePermission(parentDir);
    if (!canWrite) {
      console.log(chalk.red(`❌ No write permission for: ${parentDir}`));
      console.log(chalk.gray("   Run with appropriate permissions or choose a different storage path."));
      process.exit(1);
    }

    // Create storage directories
    const brainStorage = new BrainStorage();

    // Interactive taste configuration
    let tasteContent: string;
    if (options.yes) {
      tasteContent = brainStorage.getDefaultTaste();
      await brainStorage.writeTaste(tasteContent);
      console.log(chalk.green("✓ Using default taste preferences"));
    } else {
      tasteContent = await promptTastePreferences();
      await brainStorage.writeTaste(tasteContent);
      console.log(chalk.green("✓ Custom taste preferences saved"));
    }

    console.log(chalk.green("✓ Storage initialized at:"), storagePath);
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