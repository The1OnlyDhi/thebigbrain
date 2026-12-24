/** Rule-based extraction from session metadata */

import type { SessionMeta, ExtractedKnowledge, Convention, Pattern, ToolUsage } from "../types.js";
import { posix } from "node:path";

export function extractRules(meta: SessionMeta): Partial<ExtractedKnowledge> {
  const conventions = extractConventions(meta);
  const patterns = extractPatterns(meta);
  const tools = extractToolUsage(meta);

  return {
    conventions,
    patterns,
    tools,
    summary: generateSummary(meta, conventions, patterns, tools),
  };
}

function extractConventions(meta: SessionMeta): Convention[] {
  const conventions: Convention[] = [];
  const editedPaths = [...new Set(meta.filesEdited
    .filter(file => file.operation !== "delete")
    .map(file => file.path.replaceAll("\\", "/")))];
  const successfulCommands = meta.commands.filter(
    command => command.exitCode === undefined || command.exitCode === 0
  );

  // Test file naming convention
  const testFiles = editedPaths.filter(path => /\.(test|spec)\.(ts|js|tsx|jsx)$/.test(path));
  if (testFiles.length >= 3) {
    conventions.push({
      category: "testing",
      description: "Test files use .test or .spec before the file extension",
      examples: testFiles.slice(0, 5),
      confidence: 0.8,
    });
  }

  // Config file pattern
  const configFiles = editedPaths.filter(path =>
    /(?:^|\/)(?:[\w.-]+\.config\.[\w]+|\.[\w-]+rc(?:\.[\w]+)?|package\.json|tsconfig(?:\.[\w-]+)?\.json)$/.test(path)
  );
  if (configFiles.length >= 2 && configFiles.every(path => posix.dirname(path) === ".")) {
    conventions.push({
      category: "architecture",
      description: "Configuration files centralized in project root",
      examples: configFiles.slice(0, 5),
      confidence: 0.7,
    });
  }

  // Git commit style from commands
  const gitCommits = successfulCommands.filter(c =>
    /^\s*git\s+commit\s+-m\s+["']?(feat|fix|docs|style|refactor|test|chore)(\([^)]*\))?!?:/.test(c.command)
  );
  if (gitCommits.length >= 2) {
    conventions.push({
      category: "git",
      description: "Uses Conventional Commits format (feat:, fix:, etc.)",
      examples: gitCommits.slice(0, 3).map(c => c.command),
      confidence: 0.9,
    });
  }

  // Package manager detection
  const pkgCommands = successfulCommands.filter(c =>
    c.command.match(/^\s*(pnpm|npm|yarn|bun)\s/)
  );
  if (pkgCommands.length > 0) {
    const firstPkgCmd = pkgCommands[0];
    if (firstPkgCmd) {
      const pmMatch = firstPkgCmd.command.match(/^\s*(pnpm|npm|yarn|bun)/);
      const pm: string | undefined = pmMatch?.[1];
      if (pm) {
        conventions.push({
          category: "other",
          description: `Package manager: ${pm}`,
          examples: pkgCommands.slice(0, 3).map(c => c.command),
          confidence: 0.95,
        });
      }
    }
  }

  // Test runner detection
  const testCommands = successfulCommands.filter(c =>
    c.command.match(/(vitest|jest|node --test|playwright|cypress)/)
  );
  if (testCommands.length > 0) {
    const firstTestCmd = testCommands[0];
    if (firstTestCmd) {
      const runnerMatch = firstTestCmd.command.match(/(vitest|jest|node --test|playwright|cypress)/);
      const runner: string | undefined = runnerMatch?.[1];
      if (runner) {
        conventions.push({
          category: "testing",
          description: `Test runner: ${runner}`,
          examples: testCommands.slice(0, 3).map(c => c.command),
          confidence: 0.9,
        });
      }
    }
  }

  return conventions;
}

function extractPatterns(meta: SessionMeta): Pattern[] {
  const patterns: Pattern[] = [];

  // Recurring command patterns
  const recurringCommands = findRecurringPatterns(meta.commands.map(c => c.command));
  for (const [pattern, count] of Object.entries(recurringCommands)) {
    if (count >= 3) {
      patterns.push({
        name: `recurring-command-${slugify(pattern)}`,
        description: `Frequently used command pattern: ${pattern}`,
        occurrences: count,
        files: [],
        confidence: Math.min(0.5 + count * 0.1, 0.9),
      });
    }
  }

  // Error patterns
  const errorPatterns = findRecurringPatterns(meta.errors.map(e => e.message));
  for (const [pattern, count] of Object.entries(errorPatterns)) {
    if (count >= 2) {
      patterns.push({
        name: `error-pattern-${slugify(pattern)}`,
        description: `Recurring error: ${pattern}`,
        occurrences: count,
        files: [],
        confidence: Math.min(0.6 + count * 0.15, 0.95),
      });
    }
  }

  // File type focus
  const extensions = new Map<string, number>();
  for (const f of meta.filesEdited) {
    const ext = f.path.split(".").pop() || "unknown";
    extensions.set(ext, (extensions.get(ext) || 0) + 1);
  }
  for (const [ext, count] of extensions) {
    if (count >= 5) {
      patterns.push({
        name: `file-focus-${ext}`,
        description: `Heavy editing of .${ext} files`,
        occurrences: count,
        files: meta.filesEdited.filter(f => f.path.endsWith(`.${ext}`)).slice(0, 10).map(f => f.path),
        confidence: 0.7,
      });
    }
  }

  return patterns;
}

function extractToolUsage(meta: SessionMeta): ToolUsage[] {
  const toolCounts = new Map<string, { count: number; contexts: string[] }>();

  for (const cmd of meta.commands) {
    const tool = extractToolName(cmd.command);
    if (tool) {
      const existing = toolCounts.get(tool) || { count: 0, contexts: [] };
      existing.count++;
      if (existing.contexts.length < 5) {
        existing.contexts.push(cmd.command.slice(0, 100));
      }
      toolCounts.set(tool, existing);
    }
  }

  return Array.from(toolCounts.entries())
    .filter(([_, v]) => v.count >= 2)
    .map(([tool, v]) => ({
      tool,
      count: v.count,
      context: v.contexts,
    }))
    .sort((a, b) => b.count - a.count);
}

function extractToolName(command: string): string | null {
  const match = command.match(/^\s*(npx\s+)?([a-zA-Z0-9_-]+)/);
  if (match && match[2]) {
    const tool = match[2];
    // Filter out common shell builtins
    if (["cd", "ls", "cat", "echo", "mkdir", "rm", "cp", "mv", "git", "node", "npm", "pnpm", "yarn", "bun"].includes(tool)) {
      return null;
    }
    return tool;
  }
  return null;
}

function findRecurringPatterns(strings: string[]): Record<string, number> {
  const patterns: Record<string, number> = Object.create(null);
  for (const str of strings) {
    // Normalize: replace specific values with placeholders
    const normalized = str
      .replace(/\b\d+\b/g, "<NUM>")
      .replace(/["'][^"']+["']/g, '"<STR>"')
      .replace(/\/\S+/g, "/<PATH>");
    patterns[normalized] = (patterns[normalized] || 0) + 1;
  }
  return patterns;
}

function generateSummary(
  meta: SessionMeta,
  conventions: Convention[],
  patterns: Pattern[],
  tools: ToolUsage[]
): string {
  const parts: string[] = [];

  const duration = meta.durationMs === undefined
    ? "unknown duration"
    : `${Math.round(meta.durationMs / 1000)}s`;
  parts.push(`Session ${meta.id.slice(0, 8)}: ${duration}`);
  parts.push(`${meta.commands.length} commands, ${meta.filesEdited.length} file edits, ${meta.errors.length} errors`);
  if (meta.gitDiffStat) {
    const { filesChanged, insertions, deletions } = meta.gitDiffStat;
    parts.push(`Git diff: ${filesChanged} files changed, +${insertions}/-${deletions}`);
  }

  if (conventions.length > 0) {
    parts.push(`${conventions.length} conventions detected`);
  }
  if (patterns.length > 0) {
    parts.push(`${patterns.length} patterns found`);
  }
  if (tools.length > 0) {
    const topTools = tools.slice(0, 3).map(t => `${t.tool}(${t.count})`).join(", ");
    parts.push(`Top tools: ${topTools}`);
  }

  return parts.join(" | ");
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}
