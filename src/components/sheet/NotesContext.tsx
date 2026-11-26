import { Button, Checkbox, Select, Stack, TagsInput, Text, TextInput, Textarea } from '@mantine/core';
import type { NoteEntry } from '@/types/character';
import type { NotesAnalysis } from '@/utils/notes-analysis';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import { NotesRelations } from './NotesRelations';

export function NotesContext({ entry, entries, analysis, sourceId, onChange, onOpen, onDelete }: {
  entry: NoteEntry | undefined; entries: NoteEntry[]; analysis: NotesAnalysis; sourceId: string;
  onChange: (patch: Partial<NoteEntry>) => void; onOpen: (id: string) => void; onDelete: () => void;
}) {
  const mentioned = new Set((analysis.mentionsBySource[sourceId] ?? []).map((mention) => mention.targetId));
  const backlinks = analysis.backlinksByTarget[sourceId] ?? [];
  function linkButton(id: string, label?: string) {
    const target = entries.find((item) => item.id === id);
    return <Button key={id} variant="subtle" fullWidth justify="start" onClick={() => onOpen(id)}>{label ?? target?.name ?? `Missing entry: ${id}`}</Button>;
  }
  return <Stack gap="md">
    <div><Text fw={600} c="parchment.2">Mentioned here · automatic</Text>
      <Text size="sm" c="parchment.4">Unambiguous names and aliases. No prose is changed.</Text>
      {[...mentioned].map((id) => linkButton(id))}
      {!mentioned.size && <Text size="sm">No named mentions yet.</Text>}
    </div>
    <div><Text fw={600}>Backlinks · automatic</Text>
      {backlinks.map((backlink) => linkButton(backlink.sourceEntryId))}
      {!backlinks.length && <Text size="sm" c="parchment.4">No other entries mention this name.</Text>}
    </div>
    {entry && <>
      <Select label="Entry type" value={entry.type} data={ALL_NOTE_TYPES.map((type) => ({ value: type, label: NOTE_TYPE_CONFIG[type].label }))}
        onChange={(type) => { if (ALL_NOTE_TYPES.some((value) => value === type)) onChange({ type: ALL_NOTE_TYPES.find((value) => value === type)! }); }} />
      <TagsInput label="Aliases" description="Press Enter after each name" value={entry.aliases ?? []} onChange={(aliases) => onChange({ aliases })} />
      <TagsInput label="Tags" value={entry.tags ?? []} onChange={(tags) => onChange({ tags })} />
      {entry.type === 'quest' && <Checkbox label="Quest completed" checked={entry.checked ?? false} onChange={(event) => onChange({ checked: event.currentTarget.checked })} />}
      <details><summary>Metadata & manual relations</summary><Stack gap="sm" mt="sm">
        <NotesRelations entry={entry} entries={entries} onChange={onChange} onOpen={onOpen} />
        {Object.entries(entry.fields ?? {}).map(([key, value]) => <Textarea key={key} label={key} value={value}
          onChange={(event) => onChange({ fields: { ...entry.fields, [key]: event.currentTarget.value } })} />)}
        <TextInput label="Add metadata field" placeholder="Field name · Enter" onKeyDown={(event) => {
          if (event.key === 'Enter' && event.currentTarget.value.trim()) { onChange({ fields: { ...entry.fields, [event.currentTarget.value.trim()]: '' } }); event.currentTarget.value = ''; }
        }} />
        <Text size="xs">Created {new Date(entry.createdAt).toLocaleString()} · Updated {new Date(entry.updatedAt).toLocaleString()}</Text>
        <Button variant="subtle" color="red" onClick={onDelete}>Delete entry…</Button>
      </Stack></details>
    </>}
  </Stack>;
}
