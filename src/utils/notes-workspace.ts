import { z } from 'zod';
import type { CharacterNotes, NoteEntry, NoteEntryType } from '@/types/character';
import type { PreviewAiAcceptedDelta } from '@/types/preview-ai';
import { entityAliases } from './notes-analysis/entities';
import { resolveDraftStorages, type DraftStorages, type StorageLike } from './character-draft';

const positionSchema = z.object({ start: z.number().nonnegative(), end: z.number().nonnegative(), scroll: z.number().nonnegative() });
export const workspaceViewSchema = z.object({
  selected: z.string().nullable().default(null),
  session: z.string().nullable().default(null),
  back: z.string().nullable().default(null),
  search: z.string().default(''),
  filter: z.string().default('all'),
  outline: z.boolean().default(false),
  page: z.enum(['overview', 'journal', 'library', 'codex', 'entry', 'catchup', 'outline', 'constellation']).optional(),
  filters: z.array(z.string()).optional(),
  outlinePath: z.string().nullable().default(null),
  outlineScroll: z.number().nonnegative().default(0),
  fromOutline: z.boolean().default(false),
  collapsed: z.array(z.string()).default([]),
  mode: z.enum(['write', 'split', 'preview']).default('write'),
  context: z.boolean().default(false),
  capture: z.string().default(''),
  standalone: z.boolean().default(false),
  positions: z.record(z.string(), positionSchema).default({}),
}).transform((view) => {
  // 'library' (All notes) became the Codex; stored views keep working.
  const page = view.page === 'library' ? 'codex' : view.page ?? (view.outline ? 'outline' : 'journal');
  return { ...view, page, filters: view.filters ?? (view.filter === 'all' ? [] : [view.filter]) };
});
export type WorkspaceView = z.infer<typeof workspaceViewSchema>;
export const defaultWorkspaceView = () => workspaceViewSchema.parse({});

const resumeSchema = z.object({ version: z.literal(1), scope: z.string(), view: workspaceViewSchema });
export function encodeWorkspaceResume(scope: string, view: WorkspaceView): string {
  const resume = resumeSchema.parse({ version: 1, scope, view });
  return JSON.stringify({ ...resume, view: { ...resume.view, capture: undefined, back: undefined } });
}

export function resolveWorkspaceView(tab: string | null, durable: string | null, scope: string, entries: NoteEntry[]): WorkspaceView {
  if (tab !== null) {
    try { return workspaceViewSchema.parse(JSON.parse(tab)); } catch { /* try the independently stored resume preference */ }
  }
  if (durable !== null && scope.startsWith('character:')) {
    try {
      const resume = resumeSchema.parse(JSON.parse(durable));
      if (resume.scope === scope) return workspaceViewSchema.parse(resume.view);
    } catch { /* invalid resume data must not hide usable notes */ }
  }
  const session = entries.filter((entry) => entry.type === 'session').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return { ...defaultWorkspaceView(), page: 'overview', selected: session?.id ?? null };
}

export function readWorkspaceView(scope: string, entries: NoteEntry[], storages: DraftStorages = resolveDraftStorages()): WorkspaceView {
  let tab: string | null = null;
  let durable: string | null = null;
  try { tab = storages.session?.getItem(`websheet:workspace:v1:${scope}`) ?? null; } catch { /* storage may be independently blocked */ }
  try { durable = storages.local?.getItem(`websheet:resume:v1:${scope}`) ?? null; } catch { /* tab state still takes precedence */ }
  return resolveWorkspaceView(tab, durable, scope, entries);
}

export function persistWorkspaceView(scope: string, view: WorkspaceView, storages: DraftStorages = resolveDraftStorages(), previousScope?: string): string {
  let warning = '';
  try {
    if (!storages.session) throw new Error('Tab storage unavailable');
    storages.session.setItem(`websheet:workspace:v1:${scope}`, JSON.stringify(view));
    if (previousScope && previousScope !== scope) storages.session.removeItem(`websheet:workspace:v1:${previousScope}`);
  } catch { warning = 'Tab view storage unavailable. Keep this tab open to preserve unfinished capture.'; }
  if (scope.startsWith('character:')) {
    try {
      if (!storages.local) throw new Error('Resume storage unavailable');
      storages.local.setItem(`websheet:resume:v1:${scope}`, encodeWorkspaceResume(scope, view));
    } catch { warning ||= 'Durable resume unavailable; view state remains in this tab only.'; }
  }
  return warning;
}

export function hasWorkspaceCapture(storage: StorageLike | null = resolveDraftStorages().session): boolean {
  try {
    for (let index = 0; storage && index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith('websheet:workspace:v1:')) continue;
      try { if (workspaceViewSchema.parse(JSON.parse(storage.getItem(key) ?? '{}')).capture.trim()) return true; }
      catch { continue; }
    }
  } catch { return false; }
  return false;
}

