import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';
import type { NoteEntry, NoteEntryType } from '@/types/character';

type NoteLink = NonNullable<NoteEntry['links']>[number];
export const isHierarchyKind = (kind?: string) => kind?.trim().toLowerCase() === 'contains';

/** Index is the original link index, never the filtered semantic-list index. */
export function editSemanticLink(links: NoteLink[], index: number, kind: string | null): NoteLink[] | null {
  if (!links[index] || isHierarchyKind(links[index].kind) || (kind !== null && isHierarchyKind(kind))) return null;
  return kind === null ? links.filter((_, i) => i !== index) : links.map((link, i) => i === index ? { ...link, kind: kind.trim() } : link);
}

export function addSemanticLink(links: NoteLink[], targetId: string): NoteLink[] {
  return links.some((link) => link.targetId === targetId && link.kind === 'related') ? links : [...links, { targetId, kind: 'related' }];
}

export const recentEntries = (entries: NoteEntry[]) => [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export function noteTypeCounts(entries: NoteEntry[]): Record<NoteEntryType, number> {
  const counts: Record<NoteEntryType, number> = { npc: 0, location: 0, quest: 0, loot: 0, note: 0, session: 0 };
  for (const entry of entries) counts[entry.type]++;
  return counts;
}

export function deleteNote(entries: NoteEntry[], id: string, confirmed: boolean): NoteEntry[] {
  if (!confirmed || !entries.some((entry) => entry.id === id)) return entries;
  return entries.filter((entry) => entry.id !== id).map((entry) => ({ ...entry, links: entry.links?.filter((link) => link.targetId !== id) }));
}

export function reorderOutlineRoot(entries: NoteEntry[], id: string, direction: -1 | 1): NoteEntry[] {
  const nested = new Set(entries.flatMap((entry) => (entry.links ?? []).filter((link) => link.kind === 'contains').map((link) => link.targetId)));
  const roots = entries.filter((entry) => !nested.has(entry.id));
  const at = roots.findIndex((entry) => entry.id === id);
  const target = roots[at + direction];
  if (at < 0 || !target) return entries;
  const next = [...entries];
  const from = entries.findIndex((entry) => entry.id === id);
  const to = entries.indexOf(target);
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function noteSnippet(markdown: string): string {
  function text(node: Nodes): string {
    if (node.type === 'html') return '';
    if ('value' in node) return node.value;
    return 'children' in node ? node.children.map(text).join(node.type === 'root' || node.type === 'list' ? ' ' : '') : '';
  }
  return text(fromMarkdown(markdown)).replace(/\s+/gu, ' ').trim().slice(0, 160);
}

/** A new parent must not be reachable FROM the child. Existing malformed cycles terminate. */
export function wouldCreateNoteCycle(entries: NoteEntry[], parentId: string, childId: string): boolean {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  function reaches(id: string): boolean {
    if (id === parentId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (byId.get(id)?.links ?? []).some((link) => link.kind === 'contains' && reaches(link.targetId));
  }
  return reaches(childId);
}

/** One graph publication per move, including cross-parent drag/drop. */
export function moveOutlineEntry(entries: NoteEntry[], childId: string, oldParent: string | undefined, newParent: string | undefined, beforeId?: string): NoteEntry[] {
  if (newParent && wouldCreateNoteCycle(entries, newParent, childId)) return entries;
  if (!entries.some((entry) => entry.id === childId) || (newParent && !entries.some((entry) => entry.id === newParent))) return entries;
  const next = entries.map((entry) => {
    if (entry.id !== oldParent && entry.id !== newParent) return entry;
    const links = (entry.links ?? []).filter((link) => !(link.kind === 'contains' && link.targetId === childId));
    if (entry.id === newParent) {
      const at = links.findIndex((link) => link.kind === 'contains' && link.targetId === beforeId);
      links.splice(at < 0 ? links.length : at, 0, { targetId: childId, kind: 'contains' });
    }
    return { ...entry, links, updatedAt: new Date().toISOString() };
  });
  if (!newParent && beforeId !== childId) {
    const moved = next.find((entry) => entry.id === childId)!;
    const remaining = next.filter((entry) => entry.id !== childId);
    const at = remaining.findIndex((entry) => entry.id === beforeId);
    remaining.splice(at < 0 ? remaining.length : at, 0, moved);
    return remaining;
  }
  return next;
}
