import type { NoteEntry, NoteEntryType } from '@/types/character';
import type { NotesAnalysis } from './notes-analysis';
import type { WorkspaceView } from './notes-workspace';
import { previewLine } from './journal-rail';

/** Codex = every entry that is not a session log, grouped by kind. */
export const CODEX_KINDS: NoteEntryType[] = ['npc', 'quest', 'location', 'loot', 'note'];

export type NotesSectionName = 'journal' | 'codex' | 'tools';

/** Which top-level section a workspace page belongs to (drives the Journal · Codex nav). */
export function notesSectionOf(page: WorkspaceView['page'], selected: NoteEntry | undefined): NotesSectionName {
  if (page === 'codex' || page === 'entry') return 'codex';
  if (page === 'outline' || page === 'constellation') return 'tools';
  // 'catchup' reviews one session, so it stays under Journal.
  if (page === 'journal' && selected && selected.type !== 'session') return 'codex';
  return 'journal';
}

export interface SessionAppearance {
  session: NoteEntry;
  /** Plain-text lines of the session that mention the entry, in reading order, without duplicates. */
  lines: string[];
  count: number;
}

function lineAt(text: string, start: number, end: number): string {
  const from = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const stop = text.indexOf('\n', end);
  return previewLine(text.slice(from, stop === -1 ? text.length : stop));
}

/** Every session that mentions `targetId`, newest first, with the lines that mention it. */
export function sessionAppearances(targetId: string, entries: NoteEntry[], analysis: NotesAnalysis): SessionAppearance[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const result: SessionAppearance[] = [];
  for (const backlink of analysis.backlinksByTarget[targetId] ?? []) {
    const session = byId.get(backlink.sourceEntryId);
    if (!session || session.type !== 'session') continue;
    const lines = [...new Set(backlink.spans.map((span) => lineAt(session.detail, span.start, span.end)).filter(Boolean))];
    result.push({ session, lines, count: backlink.count });
  }
  return result.sort((a, b) => b.session.createdAt.localeCompare(a.session.createdAt));
}

/** Non-session entries that mention `targetId` (for "Mentioned by" on an entry page). */
export function codexBacklinks(targetId: string, entries: NoteEntry[], analysis: NotesAnalysis): NoteEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return (analysis.backlinksByTarget[targetId] ?? [])
    .map((backlink) => byId.get(backlink.sourceEntryId))
    .filter((entry): entry is NoteEntry => !!entry && entry.type !== 'session' && entry.id !== targetId);
}

export interface CodexCardStats { sessions: number; lastSeen: string | null }

/** Per-entry session counts, used to order and annotate Codex cards. */
export function codexStats(entries: NoteEntry[], analysis: NotesAnalysis): Map<string, CodexCardStats> {
  const sessions = new Map(entries.filter((entry) => entry.type === 'session').map((entry) => [entry.id, entry]));
  const stats = new Map<string, CodexCardStats>();
  for (const entry of entries) {
    if (entry.type === 'session') continue;
    let count = 0;
    let lastSeen: string | null = null;
    for (const backlink of analysis.backlinksByTarget[entry.id] ?? []) {
      const session = sessions.get(backlink.sourceEntryId);
      if (!session) continue;
      count++;
      if (!lastSeen || session.createdAt > lastSeen) lastSeen = session.createdAt;
    }
    stats.set(entry.id, { sessions: count, lastSeen });
  }
  return stats;
}

/** Most recently seen at the table first, then most recently edited. Never mutates the input. */
export function sortCodex(entries: NoteEntry[], stats: Map<string, CodexCardStats>): NoteEntry[] {
  return [...entries].sort((a, b) => {
    const seen = (stats.get(b.id)?.lastSeen ?? '').localeCompare(stats.get(a.id)?.lastSeen ?? '');
    return seen || b.updatedAt.localeCompare(a.updatedAt);
  });
}
