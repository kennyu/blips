import type { IsoDate } from "./types";

const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function formatLocalDate(date: Date = new Date()): IsoDate {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return false;
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return (
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
  );
}

export function addDays(isoDate: IsoDate, days: number): IsoDate {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function compareIsoDates(a: IsoDate, b: IsoDate): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function isDueOnOrBefore(due: IsoDate, today: IsoDate): boolean {
  return compareIsoDates(due, today) <= 0;
}

/**
 * Generates a lexicographically sortable ULID-like ID without Node APIs
 * so it runs identically on Obsidian desktop, iOS mobile, and Bun.
 */
export function generateId(nowMs: number = Date.now()): string {
  let time = Math.max(0, Math.floor(nowMs));
  let timeChars = "";
  for (let i = 0; i < 10; i++) {
    timeChars = CROCKFORD_BASE32[time % 32] + timeChars;
    time = Math.floor(time / 32);
  }

  let randChars = "";
  const randomBytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(randomBytes);
    for (let i = 0; i < 16; i++) {
      randChars += CROCKFORD_BASE32[randomBytes[i]! % 32];
    }
  } else {
    for (let i = 0; i < 16; i++) {
      randChars += CROCKFORD_BASE32[Math.floor(Math.random() * 32)];
    }
  }

  return `${timeChars}${randChars}`;
}

/**
 * Deterministic pure-JS FNV-1a 64-bit hex hash (zero Node crypto dependency).
 */
export function fnv1aHash(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}