export function matchingEntryIds(entries: NoteEntry[], search: string, type: string | string[]): Set<string> {
  const q = search.trim().toLocaleLowerCase();
  const types = typeof type === 'string' ? (type === 'all' ? [] : [type]) : type;
  return new Set(entries.filter((entry) => (!types.length || types.includes(entry.type)) &&
    [entry.name, entry.detail, ...entityAliases(entry), ...(entry.tags ?? [])]
      .some((text) => text.toLocaleLowerCase().includes(q))).map((entry) => entry.id));
}

/** Reveal ancestors without filtering the underlying editable graph. */
export function outlineVisibleIds(entries: NoteEntry[], matches: Set<string>): Set<string> {
  const visible = new Set(matches);
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of entries) {
      if (!visible.has(entry.id) && entry.links?.some((link) => link.kind === 'contains' && visible.has(link.targetId))) {
        visible.add(entry.id);
        changed = true;
      }
    }
  }
  return visible;
}

export function newNote(type: NoteEntryType, name: string, detail = ''): NoteEntry {
  const timestamp = new Date().toISOString();
  return { id: crypto.randomUUID(), type, name, detail, createdAt: timestamp, updatedAt: timestamp };
}

export function newSessionLog(detail = ''): NoteEntry {
  return newNote('session', `Session · ${new Date().toLocaleDateString()}`, detail);
}

export function captureNote(notes: CharacterNotes, text: string, sessionId: string | null, standalone: boolean): { notes: CharacterNotes; selected: string } | null {
  if (!text.trim()) return null;
  const session = !standalone && notes.entries.find((entry) => entry.id === sessionId && entry.type === 'session');
  if (!standalone) {
    const marked = /^(?: {4}|\t|\s*(?:[-+*]\s|\d+[.)]\s|#{1,6}(?:\s|$)|>|`|~{3}))/u.test(text);
    const capture = /[\r\n]/u.test(text) || marked ? text : `- ${text}`;
    if (!session) {
      const entry = newSessionLog(capture);
      return { notes: { ...notes, entries: [...notes.entries, entry] }, selected: entry.id };
    }
    return { notes: { ...notes, entries: notes.entries.map((entry) => entry.id === session.id
      ? { ...entry, detail: `${entry.detail}${entry.detail ? '\n\n' : ''}${capture}`, updatedAt: new Date().toISOString() } : entry) }, selected: session.id };
  }
  const entry = newNote('note', text.split('\n')[0].slice(0, 80), text);
  return { notes: { ...notes, entries: [...notes.entries, entry] }, selected: entry.id };
}

/** Delta IDs come only from server acceptance. Never replace existing entries or links. */
/**
 * Merge a reviewed delta: chosen additions, links between available entries,
 * and every fact in `delta.updates` appended to its existing entry's detail
 * (callers pass only the chosen, edited updates). Existing prose is never
 * replaced, and merging the same delta again changes nothing.
 */
export function mergeReviewedDelta(notes: CharacterNotes, delta: PreviewAiAcceptedDelta, chosen: Set<string>, edits: Map<string, Partial<NoteEntry>>, now = new Date().toISOString()): CharacterNotes {
  const ids = new Set(notes.entries.map((entry) => entry.id));
  const additions = delta.newEntries.filter((entry) => chosen.has(entry.id) && !ids.has(entry.id))
    .map((entry) => ({ ...entry, ...edits.get(entry.id), id: entry.id }));
  const entries = [...notes.entries, ...additions];
  const available = new Set(entries.map((entry) => entry.id));
  const squash = (text: string) => text.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
  return { ...notes, entries: entries.map((entry) => {
    const links = [...(entry.links ?? [])];
    for (const link of delta.links) {
      if (link.sourceId !== entry.id || !available.has(link.targetId) || link.sourceId === link.targetId) continue;
      if (!links.some((old) => old.targetId === link.targetId && old.kind === link.kind)) links.push({ targetId: link.targetId, kind: link.kind });
    }
    let detail = entry.detail ?? '';
    if (!additions.includes(entry)) {
      for (const update of delta.updates ?? []) {
        const fact = update.fact.trim();
        if (update.entryId !== entry.id || !fact || squash(detail).includes(squash(fact))) continue;
        detail = detail.trim() ? `${detail.trimEnd()}\n\n${fact}` : fact;
      }
    }
    const linked = links.length !== (entry.links?.length ?? 0);
    const extended = detail !== (entry.detail ?? '');
    if (!linked && !extended) return entry;
    return { ...entry, ...(linked ? { links } : {}), ...(extended ? { detail, updatedAt: now } : {}) };
  }) };
}
