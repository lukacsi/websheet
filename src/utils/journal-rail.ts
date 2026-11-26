import type { CharacterNotes } from '@/types/character';
import { readWorkspaceView } from './notes-workspace';
import type { DraftStorages } from './character-draft';

const RECENT_LINES = 8;

/**
 * The session a capture outside the Notes tab appends to: the Notes workspace's
 * current session when it still exists, otherwise the newest session. Read-only:
 * the Notes tab owns its workspace view and is never rewritten from here.
 */
export function currentSessionId(notes: CharacterNotes, scope: string | null, storages?: DraftStorages): string | null {
  const sessions = notes.entries.filter((entry) => entry.type === 'session');
  if (scope) {
    const chosen = readWorkspaceView(scope, notes.entries, storages).session;
    if (chosen && sessions.some((entry) => entry.id === chosen)) return chosen;
  }
  return sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.id ?? null;
}

/** Plain-text preview of a Markdown line: drop block markers, show task state as a glyph. */
export function previewLine(line: string): string {
  const text = line.trim()
    .replace(/^#{1,6}\s+/u, '')
    .replace(/^>\s?/u, '')
    .replace(/^(?:[-+*]|\d+[.)])\s+/u, '');
  return text.replace(/^\[ \]\s*/u, '○ ').replace(/^\[[xX]\]\s*/u, '✓ ');
}

export function recentLines(detail: string): string[] {
  return detail.split(/\r?\n/u).map(previewLine).filter(Boolean).slice(-RECENT_LINES);
}
