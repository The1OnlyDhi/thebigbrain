/** LLM-based extraction using Google Gemini */

import { GoogleGenerativeAI } from "@google/generative-ai";
import { getConfig } from "../config/index.js";
import { redactor } from "../privacy/index.js";
import type { SessionMeta, ExtractedKnowledge, Decision, Gotcha, Convention } from "../types.js";

const EXTRACTION_PROMPT = `You are an expert software engineer analyzing a coding session to extract durable knowledge for a personal AI memory system.

SESSION DATA:
- Session ID: {sessionId}
- Project: {projectSlug}
- Duration: {durationMs}ms
- Commands: {commandCount}
- Files Edited: {fileCount}
- Errors: {errorCount}

COMMANDS (chronological):
{commands}

FILES EDITED:
{filesEdited}

ERRORS:
{errors}

GIT DIFF STAT:
{gitDiffStat}

EXTRACT THE FOLLOWING (be concise, specific, and actionable):

1. DECISIONS: Architectural or technical decisions made during this session.
   Format: { "title": "...", "context": "...", "decision": "...", "rationale": "...", "alternatives": ["..."], "confidence": 0.0-1.0 }

2. GOTCHAS: Tribal knowledge, traps, workarounds, non-obvious behaviors discovered.
   Format: { "title": "...", "description": "...", "severity": "low|medium|high", "workaround": "...", "relatedFiles": ["..."] }

3. CONVENTIONS: Coding conventions, patterns, or standards observed or established.
   Format: { "category": "naming|formatting|architecture|testing|git|other", "description": "...", "examples": ["..."], "confidence": 0.0-1.0 }

4. SUMMARY: 2-3 sentence narrative summary of what was accomplished and learned.

OUTPUT FORMAT (JSON only, no markdown):
{
  "decisions": [...],
  "gotchas": [...],
  "conventions": [...],
  "summary": "..."
}`;

export async function extractLLM(meta: SessionMeta): Promise<Partial<ExtractedKnowledge>> {
  const config = getConfig();
  const apiKey = process.env[config.llm.apiKeyEnv];

  if (!apiKey) {
    console.warn("[TheBigBrain] LLM API key not configured, skipping LLM extraction");
    return {};
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: config.llm.model,
      generationConfig: {
        temperature: config.llm.temperature,
        maxOutputTokens: config.llm.maxTokens,
      },
    });

    const prompt = buildPrompt(meta);
    const result = await model.generateContent(prompt);
    const response = result.response.text();

    return parseLLMResponse(response);
  } catch {
    console.error("[TheBigBrain] LLM extraction failed.");
    return {};
  }
}

function buildPrompt(meta: SessionMeta): string {
  const commands = meta.commands
    .slice(-30) // Last 30 commands
    .map(c => `- ${c.timestamp.slice(11, 19)} | ${redactor.redact(c.command)}`)
    .join("\n");

  const filesEdited = meta.filesEdited
    .slice(-20)
    .map(f => `- ${f.operation} | ${redactor.redact(f.path)} (${f.linesChanged || "?"} lines)`)
    .join("\n");

  const errors = meta.errors
    .slice(-10)
    .map(e => `- ${e.timestamp.slice(11, 19)} | ${redactor.redact(e.message)}`)
    .join("\n");

  const gitDiff = meta.gitDiffStat
    ? `Files: ${meta.gitDiffStat.filesChanged}, +${meta.gitDiffStat.insertions}/-${meta.gitDiffStat.deletions}`
    : "Not available";

  return EXTRACTION_PROMPT
    .replace("{sessionId}", () => redactor.redact(meta.id))
    .replace("{projectSlug}", () => redactor.redact(meta.projectSlug))
    .replace("{durationMs}", String(meta.durationMs || 0))
    .replace("{commandCount}", String(meta.commands.length))
    .replace("{fileCount}", String(meta.filesEdited.length))
    .replace("{errorCount}", String(meta.errors.length))
    .replace("{commands}", () => commands || "None")
    .replace("{filesEdited}", () => filesEdited || "None")
    .replace("{errors}", () => errors || "None")
    .replace("{gitDiffStat}", gitDiff);
}

function parseLLMResponse(response: string): Partial<ExtractedKnowledge> {
  try {
    // Extract JSON from response (handle potential markdown code fences)
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    const jsonStr = jsonMatch ? jsonMatch[0] : response;
    const parsed = JSON.parse(jsonStr);

    return {
      decisions: (parsed.decisions || []).map((d: any) => ({
        ...d,
        confidence: typeof d.confidence === "number" ? d.confidence : 0.7,
      })) as any[],
      gotchas: (parsed.gotchas || []).map((g: any) => ({
        ...g,
        severity: ["low", "medium", "high"].includes(g.severity) ? g.severity : "medium",
      })) as any[],
      conventions: (parsed.conventions || []).map((c: any) => ({
        ...c,
        category: ["naming", "formatting", "architecture", "testing", "git", "other"].includes(c.category) ? c.category : "other",
        confidence: typeof c.confidence === "number" ? c.confidence : 0.7,
      })) as any[],
      summary: parsed.summary || "LLM extraction completed",
    };
  } catch {
    console.error("[TheBigBrain] Failed to parse LLM response.");
    return { summary: "LLM extraction failed to parse" };
  }
}
