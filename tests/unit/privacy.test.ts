/** Unit tests for privacy redaction */

import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { PrivacyRedactor } from "../../src/privacy/index.js";
import { getConfig } from "../../src/config/index.js";

describe("privacy", () => {
  const config = getConfig();
  const redactor = new PrivacyRedactor(config.privacy);

  describe("redact", () => {
    it("redacts API keys", () => {
      const input = 'const apiKey = "sk-1234567890abcdef1234567890abcdef"';
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_API_KEY]"));
      assert.ok(!output.includes("sk-1234567890abcdef1234567890abcdef"));
    });

    it("redacts passwords", () => {
      const input = 'password: "supersecret123"';
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_PASSWORD]"));
    });

    it("redacts connection strings", () => {
      const input = 'DATABASE_URL="postgresql://user:pass@host:5432/db"';
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_CONNECTION_STRING]"));
    });

    it("redacts private keys", () => {
      const input = `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD...\n-----END PRIVATE KEY-----`;
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_PRIVATE_KEY]"));
    });

    it("redacts AWS keys", () => {
      const input = 'AKIAIOSFODNN7EXAMPLE';
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_AWS_KEY]"));
    });

    it("redacts generic tokens", () => {
      const input = 'token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"';
      const output = redactor.redact(input);
      assert.ok(output.includes("[REDACTED_TOKEN]"));
    });

    it("preserves non-sensitive text", () => {
      const input = 'console.log("hello world"); const x = 42;';
      const output = redactor.redact(input);
      assert.strictEqual(output, input);
    });
  });

  describe("redactObject", () => {
    it("redacts nested objects", () => {
      const input = {
        apiKey: 'apiKey = "sk-1234567890abcdef1234567890abcdef"',
        nested: {
          password: 'password: "secret123"',
          normal: "value",
        },
        array: ['token: "abcdefghijklmnopqrstuvwxyz123456"', "safe"],
      };
      const output = redactor.redactObject(input);
      assert.ok(output.apiKey.includes("[REDACTED_API_KEY]"));
      assert.ok(output.nested.password.includes("[REDACTED_PASSWORD]"));
      assert.strictEqual(output.nested.normal, "value");
      assert.ok(output.array[0].includes("[REDACTED_TOKEN]"));
      assert.strictEqual(output.array[1], "safe");
    });
  });

  describe("detectSecrets", () => {
    it("detects secrets in text", () => {
      const input = 'apiKey = "sk-1234567890abcdef1234567890abcdef"';
      const findings = redactor.detectSecrets(input);
      assert.ok(findings.length > 0);
      assert.ok(findings.some(f => f.pattern === "api-key"));
    });
  });
});