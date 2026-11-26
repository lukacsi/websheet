import { Stack, Text, Group, Badge, TextInput, Button, Select } from '@mantine/core';
import { useState } from 'react';
import { WikiLink } from '@/components/wiki/WikiLink';
import { TaggedText } from '@/components/wiki/TaggedText';
import type { EntityTagType } from '@/utils/parse-tags';
import { RemoveButton } from './RemoveButton';
import { isPendingProficiency, pendingProficiencyLabel } from '@/utils/proficiency-choices';

export function PendingProficiency({ item, onResolve, choices }: { item: string; onResolve: (value: string) => void; choices?: string[] }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const label = pendingProficiencyLabel(item);
  return <Stack gap="xs" style={{ minWidth: 0 }}>
    <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{label}</Text>
    <Group gap="xs"><Badge color="gold" variant="light">Pending choice</Badge><Button size="compact-sm" variant="light" onClick={() => setEditing(!editing)} aria-expanded={editing}>Resolve / replace</Button></Group>
    {editing && <Stack gap="xs">
      {choices ? <Select label="Replace pending choice" data={choices} value={value || null} onChange={(next) => setValue(next ?? '')} searchable />
        : <TextInput label="Replace pending choice" description="Enter only your chosen proficiency; alternatives are not granted." value={value} onChange={(event) => setValue(event.currentTarget.value)} />}
      <Group gap="xs"><Button size="sm" disabled={!value.trim()} onClick={() => { onResolve(value.trim()); setEditing(false); }}>Replace choice</Button><Button size="sm" variant="subtle" onClick={() => setEditing(false)}>Cancel</Button></Group>
    </Stack>}
  </Stack>;
}

interface TagListProps {
  label: string;
  items: string[];
  linkType?: EntityTagType;
  onChange: (items: string[]) => void;
}

function TagList({ label, items, linkType, onChange }: TagListProps) {
  const [input, setInput] = useState('');

  function addItem() {
    const trimmed = input.trim();
    if (trimmed && !items.includes(trimmed)) {
      onChange([...items, trimmed]);
    }
    setInput('');
  }

  function removeItem(item: string) {
    onChange(items.filter((i) => i !== item));
  }

  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="parchment.4" tt="uppercase" style={{ letterSpacing: '0.5px' }}>{label}</Text>
      <Group gap={4} wrap="wrap">
        {items.map((item, index) => (
          <Group key={`${index}:${item}`} gap="xs" wrap="wrap" style={{ maxWidth: '100%', minWidth: 0 }}>
            {isPendingProficiency(item) ? <PendingProficiency item={item} onResolve={(value) => onChange(items.map((old, i) => i === index ? value : old))} /> : item.includes('{@') ? (
              <Text size="sm" component="span"><TaggedText text={item} /></Text>
            ) : linkType ? (
              <WikiLink tagType={linkType} name={item} />
            ) : (
              <Badge variant="light" color="inkBrown" size="md">{item}</Badge>
            )}
            <RemoveButton title={`Remove ${label}: ${item}`} onClick={() => removeItem(item)} />
          </Group>
        ))}
        <TextInput
          size="xs"
          variant="unstyled"
          placeholder="Add..."
          aria-label={`Add ${label.toLowerCase()} proficiency`}
          value={input}
          onChange={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addItem();
            }
          }}
          w={100}
          styles={{ input: { minHeight: 24 } }}
        />
      </Group>
    </Stack>
  );
}

interface Props {
  armorProficiencies: string[];
  weaponProficiencies: string[];
  toolProficiencies: string[];
  languages: string[];
  onChange: (field: string, values: string[]) => void;
}

export function ProficienciesSection({
  armorProficiencies, weaponProficiencies, toolProficiencies, languages, onChange,
}: Props) {
  return (
    <Stack gap="sm">
      <TagList label="Armor" items={armorProficiencies} onChange={(v) => onChange('armorProficiencies', v)} />
      <TagList label="Weapons" items={weaponProficiencies} onChange={(v) => onChange('weaponProficiencies', v)} />
      <TagList label="Tools" items={toolProficiencies} linkType="item" onChange={(v) => onChange('toolProficiencies', v)} />
      <TagList label="Languages" items={languages} linkType="language" onChange={(v) => onChange('languages', v)} />
    </Stack>
  );
}
