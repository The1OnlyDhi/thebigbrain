import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

async function entries(path: string) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  }
}

async function snapshot(root: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function collect(directory: string, names: string[]): Promise<void> {
    for (const entry of await entries(join(root, directory))) {
      if (entry.isFile() && names.includes(entry.name)) {
        const path = `${directory}/${entry.name}`;
        files.set(path, await readFile(join(root, path)));
      }
    }
  }
  const directories = await entries(root);
  if (directories.some(entry => entry.isDirectory() && entry.name === "global")) {
    await collect("global", ["taste.md"]);
  }
  if (directories.some(entry => entry.isDirectory() && entry.name === "projects")) {
    for (const project of await entries(join(root, "projects"))) {
      if (project.isDirectory()) {
        await collect(`projects/${project.name}`, ["context.md", "remembered.md", "sessions.md"]);
      }
    }
  }
  return files;
}

export async function previewSync(localRoot: string, baseline?: string): Promise<string[]> {
  const [local, previous] = await Promise.all([
    snapshot(localRoot),
    baseline === undefined ? new Map<string, Buffer>() : snapshot(resolve(baseline)),
  ]);
  const changes: string[] = [];
  for (const path of [...new Set([...local.keys(), ...previous.keys()])].sort()) {
    const current = local.get(path);
    const old = previous.get(path);
    if (current && old && current.equals(old)) continue;
    const status = current ? old ? "M" : "A" : "D";
    changes.push(`${status} ${JSON.stringify(path)}`);
  }
  return changes;
}
