/** Extraction orchestrator - combines rule-based and LLM extraction */

import { storage } from "../storage/index.js";
import { extractRules } from "./rule-based.js";
import { extractLLM } from "./llm-based.js";
import { getConfig } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import type { SessionMeta, ExtractedKnowledge, Convention, ProjectFact } from "../types.js";

export async function runExtraction(
  session: SessionMeta | string,
  transcript?: string
): Promise<ExtractedKnowledge | null> {
  const config = getConfig();

  if (!config.extraction.enabled) return null;

  if (typeof session === "string" && !/^[\w-]+$/.test(session)) {
    throw new Error("Invalid session ID for extraction.");
  }
  const meta = typeof session === "string" ? await storage.readSession(session) : session;
  if (!meta) throw new Error("Session not found for extraction.");

  console.log(`[TheBigBrain] Running extraction for session ${meta.id}...`);

  // Redact before either extractor sees the transcript. Labeled secrets only match
  // privacy patterns while the label and value are still together.
  const safeTranscript = transcript === undefined ? undefined : redactor.redact(transcript);

  // Run both extractors in parallel
  const ruleResult: Partial<ExtractedKnowledge> = config.extraction.ruleBased
    ? extractRules(meta, safeTranscript)
    : {};
  const llmResult: Partial<ExtractedKnowledge> = config.extraction.llmBased
    ? await extractLLM(meta, safeTranscript)
    : {};

  // Merge results
  const extracted = redactor.redactObject({
    facts: [...(llmResult.facts || []), ...(ruleResult.facts || [])],
    conventions: [...(llmResult.conventions || []), ...(ruleResult.conventions || [])],
    decisions: llmResult.decisions || [],
    patterns: [...(llmResult.patterns || []), ...(ruleResult.patterns || [])],
    gotchas: llmResult.gotchas || [],
    tools: ruleResult.tools || [],
    summary: llmResult.summary || ruleResult.summary || "Extraction completed",
  });
  const merged: ExtractedKnowledge = {
    ...extracted,
    facts: uniqueBy(extracted.facts ?? [], factKey),
    conventions: uniqueBy(extracted.conventions, conventionKey),
    patterns: uniqueBy(extracted.patterns, pattern => pattern.name),
    decisions: uniqueBy(extracted.decisions, decision => decision.title),
    gotchas: uniqueBy(extracted.gotchas, gotcha => gotcha.title),
    sessionId: meta.id,
    projectSlug: meta.projectSlug,
    extractedAt: new Date().toISOString(),
  };

  // Save extracted knowledge
  await storage.writeExtractedKnowledge(merged);

  // Update project context with new knowledge
  await storage.updateProjectContext(meta.projectSlug, current => ({
    facts: mergeFacts(merged.facts ?? [], current.facts ?? []),
    decisions: uniqueBy([...merged.decisions, ...current.decisions], decision => decision.title).slice(0, 50),
    gotchas: uniqueBy([...merged.gotchas, ...current.gotchas], gotcha => gotcha.title).slice(0, 50),
    conventions: uniqueBy([...merged.conventions, ...current.conventions], conventionKey).slice(0, 50),
    patterns: uniqueBy([...merged.patterns, ...(current.patterns ?? [])], pattern => pattern.name).slice(0, 50),
    sessionIndex: [{
      id: meta.id,
      date: merged.extractedAt,
      summary: merged.summary,
      durationMs: meta.durationMs ?? 0,
    }, ...current.sessionIndex.filter(entry => entry.id !== meta.id)].slice(0, 100),
  }));

  await storage.appendSessionLog(meta, merged);

  console.log(`[TheBigBrain] Extraction complete: ${merged.decisions.length} decisions, ${merged.gotchas.length} gotchas, ${merged.conventions.length} conventions`);

  return merged;
}

function factKey(fact: ProjectFact): string {
  return `${fact.topic}:${fact.value}`;
}

/** Newer facts override older values for the same topic. */
function mergeFacts(newer: ProjectFact[], existing: ProjectFact[]): ProjectFact[] {
  const seenTopics = new Set<string>();
  const merged: ProjectFact[] = [];
  for (const fact of [...newer, ...existing]) {
    const topic = fact.topic.trim().toLowerCase();
    const value = fact.value.trim();
    if (!topic || !value || seenTopics.has(topic)) continue;
    seenTopics.add(topic);
    merged.push({ topic: fact.topic.trim(), value });
  }
  return merged.slice(0, 50);
}

function conventionKey(convention: Convention): string {
  return `${convention.category}:${convention.description}`;
}

function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = keyOf(item).trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
