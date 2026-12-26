/** CLI entry point for TheBigBrain */

import { Command } from "commander";
import chalk from "chalk";
import { validateConfig } from "../config/validate.js";
import { detectProject } from "../project-detection/index.js";
import { getConfig, resolveStoragePath } from "../config/index.js";
import { access, constants } from "fs/promises";
import { existsSync } from "fs";
import { fileURLToPath } from "node:url";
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
    const { storage: brainStorage } = await import("../storage/index.js");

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
    if (!await validateConfig(undefined, { checkHooks: true })) process.exitCode = 1;
  });

program
  .command("migrate-legacy <legacySlug>")
  .description("Attach legacy project memory lacking identity metadata to the detected project")
  .option("-c, --cwd <path>", "Working directory", process.cwd())
  .action(async (legacySlug: string, options) => {
    if (!/^[\w-]+$/.test(legacySlug)) {
      console.error("Invalid legacy project slug.");
      process.exitCode = 1;
      return;
    }
    const project = detectProject(options.cwd);
    const { storage } = await import("../storage/index.js");
    try {
      const result = await storage.migrateLegacyProject(project, legacySlug);
      console.log(result.status === "migrated"
        ? `Migrated legacy memory ${result.legacySlug} to ${result.projectId}.`
        : `Legacy memory ${result.legacySlug} is already attached to ${result.projectId}.`);
    } catch (error) {
      console.error(`Migration failed: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  });

program
  .command("show <project>")
  .description("Show project context, taste, and recent sessions")
  .action(async (projectSlug: string) => {
    if (!/^[\w-]+$/.test(projectSlug)) {
      console.error("Invalid project slug.");
      process.exitCode = 1;
      return;
    }
    console.log(chalk.blue(`📋 Project: ${projectSlug}\n`));

    const { storage } = await import("../storage/index.js");
    const { redactor } = await import("../privacy/index.js");
    let storageId = projectSlug;
    const projects = await storage.listProjects();
    if (!projects.includes(storageId)) {
      const idPattern = new RegExp(`^${projectSlug}-[a-f0-9]{16}$`);
      const matches = projects.filter(name => idPattern.test(name));
      if (matches.length > 1) {
        console.error(`Multiple projects share this slug. Use one of: ${matches.join(", ")}`);
        process.exitCode = 1;
        return;
      }
      if (matches.length === 1 && matches[0]) storageId = matches[0];
    }
    const saved = await storage.readProjectContext(storageId);
    const notes = redactor.redact(storage.readProjectNotes(storageId)).trim();
    if (!saved && !notes) {
      console.error(chalk.red("Project not found"));
      process.exitCode = 1;
      return;
    }

    console.log(chalk.bold("Global Taste:"));
    console.log(redactor.redact(await storage.readTaste()).trim());
    if (notes) {
      console.log(chalk.bold("\nRemembered Notes:"));
      console.log(notes);
    }
    if (!saved) return;
    const context = redactor.redactObject(saved);

    console.log(chalk.bold("Context:"));
    console.log(context.context || "(empty)");

    if (context.facts?.length) {
      console.log(chalk.bold("\nFacts & Preferences:"));
      for (const fact of context.facts.slice(0, 20)) {
        console.log(`  - ${fact.topic}: ${fact.value}`);
      }
    }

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

    if (context.patterns?.length) {
      console.log(chalk.bold("\nPatterns:"));
      for (const pattern of context.patterns.slice(0, 10)) {
        console.log(`  - ${pattern.description}`);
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
    const { storage } = await import("../storage/index.js");
    const taste = await storage.readTaste();
    console.log(taste);
  });

program
  .command("session-start")
  .description("Test session start context injection (for debugging)")
  .option("-c, --cwd <path>", "Working directory", process.cwd())
  .action(async (options) => {
    const { handleSessionStart } = await import("../hooks/session-start.js");
    const result = await handleSessionStart(options.cwd);
    console.log(chalk.bold("Global Taste:"));
    console.log(result.globalTaste.slice(0, 500) + "...");
    console.log(chalk.bold("\nProject Context:"));
    console.log(result.projectContext?.context?.slice(0, 500) + "..." || "(none)");
    console.log(chalk.bold("\nSystem Prompt Addition:"));
    console.log(result.systemPromptAddition.slice(0, 1000) + "...");
  });

program
  .command("session-test")
  .description("Test full session lifecycle (start -> work -> end -> verify cross-session)")
  .option("-c, --cwd <path>", "Working directory", process.cwd())
  .action(async (options) => {
    console.log(chalk.blue("🧪 Testing full session lifecycle...\n"));
    const cwd = options.cwd || process.cwd();
    const { storage } = await import("../storage/index.js");
    const { handleSessionStart } = await import("../hooks/session-start.js");
    const { startSession, endSession, recordCommand, recordFileEdit, recordError } =
      await import("../hooks/session-collector.js");
    
    // Step 1: Start session
    console.log(chalk.cyan("Step 1: Starting session..."));
    const collector = startSession(cwd);
    const sessionId = collector.getSessionId();
    console.log(chalk.green(`  ✓ Session started: ${sessionId}`));
    
    // Step 2: Simulate work
    console.log(chalk.cyan("\nStep 2: Simulating work..."));
    recordCommand("pnpm test", 0, 5000);
    recordCommand("git add .", 0, 100);
    recordCommand("git commit -m 'feat: add new feature'", 0, 2000);
    recordFileEdit("src/new-feature.ts", "create", 50);
    recordFileEdit("tests/new-feature.test.ts", "create", 30);
    recordError("TypeError: Cannot read property 'foo' of undefined", "src/new-feature.ts:10");
    console.log(chalk.green("  ✓ Recorded commands, file edits, and errors"));
    
    // Step 3: End session
    console.log(chalk.cyan("\nStep 3: Ending session..."));
    await endSession();
    console.log(chalk.green("  ✓ Session ended and saved"));
    
    // Step 4: Verify session was saved
    console.log(chalk.cyan("\nStep 4: Verifying session data..."));
    const session = await storage.readSession(sessionId);
    if (session) {
      console.log(chalk.green(`  ✓ Session found: ${session.id}`));
      console.log(chalk.gray(`    Commands: ${session.commands.length}`));
      console.log(chalk.gray(`    Files edited: ${session.filesEdited.length}`));
      console.log(chalk.gray(`    Errors: ${session.errors.length}`));
      console.log(chalk.gray(`    Duration: ${session.durationMs}ms`));
    } else {
      console.log(chalk.red("  ✗ Session not found!"));
    }
    
    // Step 5: Verify extraction ran
    console.log(chalk.cyan("\nStep 5: Checking extracted knowledge..."));
    const extracted = await storage.readExtractedKnowledge(sessionId);
    if (extracted) {
      console.log(chalk.green(`  ✓ Extraction found: ${extracted.summary}`));
      console.log(chalk.gray(`    Decisions: ${extracted.decisions.length}`));
      console.log(chalk.gray(`    Gotchas: ${extracted.gotchas.length}`));
      console.log(chalk.gray(`    Conventions: ${extracted.conventions.length}`));
    } else {
      console.log(chalk.yellow("  ⚠ No extraction yet (may need min duration/commands)"));
    }
    
    // Step 6: Test cross-session memory (start new session)
    console.log(chalk.cyan("\nStep 6: Testing cross-session memory..."));
    const contextResult = await handleSessionStart(cwd);
    if (contextResult.systemPromptAddition.includes("THEBIGBRAIN CONTEXT")) {
      console.log(chalk.green("  ✓ Context injection working"));
      if (contextResult.projectContext) {
        console.log(chalk.gray(`    Project: ${contextResult.projectContext.name}`));
        console.log(chalk.gray(`    Decisions: ${contextResult.projectContext.decisions.length}`));
        console.log(chalk.gray(`    Gotchas: ${contextResult.projectContext.gotchas.length}`));
      }
    } else {
      console.log(chalk.red("  ✗ Context injection failed"));
    }
    
    console.log(chalk.green("\n✅ Session test complete!"));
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
  .description("Preview changes to durable Markdown memory")
  .requiredOption("--dry-run", "Preview only; no files are transferred")
  .option("--against <directory>", "Compare with a local snapshot (default: empty)")
  .action(async (options) => {
    const { previewSync } = await import("./sync-preview.js");
    try {
      const changes = await previewSync(resolveStoragePath(getConfig().storage.rootPath), options.against);
      console.log(changes.length ? changes.join("\n") : "No changes.");
    } catch (error) {
      console.error(`Sync preview failed: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  });

program
  .command("uninstall-hooks <config>")
  .description("Remove this checkout's plugin entry from an OpenCode config")
  .option("--plugin <directory>", "Override the installed plugin directory")
  .action(async (configPath: string, options) => {
    const { uninstallHooks } = await import("./uninstall-hooks.js");
    try {
      const pluginPath = options.plugin ?? fileURLToPath(new URL("../../dist/hooks", import.meta.url));
      const removed = await uninstallHooks(configPath, pluginPath);
      console.log(removed ? `Removed ${removed} plugin registration(s).` : "No matching plugin registration.");
    } catch (error) {
      console.error(`Uninstall failed: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  });

program
  .command("config")
  .description("Show current configuration")
  .action(() => {
    const config = getConfig();
    console.log(JSON.stringify(config, null, 2));
  });

await program.parseAsync();
