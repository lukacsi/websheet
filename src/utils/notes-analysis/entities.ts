import type { NoteEntry } from '@/types/character';

export interface AnalysisEntity {
  id: string;
  name: string;
  aliases: string[];
  type: NoteEntry['type'];
}

export interface EntityTerm {
  term: string;
  normalized: string;
  entityId: string;
}

export interface EntityIndex {
  entities: AnalysisEntity[];
  terms: ReadonlyMap<string, readonly string[]>;
  ambiguousTerms: ReadonlySet<string>;
  matchers: EntityTerm[];
}

export interface EntityNameSource {
  id: string;
  name?: string;
  aliases?: unknown;
  fields?: unknown;
  type?: NoteEntry['type'];
}

const SPACE = /\s+/g;

export function normalizeEntityTerm(term: string): string {
  return term.normalize('NFC').replace(SPACE, ' ').trim().toLowerCase();
}

export function parseAliasCsv(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const part of raw.split(',')) {
    const alias = part.trim();
    const key = normalizeEntityTerm(alias);
    if (!alias || seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  return aliases;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function entityAliases(entry: EntityNameSource): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    const key = normalizeEntityTerm(trimmed);
    if (!trimmed || seen.has(key)) return;
    seen.add(key);
    aliases.push(trimmed);
  };
  if (Array.isArray(entry.aliases)) {
    for (const alias of entry.aliases) add(alias);
  }
  const fields = isRecord(entry.fields) ? entry.fields : undefined;
  for (const alias of parseAliasCsv(fields?.aliases)) add(alias);
  return aliases;
}

export function canonicalTermPattern(term: string): string {
  let pattern = '';
  for (const char of term.normalize('NFC')) {
    const variants = new Set([char, char.normalize('NFD')]);
    if (variants.size === 1) {
      pattern += escapeRegExp(char);
    } else {
      pattern += `(?:${Array.from(variants, escapeRegExp).join('|')})`;
    }
  }
  return pattern;
}

const MAX_REGEX_TERM_CHARS = 4_096;
const TERM_CHAR = /[\p{L}\p{N}\p{M}_]/u;

function isTermChar(value: string | undefined): boolean {
  return value !== undefined && value.length > 0 && TERM_CHAR.test(value);
}

/**
 * Case-insensitive, boundary-aware term match. Pathologically long terms use
 * a literal scan instead of regex compilation: V8 rejects large patterns, and
 * its failure message can echo the term into logs.
 */
export function containsTerm(text: string, term: string): boolean {
  const value = term.trim();
  if (!value) return false;
  if (value.length > MAX_REGEX_TERM_CHARS) {
    const haystack = text.toLowerCase();
    const needle = value.toLowerCase();
    let index = haystack.indexOf(needle);
    while (index !== -1) {
      const before = index === 0 ? undefined : haystack[index - 1];
      const after = haystack[index + needle.length];
      if (!isTermChar(before) && !isTermChar(after)) return true;
      index = haystack.indexOf(needle, index + 1);
    }
    return false;
  }
  const boundary = '[\\p{L}\\p{N}\\p{M}_]';
  return new RegExp(`(?<!${boundary})${canonicalTermPattern(value)}(?!${boundary})`, 'iu').test(text);
}

export function buildEntityIndex(entries: readonly NoteEntry[]): EntityIndex {
  const entities: AnalysisEntity[] = [];
  const terms = new Map<string, Set<string>>();
  const ambiguousTerms = new Set<string>();

  for (const entry of entries) {
    const aliases = entityAliases(entry);
    entities.push({
      id: entry.id,
      name: entry.name,
      aliases,
      type: entry.type,
    });
    for (const surface of [entry.name, ...aliases]) {
      const term = surface.trim();
      if (!term) continue;
      const normalized = normalizeEntityTerm(term);
      if (!normalized) continue;
      const owners = terms.get(normalized) ?? new Set<string>();
      owners.add(entry.id);
      terms.set(normalized, owners);
    }
  }

  for (const [normalized, owners] of terms) {
    if (owners.size > 1) ambiguousTerms.add(normalized);
  }

  const matchers: EntityTerm[] = [];
  const surfaces = new Set<string>();
  for (const entity of entities) {
    for (const surface of [entity.name, ...entity.aliases]) {
      const term = surface.trim();
      const normalized = normalizeEntityTerm(term);
      if (!term || !normalized || ambiguousTerms.has(normalized) || surfaces.has(normalized)) continue;
      surfaces.add(normalized);
      matchers.push({ term, normalized, entityId: entity.id });
    }
  }
  matchers.sort((a, b) => b.term.length - a.term.length || a.normalized.localeCompare(b.normalized));

  return {
    entities,
    terms: new Map(Array.from(terms, ([key, value]) => [key, Array.from(value)])),
    ambiguousTerms,
    matchers,
  };
}
