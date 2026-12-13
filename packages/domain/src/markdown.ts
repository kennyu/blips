import type { MarkdownTodo } from "./types";

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const BLIP_KEY_REGEX = /^blip:\s*(.+?)\s*$/m;
const CHECKBOX_REGEX = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
const FENCE_REGEX = /^\s*(```|~~~)/;

export function extractBlipId(content: string): string | null {
  const match = FRONTMATTER_REGEX.exec(content);
  if (!match) return null;
  const fm = match[1] ?? "";
  const keyMatch = BLIP_KEY_REGEX.exec(fm);
  if (!keyMatch || !keyMatch[1]) return null;
  const raw = keyMatch[1].trim();
  // Strip optional surrounding single or double quotes.
  const unquoted = raw.replace(/^["'](.*)["']$/, "$1").trim();
  return unquoted.length > 0 ? unquoted : null;
}

export function setBlipId(content: string, blipId: string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const match = FRONTMATTER_REGEX.exec(content);

  if (!match) {
    if (content.length === 0) {
      return `---${eol}blip: ${blipId}${eol}---${eol}`;
    }
    return `---${eol}blip: ${blipId}${eol}---${eol}${content}`;
  }

  const fmBody = match[1] ?? "";
  const rest = content.slice(match[0].length);
  let nextFmBody: string;

  if (BLIP_KEY_REGEX.test(fmBody)) {
    nextFmBody = fmBody.replace(BLIP_KEY_REGEX, `blip: ${blipId}`);
  } else {
    nextFmBody = fmBody.length > 0 ? `${fmBody}${eol}blip: ${blipId}` : `blip: ${blipId}`;
  }

  const trailingNewline = match[0].endsWith("\n") ? eol : "";
  return `---${eol}${nextFmBody}${eol}---${trailingNewline}${rest}`;
}

export function removeBlipId(content: string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const match = FRONTMATTER_REGEX.exec(content);
  if (!match) return content;
  const fmBody = match[1] ?? "";
  if (!BLIP_KEY_REGEX.test(fmBody)) return content;

  const rest = content.slice(match[0].length);
  const remainingLines = fmBody
    .split(/\r?\n/)
    .filter((line) => !/^blip:\s*/.test(line));

  if (remainingLines.length === 0) {
    return rest;
  }

  const trailingNewline = match[0].endsWith("\n") ? eol : "";
  return `---${eol}${remainingLines.join(eol)}${eol}---${trailingNewline}${rest}`;
}

export function stripFrontmatter(content: string): string {
  const match = FRONTMATTER_REGEX.exec(content);
  if (!match) return content;
  return content.slice(match[0].length);
}

export function extractTitle(content: string, fallbackName: string): string {
  const body = stripFrontmatter(content);
  const lines = body.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch && headingMatch[1]) {
      return headingMatch[1].trim();
    }
    return trimmed.slice(0, 80);
  }
  return fallbackName.replace(/\.md$/i, "");
}

export function parseCheckboxes(content: string): MarkdownTodo[] {
  const lines = content.split(/\r?\n/);
  const todos: MarkdownTodo[] = [];
  let inFrontmatter = false;
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") {
        inFrontmatter = false;
      }
      continue;
    }

    const fenceMatch = FENCE_REGEX.exec(line);
    if (fenceMatch && fenceMatch[1]) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0]!;
      } else if (fenceMatch[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = CHECKBOX_REGEX.exec(line);
    if (match) {
      todos.push({
        lineIndex: i,
        rawLine: line,
        indent: match[1] ?? "",
        checked: (match[2] ?? " ").toLowerCase() === "x",
        text: (match[3] ?? "").trim(),
      });
    }
  }

  return todos;
}

export function toggleCheckboxAtLine(
  content: string,
  lineIndex: number,
): { content: string; checked: boolean } | null {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const target = lines[lineIndex];
  if (target === undefined) return null;

  const match = CHECKBOX_REGEX.exec(target);
  if (!match) return null;

  const currentlyChecked = (match[2] ?? " ").toLowerCase() === "x";
  const nextChecked = !currentlyChecked;
  const replacementMark = nextChecked ? "x" : " ";

  lines[lineIndex] = target.replace(/\[[ xX]\]/, `[${replacementMark}]`);
  return {
    content: lines.join(eol),
    checked: nextChecked,
  };
}

export function isConflictFileName(path: string): boolean {
  const fileName = path.split("/").pop() ?? path;
  return (
    /\.sync-conflict-/i.test(fileName) ||
    /\s+\d+\.md$/i.test(fileName) ||
    /\(conflicted copy/i.test(fileName)
  );
}

export function resolveConflictFiles(
  files: ReadonlyArray<{ path: string; ctime: number }>,
): { primary: string; duplicates: string[] } | null {
  if (files.length === 0) return null;
  const sorted = [...files].sort((a, b) => {
    const aConflict = isConflictFileName(a.path);
    const bConflict = isConflictFileName(b.path);
    if (aConflict !== bConflict) return aConflict ? 1 : -1;
    if (a.ctime !== b.ctime) return a.ctime - b.ctime;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  return {
    primary: sorted[0]!.path,
    duplicates: sorted.slice(1).map((f) => f.path),
  };
}
