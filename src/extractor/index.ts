/** Extraction orchestrator - combines rule-based and LLM extraction */

import { storage } from "../storage/index.js";
import { extractRules } from "./rule-based.js";
import { extractLLM } from "./llm-based.js";
import { getConfig } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import type { SessionMeta, ExtractedKnowledge, ProjectContext, Convention, Decision, Pattern, Gotcha, ToolUsage } from "../types.js";

interface RuleResult {
  conventions?: Convention[];
  patterns?: Pattern[];
  tools?: ToolUsage[];
  summary?: string;
}

interface LLMResult {
  decisions?: Decision[];
  gotchas?: Gotcha[];
  conventions?: Convention[];
  patterns?: Pattern[];
  summary?: string;
}

export async function runExtraction(
  meta: SessionMeta,
  transcript?: string
): Promise<ExtractedKnowledge | null> {
  const config = getConfig();

  if (!config.extraction.enabled) return null;

  console.log(`[TheBigBrain] Running extraction for session ${meta.id}...`);

  // Run both extractors in parallel
  const [ruleResult, llmResult] = await Promise.all([
    config.extraction.ruleBased ? Promise.resolve(extractRules(meta)) : Promise.resolve({} as RuleResult),
    config.extraction.llmBased ? extractLLM(meta, transcript) : Promise.resolve({} as LLMResult),
  ]);

  // Merge results
  const extracted = redactor.redactObject({
    conventions: mergeConventions(ruleResult.conventions || [], llmResult.conventions || []),
    decisions: mergeDecisions(llmResult.decisions || []),
    patterns: [...(ruleResult.patterns || []), ...(llmResult.patterns || [])],
    gotchas: llmResult.gotchas || [],
    tools: ruleResult.tools || [],
    summary: llmResult.summary || ruleResult.summary || "Extraction completed",
  });
  const merged: ExtractedKnowledge = {
    ...extracted,
    sessionId: meta.id,
    projectSlug: meta.projectSlug,
    extractedAt: new Date().toISOString(),
  };

  // Save extracted knowledge
  await storage.writeExtractedKnowledge(merged);

  // Update project context with new knowledge
  await updateProjectContext(meta.projectSlug, merged);

  console.log(`[TheBigBrain] Extraction complete: ${merged.decisions.length} decisions, ${merged.gotchas.length} gotchas, ${merged.conventions.length} conventions`);

  return merged;
}

function mergeConventions(rule: any[], llm: any[]): any[] {
  const merged = [...llm]; // LLM takes precedence

  for (const r of rule) {
    const exists = merged.some(m =>
      m.category === r.category && m.description === r.description
    );
    if (!exists) {
      merged.push(r);
    }
  }

  return merged;
}

function mergeDecisions(llm: any[]): any[] {
  // Only LLM provides decisions for now
  return llm;
}

async function updateProjectContext(projectSlug: string, knowledge: ExtractedKnowledge): Promise<void> {
  const context = await storage.readProjectContext(projectSlug);
  if (!context) return;

  let updated = false;

  // Add new decisions
  for (const decision of knowledge.decisions) {
    const exists = context.decisions.some(d => d.title === decision.title);
    if (!exists) {
      context.decisions.unshift(decision);
      updated = true;
    }
  }
  context.decisions = context.decisions.slice(0, 50); // Keep last 50

  // Add new gotchas
  for (const gotcha of knowledge.gotchas) {
    const exists = context.gotchas.some(g => g.title === gotcha.title);
    if (!exists) {
      context.gotchas.unshift(gotcha);
      updated = true;
    }
  }
  context.gotchas = context.gotchas.slice(0, 50);

  // Merge conventions
  for (const convention of knowledge.conventions) {
    const exists = context.conventions.some(c =>
      c.category === convention.category && c.description === convention.description
    );
    if (!exists) {
      context.conventions.push(convention);
      updated = true;
    }
  }

  if (updated) {
    context.updatedAt = new Date().toISOString();
    await storage.writeProjectContext(context);
  }

  // Add to session index
  await storage.addSessionToIndex(projectSlug, {
    id: knowledge.sessionId,
    date: knowledge.extractedAt,
    summary: knowledge.summary,
    durationMs: 0, // Would need to pass from meta
  });
}
