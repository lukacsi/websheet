import { ActionIcon, Badge, Button, Checkbox, Group, MultiSelect, Stack, Text, TextInput } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import type { NoteEntry } from '@/types/character';
import type { WorkspaceView } from '@/utils/notes-workspace';
import { noteSnippet, noteTypeCounts, recentEntries } from '@/utils/notes-parity';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import styles from './NotesWorkspace.module.css';

export function NotesNavigation({ entries, matches, view, onView, onOpen, onPatch, onDelete }: {
  entries: NoteEntry[]; matches: Set<string>; view: WorkspaceView;
  onView: (patch: Partial<WorkspaceView>) => void; onOpen: (id: string | null) => void;
  onPatch: (id: string, patch: Partial<NoteEntry>) => void; onDelete: (entry: NoteEntry) => void;
}) {
  const counts = noteTypeCounts(entries);
  return <nav className={styles.navigation} aria-label="Journal navigation">
    <h2>All notes</h2><Stack gap="sm">
      <TextInput label="Search notes" placeholder="Names, aliases, contents…" value={view.search} onChange={(event) => onView({ search: event.currentTarget.value })} />
      <MultiSelect label="Filter by types" placeholder="All entries" clearable value={view.filters} onChange={(filters) => onView({ filters })}
        data={ALL_NOTE_TYPES.map((type) => ({ value: type, label: `${NOTE_TYPE_CONFIG[type].plural} (${counts[type]})` }))} />
      <Button variant={!view.selected ? 'light' : 'subtle'} justify="start" onClick={() => onOpen(null)}>General scratchpad</Button>
      <Text size="sm" c="parchment.4">{matches.size} entries · most recently updated</Text>
      <div className={styles.entryList}>{recentEntries(entries).filter((item) => matches.has(item.id)).map((item) => {
        const config = NOTE_TYPE_CONFIG[item.type];
        const Icon = config.icon;
        return <div key={item.id} className={styles.entryRow}>
          <button type="button" className={styles.entry} title={item.name || 'Untitled'} aria-current={view.selected === item.id ? 'page' : undefined} onClick={() => onOpen(item.id)}>
            <span className={styles.entryType}><Icon size={14} aria-hidden /> {config.label}{item.checked ? ' · completed' : ''}</span>
            <strong>{item.name || 'Untitled'}</strong><span>{noteSnippet(item.detail) || 'A blank page'}</span>
          </button>
          <Group className={styles.entryMeta}><Text size="xs" c="parchment.4">{new Date(item.updatedAt).toLocaleDateString()} · {item.links?.length ?? 0} links</Text>
            {(item.tags ?? []).filter((tag) => tag !== item.type).slice(0, 1).map((tag) => <Badge key={tag} size="xs" variant="light">{tag}</Badge>)}
            {item.type === 'quest' && <Checkbox size="xs" aria-label={`Complete ${item.name}`} checked={item.checked ?? false} onChange={(event) => onPatch(item.id, { checked: event.currentTarget.checked })} />}
            <ActionIcon variant="subtle" color="bloodRed" size="lg" title={`Delete ${item.name}`} aria-label={`Delete ${item.name}`} onClick={() => onDelete(item)}><IconTrash size={14} /></ActionIcon>
          </Group>
        </div>;
      })}</div>
      {!matches.size && <Text size="sm">No matches. <Button variant="subtle" onClick={() => onView({ search: '', filters: [] })}>Reset filters</Button></Text>}
    </Stack>
  </nav>;
}
