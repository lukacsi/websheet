import { useState } from 'react';
import { Stack, Table, Checkbox, Select, Group, Text, Badge, Button } from '@mantine/core';
import type { Character, CharacterClass, CharacterSpell } from '@/types';
import { assignSpellOrigin, classRowKey } from '@/utils/multiclass';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';
import { useMulticlassCatalog } from '@/hooks/useMulticlassCatalog';
import { CustomSpellEditor } from './CustomSpellEditor';
import { WikiLink } from '@/components/wiki/WikiLink';
import { useSpells } from '@/hooks/useSpells';
import { RemoveButton } from './RemoveButton';

const SCHOOL_NAMES: Record<string, string> = {
  A: 'Abj', C: 'Conj', D: 'Div', E: 'Ench',
  V: 'Evoc', I: 'Ill', N: 'Necro', T: 'Trans',
};

const SCHOOL_COLORS: Record<string, string> = {
  A: 'inkBrown', C: 'teal', D: 'grape', E: 'pink',
  V: 'bloodRed', I: 'indigo', N: 'gray', T: 'gold',
};

interface Props {
  spells: CharacterSpell[];
  classes: CharacterClass[];
  character: Character;
  onChange: (spells: CharacterSpell[]) => void;
}

export function SpellsSection({ spells, classes, character, onChange }: Props) {
  const { spells: allSpells, loading } = useSpells();
  const [search, setSearch] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ spell: CharacterSpell; index: number } | null>(null);
  const catalog = useMulticlassCatalog(classes);
  const result = analyzeMulticlassForSheet(character, catalog);
  const profiles = result.status === 'valid' ? result.analysis.classProfiles : [];

  const existingIds = new Set(spells.map((s) => s.spellId));

  const selectData = allSpells
    .filter((s) => !existingIds.has(s.id))
    .map((s) => ({
      value: s.id,
      label: `${s.name} (Lvl ${s.level}, ${SCHOOL_NAMES[s.school] ?? s.school})`,
    }));

  function addSpell(spellId: string | null) {
    if (!spellId) return;
    const spell = allSpells.find((s) => s.id === spellId);
    if (!spell) return;
    onChange([...spells, {
      spellId: spell.id,
      name: spell.name,
      prepared: false,
    }]);
    setSearch(null);
  }

  function removeSpell(index: number) {
    onChange(spells.filter((_, i) => i !== index));
  }

  function togglePrepared(index: number) {
    const next = spells.map((s, i) =>
      i === index ? { ...s, prepared: !s.prepared } : s
    );
    onChange(next);
  }

  // Group spells by level
  const grouped = new Map<number, (CharacterSpell & { idx: number })[]>();
  spells.forEach((s, idx) => {
    const spell = allSpells.find((a) => a.id === s.spellId);
    const level = s.custom?.level ?? spell?.level ?? 0;
    const list = grouped.get(level) ?? [];
    list.push({ ...s, idx });
    grouped.set(level, list);
  });
  const sortedLevels = [...grouped.keys()].sort((a, b) => a - b);

  return (
    <Stack gap="sm">
      <Button variant="light" onClick={() => setEditing({ index: -1, spell: { spellId: `custom:${crypto.randomUUID()}`, name: '', prepared: false, source: 'homebrew', custom: { level: 0 } } })}>Add custom spell</Button>
      {editing && <CustomSpellEditor key={editing.spell.spellId} spell={editing.spell} classes={classes} onClose={() => setEditing(null)} onSave={(spell) => { onChange(editing.index < 0 ? [...spells, spell] : spells.map((current, i) => i === editing.index ? spell : current)); setEditing(null); }} />}
      <Select
        placeholder="Search and add a spell..."
        aria-label="Search and add a spell"
        data={selectData}
        value={search}
        onChange={addSpell}
        searchable
        clearable
        nothingFoundMessage={loading ? 'Loading spells...' : 'No spells found'}
        size="sm"
        limit={30}
      />

      {sortedLevels.map((level) => {
        const group = grouped.get(level)!;
        return (
          <div key={level}>
            <Text size="xs" fw={600} c="parchment.5" tt="uppercase" mb={2} style={{ letterSpacing: '0.5px' }}>
              {level === 0 ? 'Cantrips' : `Level ${level}`}
            </Text>
            <Table withRowBorders={false} verticalSpacing={2} fz="sm">
              <Table.Tbody>
                {group.map(({ idx, spellId, name, prepared, alwaysPrepared, custom, classKey, source }) => {
                  const spellData = allSpells.find((s) => s.id === spellId);
                  const isCantrip = level === 0;
                  const rowStyle = alwaysPrepared
                    ? { borderLeft: '2px solid var(--mantine-color-gold-5)' }
                    : prepared
                      ? { borderLeft: '2px solid var(--mantine-color-inkBrown-7)' }
                      : isCantrip
                        ? {}
                        : { opacity: 0.6 };
                  return (
                    <Table.Tr key={idx} style={rowStyle}>
                      <Table.Td w={30}>
                        <Checkbox
                          size="xs"
                          checked={prepared || alwaysPrepared}
                          disabled={!!alwaysPrepared}
                          onChange={() => togglePrepared(idx)}
                          title="Prepared"
                          aria-label={`Prepare ${name}`}
                        />
                      </Table.Td>
                      <Table.Td>
                        {custom ? <Button variant="subtle" onClick={() => setEditing({ spell: spells[idx], index: idx })}>{name} · edit</Button> : <WikiLink
                          tagType="spell"
                          name={name}
                          source={spellData?.source}
                        />}
                        {custom && <details><summary>Description · level {custom.level} · {source}</summary><Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{custom.description}</Text><Text size="xs">{[custom.castingTime, custom.range, custom.components, custom.duration].filter(Boolean).join(' · ')}</Text><Text size="sm">{custom.higherLevel}</Text></details>}
                        <Select size="xs" aria-label={`Class for ${name}`} placeholder="Unassigned / legacy" clearable value={classKey ?? null}
                          data={[...classes.map((row) => ({ value: classRowKey(row), label: `${row.className} ${row.level}` })), ...(classKey && !classes.some((row) => classRowKey(row) === classKey) ? [{ value: classKey, label: 'Former class (preserved)' }] : [])]}
                          onChange={(key) => onChange(spells.map((spell, i) => {
                            if (i !== idx) return spell;
                            const row = classes.find((candidate) => classRowKey(candidate) === key);
                            return row ? assignSpellOrigin(spell, row) : { ...spell, classKey: undefined };
                          }))} />
                        {classKey && level > (profiles.find((profile) => profile.rowId === classKey)?.maxLearnableSpellLevel ?? 9) && <Text size="xs" c="gold">Above own-class learning level; review feature / homebrew exception. Not blocked.</Text>}
                      </Table.Td>
                      <Table.Td w={60}>
                        {spellData && (
                          <Badge size="xs" variant="light" color={SCHOOL_COLORS[spellData.school] ?? 'gray'} style={{ minWidth: 50, textAlign: 'center' }}>
                            {SCHOOL_NAMES[spellData.school] ?? spellData.school}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td w={70}>
                        <Group gap={4} wrap="nowrap">
                          {spellData?.components?.v && <Text span size="xs" c="parchment.6">V</Text>}
                          {spellData?.components?.s && <Text span size="xs" c="parchment.6">S</Text>}
                          {spellData?.components?.m && <Text span size="xs" c="parchment.6">M</Text>}
                        </Group>
                      </Table.Td>
                      <Table.Td w={50}>
                        <Group gap={4} wrap="nowrap">
                          {spellData?.isRitual && <Badge size="xs" variant="outline" color="gold">R</Badge>}
                          {spellData?.duration?.[0]?.concentration && (
                            <Badge size="xs" variant="outline" color="gold">C</Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td w={30}>
                        <RemoveButton onClick={() => removeSpell(idx)} />
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </div>
        );
      })}

      {spells.length === 0 && (
        <Text size="sm" c="parchment.6" fs="italic">No spells added yet</Text>
      )}
    </Stack>
  );
}
