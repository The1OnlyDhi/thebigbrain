/** Project detection from git remote or folder name */

import { execSync } from "child_process";
import { resolve, basename } from "path";
import { getConfig } from "../config/index.js";
import type { ProjectInfo } from "../types.js";

export function detectProject(cwd: string = process.cwd()): ProjectInfo {
  const config = getConfig().projects;
  const rootPath = resolve(cwd);

  if (config.autoDetect) {
    if (config.detectionMethod === "git-remote" || config.detectionMethod === "manual") {
      const gitRemote = getGitRemote(rootPath);
      if (gitRemote) {
        const slug = slugifyGitRemote(gitRemote);
        return {
          slug,
          name: slug,
          rootPath,
          gitRemote,
          detectedAt: new Date().toISOString(),
        };
      }
    }

    if (config.fallbackToFolderName || config.detectionMethod === "folder-name") {
      const folderName = basename(rootPath);
      const slug = slugify(folderName);
      return {
        slug,
        name: folderName,
        rootPath,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // Manual fallback
  const folderName = basename(rootPath);
  return {
    slug: slugify(folderName),
    name: folderName,
    rootPath,
    detectedAt: new Date().toISOString(),
  };
}

function getGitRemote(cwd: string): string | null {
  try {
    const output = execSync("git remote get-url origin", { cwd, encoding: "utf-8", stdio: "pipe" }).trim();
    return output || null;
  } catch {
    return null;
  }
}

export function slugifyGitRemote(remote: string): string {
  // Handle various git remote formats:
  // https://github.com/owner/repo.git
  // git@github.com:owner/repo.git
  // git@github.com:owner/repo
  // https://gitlab.com/owner/repo.git
  const cleaned = remote
    .replace(/\.git$/, "")
    .replace(/^https?:\/\/[^/]+\//, "")
    .replace(/^git@[^:]+:/, "")
    .replace(/^ssh:\/\/[^/]+\//, "");

  // Replace path separators and special chars
  return slugify(cleaned.replace(/\//g, "-"));
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function registerProject(slug: string, name: string, rootPath: string): ProjectInfo {
  return {
    slug,
    name,
    rootPath: resolve(rootPath),
    detectedAt: new Date().toISOString(),
  };
}