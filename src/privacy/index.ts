/** Privacy redaction for sensitive data */

import type { PrivacyConfig, PrivacyPattern } from "../types.js";
import { getConfig } from "../config/index.js";

export class PrivacyRedactor {
  private patterns: RegExp[];
  private replacements: string[];

  constructor(config?: PrivacyConfig) {
    const cfg = config || getConfig().privacy;
    const allPatterns = [...cfg.patterns, ...cfg.customPatterns];
    this.patterns = allPatterns.map(p => new RegExp(p.pattern, "gi"));
    this.replacements = allPatterns.map(p => p.replacement);
  }

  redact(text: string): string {
    if (!getConfig().privacy.enabled) return text;

    let result = text;
    for (let i = 0; i < this.patterns.length; i++) {
      const pattern = this.patterns[i];
      const replacement = this.replacements[i];
      if (pattern && replacement) {
        result = result.replace(pattern, replacement);
      }
    }
    return result;
  }

  redactObject<T extends Record<string, any>>(obj: T): T {
    const redacted: Record<string, any> = { ...obj };
    for (const key of Object.keys(redacted)) {
      const value = redacted[key];
      if (typeof value === "string") {
        redacted[key] = this.redact(value);
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        redacted[key] = this.redactObject(value);
      } else if (Array.isArray(value)) {
        redacted[key] = value.map(v =>
          typeof v === "string" ? this.redact(v) : (v && typeof v === "object" ? this.redactObject(v) : v)
        );
      }
    }
    return redacted as T;
  }

  /** Check if text contains potential secrets (for warnings) */
  detectSecrets(text: string): { pattern: string; match: string }[] {
    const findings: { pattern: string; match: string }[] = [];
    const cfg = getConfig().privacy;
    const allPatterns = [...cfg.patterns, ...cfg.customPatterns];

    for (const p of allPatterns) {
      const regex = new RegExp(p.pattern, "gi");
      const matches = text.match(regex);
      if (matches) {
        for (const match of matches) {
          findings.push({ pattern: p.name, match: match.slice(0, 50) });
        }
      }
    }
    return findings;
  }
}

export const redactor = new PrivacyRedactor();