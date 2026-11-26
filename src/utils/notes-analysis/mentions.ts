import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes, Parents, Root } from 'mdast';
import type { CharacterNotes } from '@/types/character';
import { buildEntityIndex, canonicalTermPattern, normalizeEntityTerm, type EntityIndex } from './entities';

export const GENERAL_SOURCE_ID = '__general__';

export interface MentionSpan {
  targetId: string;
  start: number;
  end: number;
  surface: string;
}

export interface DerivedMention extends MentionSpan {
  sourceId: string;
  sourceKind: 'entry' | 'general';
}

export interface DerivedBacklink {
  targetId: string;
  sourceEntryId: string;
  count: number;
  spans: MentionSpan[];
}

export interface NotesAnalysis {
  entities: EntityIndex;
  mentions: DerivedMention[];
  mentionsBySource: Record<string, DerivedMention[]>;
  spansBySource: Record<string, MentionSpan[]>;
  backlinksByTarget: Record<string, DerivedBacklink[]>;
}

interface SourceRef {
  id: string;
  kind: 'entry' | 'general';
}

interface OffsetRange {
  start: number;
  end: number;
}

const EXCLUDED_NODES = new Set(['link', 'linkReference', 'image', 'imageReference', 'inlineCode']);
const VOID_HTML = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const HTML_TAG = /<\/?([A-Za-z][\w:-]*)(?:\s[^<>]*)?\/?>/g;
const URL = /(?:https?:\/\/|www\.)[^\s<>"'`]+/giu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

function isParent(node: Nodes): node is Parents {
  return 'children' in node && Array.isArray(node.children);
}

function applyHtmlTags(stack: string[], value: string) {
  for (const match of value.matchAll(HTML_TAG)) {
    const raw = match[0];
    const name = match[1].toLowerCase();
    if (raw.startsWith('</')) {
      const open = stack.lastIndexOf(name);
      if (open >= 0) stack.length = open;
    } else if (!raw.endsWith('/>') && !VOID_HTML.has(name)) {
      stack.push(name);
    }
  }
}

function walkChildren(children: Nodes[], openHtml: string[], out: OffsetRange[]) {
  for (const child of children) {
    if (child.type === 'html') {
      applyHtmlTags(openHtml, child.value);
      continue;
    }
    if (child.type === 'text') {
      if (openHtml.length > 0) continue;
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (typeof start === 'number' && typeof end === 'number') out.push({ start, end });
      continue;
    }
    if (EXCLUDED_NODES.has(child.type) || !isParent(child)) continue;
    walkChildren(child.children, openHtml, out);
  }
}

function textSegments(text: string): OffsetRange[] {
  const root: Root = fromMarkdown(text);
  const out: OffsetRange[] = [];
  for (const block of root.children) {
    if (block.type === 'html' || block.type === 'code' || !isParent(block)) continue;
    walkChildren(block.children, [], out);
  }
  return out;
}

function addUrlRange(out: OffsetRange[], match: RegExpMatchArray) {
  const raw = match[0].replace(TRAILING_PUNCTUATION, '');
  const start = match.index;
  if (start === undefined || raw.length === 0) return;
  out.push({ start, end: start + raw.length });
}

function urlRanges(text: string): OffsetRange[] {
  const ranges: OffsetRange[] = [];
  for (const match of text.matchAll(URL)) addUrlRange(ranges, match);
  for (const match of text.matchAll(EMAIL)) addUrlRange(ranges, match);
  ranges.sort((a, b) => a.start - b.start);
  const merged: OffsetRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

function overlaps(start: number, end: number, ranges: readonly OffsetRange[]): boolean {
  return ranges.some((range) => start < range.end && end > range.start);
}

interface CompiledMatcher {
  pattern: RegExp;
  targets: Map<string, string>;
}

function compileMatcher(index: EntityIndex): CompiledMatcher | null {
  if (index.matchers.length === 0) return null;
  const alternatives = index.matchers.map((matcher) => canonicalTermPattern(matcher.term)).join('|');
  const boundary = '[\\p{L}\\p{N}\\p{M}_]';
  return {
    pattern: new RegExp(`(?<!${boundary})(?:${alternatives})(?!${boundary})`, 'giu'),
    targets: new Map(index.matchers.map((matcher) => [matcher.normalized, matcher.entityId])),
  };
}

export function deriveMentions(
  text: string,
  index: EntityIndex,
  source: SourceRef,
): DerivedMention[] {
  if (!text) return [];
  const compiled = compileMatcher(index);
  if (!compiled) return [];
  const urls = urlRanges(text);
  const mentions: DerivedMention[] = [];

  for (const segment of textSegments(text)) {
    const sourceText = text.slice(segment.start, segment.end);
    for (const match of sourceText.matchAll(compiled.pattern)) {
      if (match.index === undefined) continue;
      const start = segment.start + match.index;
      const end = start + match[0].length;
      if (overlaps(start, end, urls)) continue;
      const targetId = compiled.targets.get(normalizeEntityTerm(match[0]));
      if (!targetId) continue;
      if (source.kind === 'entry' && source.id === targetId) continue;
      mentions.push({
        sourceId: source.id,
        sourceKind: source.kind,
        targetId,
        start,
        end,
        surface: text.slice(start, end),
      });
    }
  }

  mentions.sort((a, b) => a.start - b.start || a.end - b.end);
  return mentions;
}

export function analyzeNotes(
  notes: Pick<CharacterNotes, 'entries' | 'general'>,
  options: { includeGeneral?: boolean } = {},
): NotesAnalysis {
  const entities = buildEntityIndex(notes.entries);
  const mentions: DerivedMention[] = [];

  for (const entry of notes.entries) {
    mentions.push(...deriveMentions(entry.detail ?? '', entities, { id: entry.id, kind: 'entry' }));
  }
  if (options.includeGeneral !== false) {
    mentions.push(
      ...deriveMentions(notes.general ?? '', entities, { id: GENERAL_SOURCE_ID, kind: 'general' }),
    );
  }

  const mentionGroups = new Map<string, DerivedMention[]>();
  const spanGroups = new Map<string, MentionSpan[]>();
  for (const mention of mentions) {
    const group = mentionGroups.get(mention.sourceId) ?? [];
    group.push(mention);
    mentionGroups.set(mention.sourceId, group);
    const spans = spanGroups.get(mention.sourceId) ?? [];
    spans.push({
      targetId: mention.targetId,
      start: mention.start,
      end: mention.end,
      surface: mention.surface,
    });
    spanGroups.set(mention.sourceId, spans);
  }

  const backlinks = new Map<string, Map<string, DerivedBacklink>>();
  for (const mention of mentions) {
    if (mention.sourceKind !== 'entry') continue;
    const bySource = backlinks.get(mention.targetId) ?? new Map<string, DerivedBacklink>();
    const existing = bySource.get(mention.sourceId);
    if (existing) {
      existing.count += 1;
      existing.spans.push({
        targetId: mention.targetId,
        start: mention.start,
        end: mention.end,
        surface: mention.surface,
      });
    } else {
      bySource.set(mention.sourceId, {
        targetId: mention.targetId,
        sourceEntryId: mention.sourceId,
        count: 1,
        spans: [{
          targetId: mention.targetId,
          start: mention.start,
          end: mention.end,
          surface: mention.surface,
        }],
      });
    }
    backlinks.set(mention.targetId, bySource);
  }

  const backlinksByTarget = Object.fromEntries(
    Array.from(backlinks, ([targetId, bySource]) => [
      targetId,
      Array.from(bySource.values())
        .sort((a, b) => a.sourceEntryId.localeCompare(b.sourceEntryId)),
    ]),
  );

  return {
    entities,
    mentions,
    mentionsBySource: Object.fromEntries(mentionGroups),
    spansBySource: Object.fromEntries(spanGroups),
    backlinksByTarget,
  };
}
