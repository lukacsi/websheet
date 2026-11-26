import { useState } from 'react';
import { Button, Checkbox, Group, Modal, NumberInput, Select, Stack, Textarea, TextInput } from '@mantine/core';
import type { CharacterClass, CharacterSpell, SpellSchool } from '@/types';
import { SPELL_SCHOOL_NAMES } from '@/types';
import { classRowKey } from '@/utils/multiclass';

export function CustomSpellEditor({ spell, classes, onSave, onClose }: {
  spell: CharacterSpell; classes: CharacterClass[]; onSave: (spell: CharacterSpell) => void; onClose: () => void;
}) {
  const [value, setValue] = useState(spell);
  const custom = value.custom ?? { level: 0 };
  return <Modal opened onClose={onClose} title="Custom spell" size="lg"><Stack gap="sm">
    <TextInput label="Custom spell name" value={value.name} onChange={(e) => setValue({ ...value, name: e.currentTarget.value })} required />
    <NumberInput label="Custom spell level" min={0} max={9} allowDecimal={false} value={custom.level} onChange={(level) => { if (typeof level === 'number') setValue({ ...value, custom: { ...custom, level } }); }} />
    <TextInput label="Spell source" value={value.source ?? ''} onChange={(e) => setValue({ ...value, source: e.currentTarget.value })} />
    <Select label="Spell school" clearable value={custom.school ?? null} data={Object.entries(SPELL_SCHOOL_NAMES).map(([value, label]) => ({ value, label }))}
      onChange={(school) => setValue({ ...value, custom: { ...custom, school: (school || undefined) as SpellSchool | undefined } })} />
    <Select label="Spell class ownership" clearable placeholder="Unassigned / legacy" value={value.classKey ?? null}
      data={classes.map((row) => ({ value: classRowKey(row), label: `${row.className} ${row.level}` }))}
      onChange={(classKey) => setValue({ ...value, classKey: classKey ?? undefined })} />
    <Group grow>{(['castingTime', 'range', 'components', 'duration'] as const).map((field) => <TextInput key={field} label={field} value={custom[field] ?? ''} onChange={(e) => setValue({ ...value, custom: { ...custom, [field]: e.currentTarget.value } })} />)}</Group>
    <Group>{(['concentration', 'ritual'] as const).map((field) => <Checkbox key={field} label={field} checked={custom[field] ?? false} onChange={(e) => setValue({ ...value, custom: { ...custom, [field]: e.currentTarget.checked } })} />)}</Group>
    <Textarea label="Spell description" autosize minRows={4} value={custom.description ?? ''} onChange={(e) => setValue({ ...value, custom: { ...custom, description: e.currentTarget.value } })} />
    <Textarea label="At higher levels" value={custom.higherLevel ?? ''} onChange={(e) => setValue({ ...value, custom: { ...custom, higherLevel: e.currentTarget.value } })} />
    <Button disabled={!value.name.trim()} onClick={() => onSave({ ...value, name: value.name.trim(), custom })}>Save custom spell</Button>
  </Stack></Modal>;
}
