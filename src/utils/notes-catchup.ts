import type { NoteEntry } from '@/types/character';
import { containsTerm, entityAliases, normalizeEntityTerm } from './notes-analysis';
import { previewLine } from './journal-rail';
import { resolveDraftStorages, type DraftStorages } from './character-draft';

/** A capitalised name in a session that no Codex entry claims yet. Local and free: no AI involved. */
export interface NameCandidate {
  name: string;
  count: number;
  /** First plain-text line that uses it, for context. */
  line: string;
}

const MAX_CANDIDATES = 12;
const WORD = "\\p{Lu}[\\p{L}\\p{M}'’-]*";
const CONNECTOR = "(?:of|the|de|du|van|von|al|la|le)";
const NAME = new RegExp(`${WORD}(?:\\s+(?:${CONNECTOR}\\s+)?${WORD})*`, 'gu');
/** Capitalised words that are almost never campaign names, wherever they appear. */
const COMMON = new Set([
  'i', "i'm", "i've", "i'll", "i'd", 'ok', 'okay', 'yes', 'no', 'the', 'a', 'an',
  'session', 'today', 'tonight', 'yesterday', 'tomorrow', 'next', 'last', 'note', 'notes', 'todo', 'quest', 'loot',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'dm', 'gm', 'npc', 'npcs', 'pc', 'pcs', 'hp', 'ac', 'dc', 'xp', 'gp', 'sp', 'cp', 'pp', 'ep',
  'str', 'dex', 'con', 'int', 'wis', 'cha', 'advantage', 'disadvantage',
  'we', 'he', 'she', 'they', 'it', 'you', 'his', 'her', 'our', 'their', 'my', 'this', 'that', 'these', 'those', 'there', 'here',
  'then', 'after', 'before', 'when', 'while', 'later', 'meanwhile', 'finally', 'also', 'but', 'and', 'so', 'if', 'as', 'at', 'in', 'on',
]);

function isCommon(name: string): boolean {
  const key = normalizeEntityTerm(name);
  return COMMON.has(key) || name.length < 2 || /^\p{Lu}{1,3}$/u.test(name);
}

function sentenceStart(line: string, index: number): boolean {
  const before = line.slice(0, index).trimEnd();
  return before === '' || /[.!?:;—–"“(]$/u.test(before);
}
const lowercase = (word: string | undefined) => word !== undefined && /^\p{Ll}/u.test(word);

/**
 * Names a session uses that the Codex does not know. A single word counts only once it is seen mid-sentence,
 * so sentence-initial words ("Then", "After") do not flood the list. Never mutates input.
 */
export function nameCandidates(text: string, entries: NoteEntry[], exclude: string[] = []): NameCandidate[] {
  const known = [...entries.flatMap((entry) => [entry.name, ...entityAliases(entry)]), ...exclude].map((term) => term.trim()).filter(Boolean);
  const found = new Map<string, NameCandidate & { order: number; midSentence: boolean }>();
  const lines: string[] = [];
  let fenced = false;
  for (const raw of text.split(/\r?\n/u)) {
    if (/^\s*(?:```|~~~)/u.test(raw)) { fenced = !fenced; continue; }
    const line = fenced ? '' : previewLine(raw);
    if (line) lines.push(line);
  }
  // Pass 1: capitalised words seen mid-sentence are name-like; sentence-initial ones ("Met", "Asked") are not.
  const midCaps = new Set<string>();
  for (const line of lines) for (const match of line.matchAll(NAME)) {
    match[0].split(/\s+/u).forEach((word, index) => { if (index > 0 || !sentenceStart(line, match.index)) midCaps.add(normalizeEntityTerm(word)); });
  }
  let order = 0;
  for (const line of lines) {
    for (const match of line.matchAll(NAME)) {
      const words = match[0].replace(/['’-]+$/u, '').split(/\s+/u);
      const atStart = sentenceStart(line, match.index);
      let shifted = false;
      // "Then Mira", "Met Mira", "After the Keeper": drop leading common words, unproven openers and dangling connectors.
      while (words.length && (isCommon(words[0]) || lowercase(words[0]) || (atStart && !shifted && words.length > 1 && !midCaps.has(normalizeEntityTerm(words[0]))))) { words.shift(); shifted = true; }
      while (words.length && (isCommon(words[words.length - 1]) || lowercase(words[words.length - 1]))) words.pop();
      if (!words.length) continue;
      const name = words.join(' ');
      const start = atStart && !shifted;
      const single = !name.includes(' ');
      const key = normalizeEntityTerm(name);
      const previous = found.get(key);
      if (previous) {
        previous.count++;
        previous.midSentence ||= !start;
      } else {
        found.set(key, { name, count: 1, line, order: order++, midSentence: !start || !single });
      }
    }
  }
  const fresh = [...found.values()]
    .filter((candidate) => !known.some((term) => containsTerm(candidate.name, term) || containsTerm(term, candidate.name)));
  // "Ilse" inside "Captain Ilse Varn" is one person: fold the shorter form into the longer one.
  const longest = fresh.filter((candidate) => {
    const owner = fresh.find((other) => other !== candidate && other.name.length > candidate.name.length && containsTerm(other.name, candidate.name));
    if (owner) owner.count += candidate.count;
    return !owner;
  });
  return longest
    .filter((candidate) => candidate.midSentence)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, MAX_CANDIDATES)
    .map(({ name, count, line }) => ({ name, count, line }));
}

const ignoreKey = (scope: string) => `websheet:catchup-ignored:v1:${scope}`;
/** Names the player dismissed from catch-up, per character, in this browser only. */
export function readIgnored(scope: string, storages: DraftStorages = resolveDraftStorages()): string[] {
  try {
    const value: unknown = JSON.parse(storages.local?.getItem(ignoreKey(scope)) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
export function writeIgnored(scope: string, names: string[], storages: DraftStorages = resolveDraftStorages()): void {
  try { storages.local?.setItem(ignoreKey(scope), JSON.stringify(names)); } catch { /* ignoring stays in this view only */ }
}
/** Candidates the player has not ignored: what catch-up shows and the Journal home counts. */
export function visibleCandidates(text: string, entries: NoteEntry[], exclude: string[], ignored: string[]): NameCandidate[] {
  return nameCandidates(text, entries, exclude).filter((candidate) => !ignored.includes(normalizeEntityTerm(candidate.name)));
}
