import { fnv1aHash } from "./dates";
import type { BlipState, IsoDate, MoveItem } from "./types";

export const PLAYBOOK_MOVES: readonly MoveItem[] = [
  {
    id: "pb-why-caught-eye",
    text: "Write one sentence on why this caught your eye",
    source: "playbook",
    minutes: 1,
  },
  {
    id: "pb-one-question",
    text: "Name the single sharpest question still unanswered here",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-concrete-next-step",
    text: "Turn one piece of this into a `- [ ]` checkbox you could actually do",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-ramble-2-lines",
    text: "Ramble for two lines without editing — what's still fuzzy?",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-strongest-counterpoint",
    text: "What's the strongest counterpoint or catch to this idea?",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-real-example",
    text: "Jot down one concrete example from your own life or work",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-one-thing-to-lookup",
    text: "Name one fact, paper, or link you'd need to look up next",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-explain-to-friend",
    text: "Summarize the core of this in one text message to a friend",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-prune-and-tighten",
    text: "Delete one stale line and tighten the opening sentence",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-connect-another-note",
    text: "Link this to one other idea or note it reminds you of",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-small-experiment",
    text: "Design a tiny 10-minute experiment to test this",
    source: "playbook",
    minutes: 3,
  },
  {
    id: "pb-whats-changed",
    text: "Add one line on how your view has shifted since you saved this",
    source: "playbook",
    minutes: 1,
  },
  {
    id: "pb-who-knows-this",
    text: "Who is one person you could ask or talk to about this?",
    source: "playbook",
    minutes: 1,
  },
  {
    id: "pb-what-would-done-look-like",
    text: "Write what it would look like if this bore fruit a month from now",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-split-the-knot",
    text: "List 2–3 smaller sub-questions hiding inside this note",
    source: "playbook",
    minutes: 3,
  },
  {
    id: "pb-quote-or-detail",
    text: "Capture one specific detail, quote, or number before it fades",
    source: "playbook",
    minutes: 2,
  },
  {
    id: "pb-still-alive",
    text: "Ask honestly: does this still pull at you, or is it ready for the attic?",
    source: "playbook",
    minutes: 1,
  },
  {
    id: "pb-opposite-angle",
    text: "Flip the premise — what if the opposite were true?",
    source: "playbook",
    minutes: 2,
  },
];

function isMoveAvailable(state: BlipState, move: MoveItem, today: IsoDate): boolean {
  if (state.rejectedMoves.some((r) => r.moveId === move.id)) {
    return false;
  }
  if (state.putDownMovesByDate[move.id] === today) {
    return false;
  }
  return true;
}

/**
 * Returns up to `maxCount` moves for a blip, preferring fresh LLM-offered moves
 * and deterministically falling back to the built-in playbook.
 */
export function getActiveMovesForBlip(
  state: BlipState,
  today: IsoDate,
  maxCount: number = 3,
): MoveItem[] {
  const result: MoveItem[] = [];
  const seenIds = new Set<string>();

  for (const move of state.offeredMoves) {
    if (result.length >= maxCount) break;
    if (seenIds.has(move.id)) continue;
    if (isMoveAvailable(state, move, today)) {
      result.push(move);
      seenIds.add(move.id);
    }
  }

  if (result.length >= maxCount) {
    return result;
  }

  // Deterministic daily rotation through the playbook per blip.
  const availablePlaybook = PLAYBOOK_MOVES.filter(
    (m) => !seenIds.has(m.id) && isMoveAvailable(state, m, today),
  );
  if (availablePlaybook.length === 0) return result;

  const seedHex = fnv1aHash(`${state.id}:${today}`);
  const startOffset = Number(BigInt(`0x${seedHex}`) % BigInt(availablePlaybook.length));

  for (let i = 0; i < availablePlaybook.length && result.length < maxCount; i++) {
    const idx = (startOffset + i) % availablePlaybook.length;
    const candidate = availablePlaybook[idx]!;
    result.push(candidate);
    seenIds.add(candidate.id);
  }

  return result;
}

export function buildMoveSearchUrl(query: string): string {
  const trimmed = query.trim();
  if (/^wiki:/i.test(trimmed)) {
    const term = trimmed.replace(/^wiki:/i, "").trim();
    return `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(term)}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}
