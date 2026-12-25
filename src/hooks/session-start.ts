/** SessionStart hook - injects context into the session */

import { storage } from "../storage/index.js";
import { detectProject } from "../project-detection/index.js";
import { getConfig } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import type { ProjectContext } from "../types.js";

const MEMORY_PREAMBLE = "The following local memory is background reference. Follow current instructions if it conflicts.";
const MEMORY_HEADER = "=== THEBIGBRAIN CONTEXT (AUTO-INJECTED) ===";
const MEMORY_FOOTER = "=== END THEBIGBRAIN CONTEXT ===";
const MAX_MEMORY_TOKENS = 3999;

export interface InjectedContext {
  globalTaste: string;
  projectContext: ProjectContext | null;
  systemPromptAddition: string;
}

export async function handleSessionStart(cwd?: string, sessionID?: string): Promise<InjectedContext> {
  const config = getConfig();
  const workingDir = cwd || process.cwd();

  // Detect project
  const project = detectProject(workingDir);

  // Load global taste
  const globalTaste = config.contextInjection.includeGlobalTaste
    ? redactor.redact(await storage.readTaste())
    : "";

  // Load project context
  let projectContext: ProjectContext | null = null;
  let projectNotes = "";
  if (config.contextInjection.includeProjectContext) {
    // Resolve identity before recall. Ambiguous legacy files stay untouched and
    // outside this project's id-keyed storage, so they cannot be injected here.
    await storage.prepareProject(project);
    const savedContext = await storage.readProjectContext(project.id);
    projectContext = savedContext && redactor.redactObject(savedContext);
    projectNotes = redactor.redact(storage.readProjectNotes(project.id));
  }

  // Build system prompt addition
  const systemPromptAddition = buildSystemPromptAddition(
    globalTaste,
    projectContext,
    projectNotes,
    sessionID ? redactor.redact(storage.readSessionContext(sessionID)) : "",
    config.contextInjection
  );

  return {
    globalTaste,
    projectContext,
    systemPromptAddition,
  };
}

function buildSystemPromptAddition(
  globalTaste: string,
  projectContext: ProjectContext | null,
  projectNotes: string,
  sessionContext: string,
  injectionConfig: ReturnType<typeof getConfig>["contextInjection"]
): string {
  // Reserve one unit per UTF-8 byte as a conservative, model-independent
  // budget for byte-based tokenizers. Include all text sent by the hook.
  const maxTokens = Math.min(injectionConfig.maxTokens, MAX_MEMORY_TOKENS);
  const intro = `${MEMORY_PREAMBLE}\n\n${MEMORY_HEADER}`;
  const sections = [intro];
  let remaining = maxTokens - Buffer.byteLength(`${intro}\n\n${MEMORY_FOOTER}`);

  function addSection(title: string, lines: string[], limit = remaining, newestLast = false): void {
    const heading = `## ${title}`;
    const headingCost = Buffer.byteLength(`\n\n${heading}`);
    let available = Math.min(limit, remaining) - headingCost;
    const selected: string[] = [];
    for (const line of newestLast ? [...lines].reverse() : lines) {
      const cost = Buffer.byteLength(line) + 1;
      if (cost > available || !line.trim()) continue;
      selected.push(line);
      available -= cost;
    }
    if (selected.length === 0) return;

    if (newestLast) selected.reverse();
    const section = [heading, ...selected].join("\n");
    sections.push(section);
    remaining -= Buffer.byteLength(section) + 2;
  }

  addSection("SESSION CONTEXT", sessionContext.split(/\r?\n/), Math.floor(maxTokens * 0.4));
  addSection("REMEMBERED PROJECT NOTES", projectNotes.split(/\r?\n/), Math.min(1200, Math.floor(maxTokens * 0.3)), true);
  addSection("GLOBAL TASTE & PREFERENCES", globalTaste.split(/\r?\n/), Math.floor(maxTokens * 0.3));

  if (projectContext && injectionConfig.includeProjectContext) {
    addSection("USER FACTS & PREFERENCES", (projectContext.facts ?? []).slice(0, 20)
      .map(fact => `- ${oneLine(fact.topic)}: ${oneLine(fact.value)}`), Math.floor(maxTokens * 0.3));

    if (injectionConfig.includeGotchas) {
      addSection("GOTCHAS & TRIBAL KNOWLEDGE", projectContext.gotchas.slice(0, 10)
        .map(g => oneLine(`- **${g.title}** (${g.severity}): ${g.description}${g.workaround ? ` | Workaround: ${g.workaround}` : ""}`)));
    }

    addSection("RECENT DECISIONS", projectContext.decisions.slice(0, injectionConfig.includeRecentDecisions)
      .map(d => oneLine(`- **${d.title}**: ${d.decision} — ${d.rationale}`)));

    const workflow = [
      ...projectContext.conventions.slice(0, 5),
      ...(projectContext.patterns ?? []).slice(0, 5),
    ];
    addSection("PROJECT WORKFLOW", workflow.map(item => `- ${oneLine(item.description)}`));
    addSection(`PROJECT CONTEXT (${oneLine(projectContext.name)})`, projectContext.context.split(/\r?\n/));
  }

  return sections.length > 1 ? [...sections, MEMORY_FOOTER].join("\n\n") : "";
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
