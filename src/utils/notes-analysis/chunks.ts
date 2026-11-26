import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes, Root } from 'mdast';
import type { CharacterNotes } from '@/types/character';
import { canonicalJson, sha256Hex } from './hash';

export interface ChunkScope {
  characterId: string;
  entryId: string | null;
  kind: 'entry' | 'general';
}

export interface NoteChunk extends ChunkScope {
  id: string;
  text: string;
  fingerprint: string;
  headingPath: string[];
  contextBefore: string;
  contextAfter: string;
  start: number;
  end: number;
}

export interface ChunkOptions {
  contextChars?: number;
}

export interface ChunkNotesOptions extends ChunkOptions {
  characterId: string;
}

interface Heading {
  depth: number;
  text: string;
}

interface Candidate {
  text: string;
  headingPath: string[];
  start: number;
  end: number;
}

const DEFAULT_CONTEXT_CHARS = 500;
const AI_GROUPING_VERSION = 'ai-groups-v2';
/**
 * One extraction call per ~5,000 chars: a typical session log is one or two calls, and at up to
 * 16 cards per call a log of any length keeps ~3 cards per 1,000 chars (observed density ~2.5).
 */
const AI_GROUP_MAX_CHARS = 5000;

/** Text between two AI-grouped blocks may only be whitespace, headings or thematic breaks. */
function structuralGap(gap: string): boolean {
  return gap.split(/\r?\n/u).every((line) => !line.trim() || /^ {0,3}#{1,6}(?:\s|$)/u.test(line) || /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line));
}

function commonPrefix(left: string[], right: string[]): string[] {
  const prefix: string[] = [];
  for (let index = 0; index < Math.min(left.length, right.length) && left[index] === right[index]; index++) prefix.push(left[index]);
  return prefix;
}

function nodeText(node: Nodes): string {
  switch (node.type) {
    case 'text':
    case 'inlineCode':
    case 'code':
    case 'html':
      return node.value;
    default:
      if ('children' in node && Array.isArray(node.children)) {
        return node.children.map((child) => nodeText(child)).join('');
      }
      return '';
  }
}

/** Keep only ancestors: pop every heading at the same or a deeper level (levels need not start at #). */
function updateHeadings(headings: Heading[], text: string, depth: number) {
  while (headings.length && headings[headings.length - 1].depth >= depth) headings.pop();
  headings.push({ depth, text });
}

function collectCandidates(source: string): Candidate[] {
  const root: Root = fromMarkdown(source);
  const headings: Heading[] = [];
  const candidates: Candidate[] = [];

  for (const node of root.children) {
    if (node.type === 'heading') {
      updateHeadings(headings, nodeText(node).trim(), node.depth);
      continue;
    }
    if (node.type === 'thematicBreak' || node.type === 'definition') continue;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    const text = source.slice(start, end);
    if (!text.trim()) continue;
    candidates.push({
      text,
      headingPath: headings.map((heading) => heading.text),
      start,
      end,
    });
  }
  return candidates;
}

function contextBefore(candidates: Candidate[], index: number, limit: number): string {
  const previous = candidates[index - 1]?.text ?? '';
  return previous.length > limit ? previous.slice(-limit) : previous;
}

function contextAfter(candidates: Candidate[], index: number, limit: number): string {
  return (candidates[index + 1]?.text ?? '').slice(0, limit);
}

export async function chunkDocument(
  source: string,
  scope: ChunkScope,
  options: ChunkOptions = {},
): Promise<NoteChunk[]> {
  if (!source.trim()) return [];
  const contextChars = Math.max(0, Math.floor(options.contextChars ?? DEFAULT_CONTEXT_CHARS));
  const candidates = collectCandidates(source);
  const occurrences = new Map<string, number>();
  const chunks: NoteChunk[] = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const fingerprint = await sha256Hex(canonicalJson({
      characterId: scope.characterId,
      entryId: scope.entryId,
      kind: scope.kind,
      text: candidate.text,
    }));
    const occurrence = occurrences.get(fingerprint) ?? 0;
    occurrences.set(fingerprint, occurrence + 1);
    const id = `nc_${await sha256Hex(`${fingerprint}:${occurrence}`)}`;
    chunks.push({
      ...scope,
      id,
      text: candidate.text,
      fingerprint,
      headingPath: candidate.headingPath,
      contextBefore: contextBefore(candidates, index, contextChars),
      contextAfter: contextAfter(candidates, index, contextChars),
      start: candidate.start,
      end: candidate.end,
    });
  }
  return chunks;
}

/**
 * AI extraction view over the same local blocks: greedily group adjacent blocks
 * separated only by whitespace, headings or thematic breaks, within the fixed
 * 5,000 UTF-16-unit group bound, so a typical session log is one or two extraction calls.
 * The group's heading path is the path shared by its first and last block.
 *
 * ponytail: greedy repacking is O(n) but can churn cache keys when a neighbour
 * changes; add content-defined chunking only if measured churn justifies it.
 */
export async function chunkAiDocument(
  source: string,
  scope: ChunkScope,
  options: ChunkOptions = {},
): Promise<NoteChunk[]> {
  if (!source.trim()) return [];
  const contextChars = Math.max(0, Math.floor(options.contextChars ?? DEFAULT_CONTEXT_CHARS));
  const candidates = collectCandidates(source);
  const groups: Array<{ start: number; end: number; firstIndex: number; lastIndex: number }> = [];

  let index = 0;
  while (index < candidates.length) {
    let last = index;
    while (last + 1 < candidates.length) {
      const next = candidates[last + 1];
      const first = candidates[index];
      if (!structuralGap(source.slice(candidates[last].end, next.start))) break;
      if (next.end - first.start > AI_GROUP_MAX_CHARS) break;
      last += 1;
    }
    groups.push({
      start: candidates[index].start,
      end: candidates[last].end,
      firstIndex: index,
      lastIndex: last,
    });
    index = last + 1;
  }

  const occurrences = new Map<string, number>();
  const chunks: NoteChunk[] = [];
  for (const group of groups) {
    const text = source.slice(group.start, group.end);
    const fingerprint = await sha256Hex(canonicalJson({
      characterId: scope.characterId,
      entryId: scope.entryId,
      kind: scope.kind,
      text,
    }));
    const occurrence = occurrences.get(fingerprint) ?? 0;
    occurrences.set(fingerprint, occurrence + 1);
    const id = `nc_${await sha256Hex(`${AI_GROUPING_VERSION}:${fingerprint}:${occurrence}`)}`;
    chunks.push({
      ...scope,
      id,
      text,
      fingerprint,
      headingPath: commonPrefix(candidates[group.firstIndex].headingPath, candidates[group.lastIndex].headingPath),
      contextBefore: contextBefore(candidates, group.firstIndex, contextChars),
      contextAfter: contextAfter(candidates, group.lastIndex, contextChars),
      start: group.start,
      end: group.end,
    });
  }
  return chunks;
}

export async function chunkNotes(
  notes: Pick<CharacterNotes, 'entries' | 'general'>,
  options: ChunkNotesOptions,
): Promise<NoteChunk[]> {
  const chunks: NoteChunk[] = [];
  for (const entry of notes.entries) {
    chunks.push(...await chunkDocument(entry.detail ?? '', {
      characterId: options.characterId,
      entryId: entry.id,
      kind: 'entry',
    }, options));
  }
  chunks.push(...await chunkDocument(notes.general ?? '', {
    characterId: options.characterId,
    entryId: null,
    kind: 'general',
  }, options));
  return chunks;
}
