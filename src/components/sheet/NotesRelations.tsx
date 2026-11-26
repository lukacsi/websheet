import { useState } from 'react';
import { Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import type { NoteEntry } from '@/types/character';
import { addSemanticLink, editSemanticLink, isHierarchyKind } from '@/utils/notes-parity';

function RelationKind({ kind, label, onCommit }: { kind: string; label: string; onCommit: (kind: string) => boolean }) {
  const [draft, setDraft] = useState(kind);
  const [error, setError] = useState('');
  function commit() {
    if (onCommit(draft)) setError('');
    else setError('“contains” is reserved. Use Outline to change nesting.');
  }
  return <TextInput aria-label={label} value={draft} error={error || undefined} onChange={(event) => { setDraft(event.currentTarget.value); setError(''); }}
    styles={error ? { error: { color: 'var(--mantine-color-bloodRed-2)' }, input: { color: 'var(--mantine-color-bloodRed-2)' } } : undefined}
    onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />;
}

export function NotesRelations({ entry, entries, onChange, onOpen }: {
  entry: NoteEntry; entries: NoteEntry[]; onChange: (patch: Partial<NoteEntry>) => void; onOpen: (id: string) => void;
}) {
  const links = entry.links ?? [];
  const parents = entries.filter((other) => other.links?.some((link) => link.targetId === entry.id && isHierarchyKind(link.kind)));
  const incoming = entries.filter((other) => other.id !== entry.id && other.links?.some((link) => link.targetId === entry.id && !isHierarchyKind(link.kind)));
  function target(id: string, label?: string) {
    const found = entries.find((other) => other.id === id);
    return <Button key={id} variant="subtle" fullWidth justify="start" disabled={!found} onClick={() => onOpen(id)}>{label ?? found?.name ?? `Missing entry: ${id}`}</Button>;
  }
  return <Stack gap="sm">
    <Text size="sm">Nesting is read-only here. Use Outline’s Move / Nest / Unlink actions.</Text>
    <div><Text fw={600}>Nested under</Text>{parents.length ? parents.map((parent) => target(parent.id)) : <Text size="sm">Root entry</Text>}</div>
    <div><Text fw={600}>Contains</Text>{links.filter((link) => isHierarchyKind(link.kind)).map((link) => target(link.targetId))}</div>
    <Text fw={600}>Manual semantic relations</Text>
    {links.map((link, index) => isHierarchyKind(link.kind) ? null : <div key={`${index}:${link.targetId}`}>
      {target(link.targetId)}
      <Group grow align="start"><RelationKind key={`${entry.id}:${index}:${link.kind}`} kind={link.kind ?? ''} label={`Relation to ${entries.find((other) => other.id === link.targetId)?.name ?? link.targetId}`} onCommit={(kind) => {
        const next = editSemanticLink(links, index, kind);
        if (!next) return false;
        if (kind.trim() !== (link.kind ?? '')) onChange({ links: next });
        return true;
      }} /><Button variant="subtle" color="red" onClick={() => { const next = editSemanticLink(links, index, null); if (next) onChange({ links: next }); }}>Remove link</Button></Group>
    </div>)}
    <Select label="Add manual relation" placeholder="Choose an entry" searchable value={null}
      data={entries.filter((other) => other.id !== entry.id).map((other) => ({ value: other.id, label: other.name || 'Untitled' }))}
      onChange={(id) => { if (id) onChange({ links: addSemanticLink(links, id) }); }} />
    <Text size="sm">Incoming manual relations</Text>
    {incoming.map((other) => target(other.id, `${other.name} · ${other.links?.filter((link) => link.targetId === entry.id && !isHierarchyKind(link.kind)).map((link) => link.kind || 'related').join(', ')}`))}
  </Stack>;
}
