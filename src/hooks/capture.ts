/** Captures completed OpenCode chats into project memory */

import { createHash } from "node:crypto";
import type { SessionMeta } from "../types.js";

export interface ChatMessagePart {
  type?: string;
  text?: string;
}

export interface ChatSessionMessage {
  type?: string;
  text?: string;
  content?: ChatMessagePart[];
  location?: { directory: string };
  time?: { created?: number; completed?: number };
}

export interface ChatCaptureContext {
  directory?: string;
  session: {
    context(input: { sessionID: string }): Promise<unknown>;
    get?(input: { sessionID: string }): Promise<unknown>;
  };
}

const capturedSignatures = new Map<string, string>();

export function formatTranscript(messages: ChatSessionMessage[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.type === "user" && typeof message.text === "string") {
      const text = message.text.trim();
      if (text) lines.push(`User: ${text}`);
    } else if (message.type === "assistant") {
      const parts = Array.isArray(message.content) ? message.content : [];
      const text = parts
        .filter(part => part?.type === "text" && typeof part.text === "string")
        .map(part => part.text!.trim())
        .filter(Boolean)
        .join("\n")
        .trim();
      if (text) lines.push(`Assistant: ${text}`);
    }
  }
  return lines.join("\n\n");
}

export function buildChatSessionMeta(
  sessionID: string,
  projectSlug: string,
  messages: ChatSessionMessage[]
): SessionMeta {
  const timestamps: number[] = [];
  for (const message of messages) {
    const created = message.time?.created;
    if (typeof created === "number" && Number.isFinite(created)) timestamps.push(created);
    const completed = message.time?.completed;
    if (typeof completed === "number" && Number.isFinite(completed)) timestamps.push(completed);
  }
  const startedAt = timestamps.length > 0 ? Math.min(...timestamps) : Date.now();
  const endedAt = timestamps.length > 0 ? Math.max(...timestamps) : startedAt;
  return {
    id: sessionID,
    projectSlug,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    durationMs: Math.max(0, endedAt - startedAt),
    commands: [],
    filesEdited: [],
    errors: [],
    workingDirectory: ".",
  };
}

/**
 * Reads the finished chat transcript, extracts durable project memory, and appends
 * the session log. Repeated idle events with the same transcript are ignored.
 */
export async function captureChatSession(
  ctx: ChatCaptureContext,
  sessionID: string
): Promise<boolean> {
  if (!/^[\w-]+$/.test(sessionID)) return false;

  const { getConfig } = await import("../config/index.js");
  const config = getConfig();
  if (!config.hooks.enabled) return false;

  const info = await ctx.session.get?.({ sessionID }) as {
    parentID?: string;
    location?: { directory: string };
  } | undefined;
  const directory = info?.location?.directory ?? ctx.directory;
  if (info?.parentID || !directory) return false;

  const raw = await ctx.session.context({ sessionID });
  const history = Array.isArray(raw) ? raw as ChatSessionMessage[] : [];
  // A moved session keeps its chat history; only the current location's
  // segment belongs in this project's memory.
  let segmentStart = history.length;
  while (segmentStart > 0 && history[segmentStart - 1]?.type !== "location-switched") {
    segmentStart--;
  }
  const moveDirectory = history[segmentStart - 1]?.location?.directory;
  if (moveDirectory && moveDirectory !== directory) return false;
  const messages = history.slice(segmentStart);
  const transcript = formatTranscript(messages);
  if (!transcript.includes("User: ") || !transcript.includes("Assistant: ")) return false;

  const { detectProject } = await import("../project-detection/index.js");
  const project = detectProject(directory);
  if (!project.id) return false;

  const { storage } = await import("../storage/index.js");
  await storage.prepareProject(project);
  const projectId = project.id;
  if (segmentStart === 0) {
    const previous = await storage.readSession(sessionID);
    if (previous && previous.projectSlug !== projectId) return false;
  }
  const signature = createHash("sha256").update(projectId).update("\0").update(transcript).digest("hex");
  if (capturedSignatures.get(sessionID) === signature) return false;
  capturedSignatures.set(sessionID, signature);

  try {
    const meta = buildChatSessionMeta(sessionID, projectId, messages);
    await storage.writeSession(meta);

    if (config.extraction.enabled) {
      const { runExtraction } = await import("../extractor/index.js");
      // Assistant replies can echo a previous project's chat or temporary task context.
      const evidence = segmentStart > 0 || storage.readSessionContext(sessionID)
        ? formatTranscript(messages.filter(message => message.type === "user"))
        : transcript;
      const knowledge = await runExtraction(meta, evidence);
      if (!knowledge) await storage.appendSessionLog(meta);
    } else {
      await storage.appendSessionLog(meta);
    }
    return true;
  } catch (error) {
    capturedSignatures.delete(sessionID);
    throw error;
  }
}
