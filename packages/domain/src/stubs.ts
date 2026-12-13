import type { IsoDate } from "./types";

export interface StubInsertResult {
  content: string;
  stub: string | null;
  cursorOffset: number;
}

export interface StubCleanupResult {
  content: string;
  removed: boolean;
  userTyped: boolean;
}

export function formatDateStub(today: IsoDate): string {
  return `${today}: `;
}

export function formatMoveStub(today: IsoDate, moveText: string): string {
  const cleanMove = moveText.replace(/\r?\n/g, " ").trim();
  return `${today} · ${cleanMove}: `;
}

function getLastNonEmptyLine(content: string): string | null {
  const lines = content.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i]!.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

function appendStubLine(content: string, stub: string): StubInsertResult {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let prefix = content;

  if (prefix.length === 0) {
    const next = stub;
    return { content: next, stub, cursorOffset: next.length };
  }

  // Strip trailing blank lines before appending cleanly with a single newline separation.
  prefix = prefix.replace(/(?:\r?\n)+$/, "");
  const next = `${prefix}${eol}${eol}${stub}`;
  return {
    content: next,
    stub,
    cursorOffset: next.length,
  };
}

/**
 * Inserts `YYYY-MM-DD: ` at the end of a blip when opened from the feed.
 * If the last non-empty line already starts with today's date, does not insert
 * a duplicate stub and simply positions the cursor at the end.
 */
export function insertDatedStub(content: string, today: IsoDate): StubInsertResult {
  const lastLine = getLastNonEmptyLine(content);
  if (lastLine !== null && lastLine.startsWith(today)) {
    return {
      content,
      stub: null,
      cursorOffset: content.length,
    };
  }
  return appendStubLine(content, formatDateStub(today));
}

/**
 * Inserts `YYYY-MM-DD · <move text>: ` at the end of a blip when acting on a Move.
 */
export function insertMoveStub(
  content: string,
  today: IsoDate,
  moveText: string,
): StubInsertResult {
  return appendStubLine(content, formatMoveStub(today, moveText));
}

/**
 * Removes an untouched stub at the end of a note when the user closes/leaves
 * without typing after it.
 */
export function cleanupUnusedStub(content: string, stub: string): StubCleanupResult {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  // Find last non-empty line index.
  let lastIdx = lines.length - 1;
  while (lastIdx >= 0 && lines[lastIdx]!.trim().length === 0) {
    lastIdx--;
  }

  if (lastIdx < 0) {
    return { content, removed: false, userTyped: false };
  }

  const trimmedStub = stub.trim();
  const lastLineTrimmed = lines[lastIdx]!.trim();

  if (lastLineTrimmed !== trimmedStub) {
    // Either user typed after the stub, or deleted/changed it.
    const userTyped = lastLineTrimmed.startsWith(trimmedStub) && lastLineTrimmed.length > trimmedStub.length;
    return { content, removed: false, userTyped };
  }

  // Remove the stub line and any blank lines immediately preceding it.
  let cutIdx = lastIdx;
  while (cutIdx > 0 && lines[cutIdx - 1]!.trim().length === 0) {
    cutIdx--;
  }

  const kept = lines.slice(0, cutIdx);
  const nextContent = kept.length > 0 ? `${kept.join(eol)}${eol}` : "";
  return {
    content: nextContent,
    removed: true,
    userTyped: false,
  };
}
