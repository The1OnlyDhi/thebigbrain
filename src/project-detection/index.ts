/** Project detection from git remote or folder name */

import { createHash } from "node:crypto";
import { execSync } from "child_process";
import { realpathSync } from "node:fs";
import { resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { getConfig } from "../config/index.js";
import type { ProjectInfo } from "../types.js";

export function detectProject(cwd: string = process.cwd()): ProjectInfo {
  const config = getConfig().projects;
  const rootPath = resolve(cwd);
  const folderName = basename(rootPath) || rootPath;

  if (config.autoDetect) {
    if (config.detectionMethod === "git-remote" || config.detectionMethod === "manual") {
      const gitRemote = getGitRemote(rootPath);
      if (gitRemote) {
        const slug = readableSlug(slugifyGitRemote(gitRemote));
        const identity = `git:${normalizeGitRemote(gitRemote, rootPath)}`;
        return {
          id: projectId(slug, identity),
          identity,
          slug,
          legacySlug: slug,
          name: slug,
          rootPath,
          gitRemote,
          detectedAt: new Date().toISOString(),
        };
      }
    }

    if (config.fallbackToFolderName || config.detectionMethod === "folder-name") {
      return pathProject(rootPath, folderName);
    }
  }

  // Manual fallback
  return pathProject(rootPath, folderName);
}

function pathProject(rootPath: string, folderName: string): ProjectInfo {
  const slug = readableSlug(slugify(folderName));
  const identity = `path:${canonicalRootPath(rootPath)}`;
  return {
    id: projectId(slug, identity),
    identity,
    slug,
    legacySlug: slug,
    name: folderName,
    rootPath,
    detectedAt: new Date().toISOString(),
  };
}

function readableSlug(value: string): string {
  return value || "project";
}

function getGitRemote(cwd: string): string | null {
  try {
    const output = execSync("git remote get-url origin", { cwd, encoding: "utf-8", stdio: "pipe" }).trim();
    return output || null;
  } catch {
    return null;
  }
}

export function projectIdentityHash(identity: string): string {
  return createHash("sha256").update(identity).digest("hex");
}

function projectId(slug: string, identity: string): string {
  return `${slug}-${projectIdentityHash(identity).slice(0, 16)}`;
}

/** Normalize a local project root for stable, case-insensitive comparison on Windows. */
export function canonicalRootPath(rootPath: string): string {
  let canonical = resolve(rootPath);
  try {
    canonical = realpathSync.native(canonical);
  } catch {
    // A missing path still has a deterministic resolved identity.
  }
  canonical = canonical.replace(/\\/g, "/");
  if (process.platform === "win32") canonical = canonical.toLowerCase();
  if (canonical === "/" || /^[a-z]:\/$/.test(canonical)) return canonical;
  return canonical.replace(/\/+$/, "");
}

/**
 * Canonical repository identity including host, port when present, and full
 * namespace/path. Credentials, scheme differences, and a trailing .git are ignored.
 */
export function normalizeGitRemote(remote: string, baseDir: string = process.cwd()): string {
  const trimmed = remote.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  if (trimmed.includes("://")) {
    try {
      const url = new URL(trimmed);
      if (url.protocol === "file:") {
        return `file:${canonicalRootPath(fileURLToPath(url))}`;
      }
      const host = url.host.toLowerCase();
      const path = normalizeRemotePath(decodeURIComponent(url.pathname));
      return path ? `${host}/${path}` : host;
    } catch {
      // Fall through to path handling for malformed URLs.
    }
  } else if (!/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    const scp = trimmed.match(/^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/);
    if (scp && scp[1] && scp[2]) {
      const path = normalizeRemotePath(scp[2]);
      return path ? `${scp[1].toLowerCase()}/${path}` : scp[1].toLowerCase();
    }
  }
  const local = resolve(baseDir, trimmed);
  return `file:${canonicalRootPath(local)}`;
}

function normalizeRemotePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\.git$/i, "");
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
  const resolvedRoot = resolve(rootPath);
  const readable = readableSlug(slugify(slug || name));
  const identity = `path:${canonicalRootPath(resolvedRoot)}`;
  return {
    id: projectId(readable, identity),
    identity,
    slug: readable,
    legacySlug: readable,
    name,
    rootPath: resolvedRoot,
    detectedAt: new Date().toISOString(),
  };
}