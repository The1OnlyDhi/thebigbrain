/** SessionStart hook - injects context into the session */

import { storage } from "../storage/index.js";
import { detectProject } from "../project-detection/index.js";
import { getConfig } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import type { ProjectContext } from "../types.js";

export interface InjectedContext {
  globalTaste: string;
  projectContext: ProjectContext | null;
  systemPromptAddition: string;
}

export async function handleSessionStart(cwd?: string): Promise<InjectedContext> {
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
    const savedContext = await storage.readProjectContext(project.slug);
    projectContext = savedContext && redactor.redactObject(savedContext);
    if (project.slug) {
      projectNotes = redactor.redact(storage.readProjectNotes(project.slug));
      if (projectNotes.length > 1200) {
        projectNotes = projectNotes.slice(projectNotes.indexOf("\n", projectNotes.length - 1200) + 1);
      }
    }
  }

  // Build system prompt addition
  const systemPromptAddition = buildSystemPromptAddition(
    globalTaste,
    projectContext,
    projectNotes,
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
  injectionConfig: ReturnType<typeof getConfig>["contextInjection"]
): string {
  const sections: string[] = [];
  let tokenEstimate = 0;
  const maxTokens = injectionConfig.maxTokens;

  if (projectNotes) {
    sections.push(`## REMEMBERED PROJECT NOTES\n${projectNotes}`);
  }

  // Global taste (condensed)
  if (injectionConfig.includeGlobalTaste && globalTaste) {
    const tasteSection = condenseForTokens(globalTaste, "GLOBAL TASTE & PREFERENCES", maxTokens * 0.3);
    if (tasteSection) {
      sections.push(tasteSection);
      tokenEstimate += estimateTokens(tasteSection);
    }
  }

  // Project context
  if (projectContext && injectionConfig.includeProjectContext) {
    const projectSections: string[] = [];

    if (projectContext.context) {
      projectSections.push(`## PROJECT CONTEXT (${projectContext.name})\n${projectContext.context}`);
    }

    const facts = (projectContext.facts ?? []).slice(0, 20);
    if (facts.length > 0) {
      projectSections.push(`## USER FACTS & PREFERENCES\n${facts.map(fact => `- ${fact.topic}: ${fact.value}`).join("\n")}`);
    }

    if (injectionConfig.includeGotchas && projectContext.gotchas.length > 0) {
      const gotchas = projectContext.gotchas
        .slice(0, 10)
        .map(g => `- **${g.title}** (${g.severity}): ${g.description}${g.workaround ? ` | Workaround: ${g.workaround}` : ""}`)
        .join("\n");
      projectSections.push(`## GOTCHAS & TRIBAL KNOWLEDGE\n${gotchas}`);
    }

    if (injectionConfig.includeRecentDecisions > 0 && projectContext.decisions.length > 0) {
      const decisions = projectContext.decisions
        .slice(0, injectionConfig.includeRecentDecisions)
        .map(d => `- **${d.title}**: ${d.decision} — ${d.rationale}`)
        .join("\n");
      projectSections.push(`## RECENT DECISIONS\n${decisions}`);
    }

    const workflow = [
      ...projectContext.conventions.slice(0, 5),
      ...(projectContext.patterns ?? []).slice(0, 5),
    ];
    if (workflow.length > 0) {
      projectSections.push(`## PROJECT WORKFLOW\n${workflow.map(item => `- ${item.description}`).join("\n")}`);
    }

    if (projectSections.length > 0) {
      const projectContent = projectSections.join("\n\n");
      const projectBudget = maxTokens * 0.6 - estimateTokens(projectNotes);
      const condensed = condenseForTokens(projectContent, `PROJECT: ${projectContext.name}`, projectBudget);
      if (condensed) {
        sections.push(condensed);
        tokenEstimate += estimateTokens(condensed);
      }
    }
  }

  if (sections.length === 0) return "";

  const header = "=== THEBIGBRAIN CONTEXT (AUTO-INJECTED) ===";
  const footer = "=== END THEBIGBRAIN CONTEXT ===";
  return `${header}\n\n${sections.join("\n\n")}\n\n${footer}`;
}

function condenseForTokens(text: string, label: string, maxTokens: number): string {
  const estimated = estimateTokens(text);
  if (estimated <= maxTokens) {
    return `## ${label}\n${text}`;
  }

  // Simple truncation with note
  const ratio = maxTokens / estimated;
  const charLimit = Math.floor(text.length * ratio * 0.9); // 90% safety
  const truncated = text.slice(0, charLimit);
  const lastNewline = truncated.lastIndexOf("\n");
  const cut = lastNewline > charLimit * 0.5 ? lastNewline : charLimit;

  return `## ${label} (truncated)\n${text.slice(0, cut)}\n... [${estimated - maxTokens} tokens truncated]`;
}

function estimateTokens(text: string): number {
  // Rough estimation: ~4 chars per token for English
  return Math.ceil(text.length / 4);
}
