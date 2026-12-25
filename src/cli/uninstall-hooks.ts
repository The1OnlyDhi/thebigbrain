import { mkdtemp, readFile, realpath, rename, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";

export async function uninstallHooks(configPath: string, pluginPath: string): Promise<number> {
  const path = await realpath(configPath);
  const source = await readFile(path, "utf8");
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  let output = source.slice(bom.length);
  const errors: ParseError[] = [];
  const config = parse(output, errors, { allowTrailingComma: true });
  if (errors.length || !config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("Expected a valid OpenCode JSON/JSONC object.");
  }
  if (config.plugins === undefined) return 0;
  if (!Array.isArray(config.plugins)) throw new Error("Expected a plugins array.");

  const comparable = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const target = comparable(resolve(pluginPath));
  let removed = 0;
  for (let index = config.plugins.length - 1; index >= 0; index--) {
    const plugin = config.plugins[index];
    const specifier = typeof plugin === "string" ? plugin : plugin?.package;
    if (typeof specifier !== "string") continue;
    const resolved = specifier.startsWith("file:") ? fileURLToPath(specifier)
      : specifier.startsWith("~/") ? resolve(homedir(), specifier.slice(2))
        : resolve(dirname(resolve(configPath)), specifier);
    if (comparable(resolved) !== target) continue;
    output = applyEdits(output, modify(output, ["plugins", index], undefined, {}));
    removed++;
  }
  if (!removed) return 0;

  const temporaryDirectory = await mkdtemp(join(dirname(path), ".brain-uninstall-"));
  const temporaryFile = join(temporaryDirectory, "config");
  try {
    await writeFile(temporaryFile, bom + output, { mode: (await stat(path)).mode & 0o777 });
    if (await readFile(path, "utf8") !== source) throw new Error("Config changed during uninstall; retry.");
    await rename(temporaryFile, path);
  } finally {
    await unlink(temporaryFile).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    await rmdir(temporaryDirectory);
  }
  return removed;
}
