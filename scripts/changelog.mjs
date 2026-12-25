import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const argumentsList = process.argv.slice(2);
const range = argumentsList.find(argument => argument !== "--write") ?? "HEAD";
const log = execFileSync("git", ["log", "--no-merges", "--format=%s", range, "--"], {
  cwd: root, encoding: "utf8",
});
const groups = [
  { title: "Added", types: ["feat"], entries: [] },
  { title: "Changed", types: ["perf", "refactor"], entries: [] },
  { title: "Fixed", types: ["fix"], entries: [] },
];
for (const subject of log.trim().split(/\r?\n/)) {
  const match = /^(\w+)(?:\(([^)]+)\))?!?: (.+)$/.exec(subject);
  if (!match) continue;
  const [, type, scope, summary] = match;
  const group = groups.find(item => item.types.includes(type));
  if (group) group.entries.push(`- ${scope ? `**${scope}:** ` : ""}${summary}`);
}
const sections = groups.filter(group => group.entries.length)
  .map(group => `### ${group.title}\n\n${group.entries.join("\n")}`);
if (!sections.length) throw new Error(`No user-facing Conventional Commits found in ${range}.`);

const entry = `## ${version}\n\n${sections.join("\n\n")}\n`;
if (argumentsList.includes("--write")) {
  const file = new URL("CHANGELOG.md", root);
  let existing = "";
  try {
    existing = readFileSync(file, "utf8").replace(/^# Changelog\r?\n\s*/, "");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing.split(/\r?\n/).includes(`## ${version}`)) {
    throw new Error(`CHANGELOG.md already has version ${version}; review the existing entry.`);
  }
  writeFileSync(file, `# Changelog\n\n${entry}${existing ? `\n${existing}` : ""}`);
} else {
  process.stdout.write(entry);
}
