import { Button, Group, NumberInput, Select, Stack, Text } from '@mantine/core';
import type { AbilityKey, CastingProgression, CharacterClass } from '@/types';
import { ABILITY_NAMES } from '@/types';
import type { ClassSpellProfile } from '@/utils/multiclass';

const progressions: CastingProgression[] = ['full', '1/2', 'artificer', '1/3', 'pact'];
export function ClassOverrides({ row, onChange, profile }: { row: CharacterClass; onChange: (row: CharacterClass) => void; profile: ClassSpellProfile | undefined }) {
  const overrides = row.overrides ?? {};
  const casting = overrides.spellcasting;
  function ownCount(field: 'cantripProgression' | 'preparedSpellsProgression', value: string | number) {
    if (!profile?.progression || typeof value !== 'number') return;
    const table = [...(casting?.[field] ?? [])];
    table[row.level - 1] = value;
    onChange({ ...row, overrides: { ...overrides, spellcasting: { ...casting, casterProgression: profile.progression, [field]: table } } });
  }
  function number(field: 'hitDie' | 'spellSaveDc' | 'spellAttackBonus', value: string | number) {
    onChange({ ...row, overrides: { ...overrides, [field]: typeof value === 'number' ? value : undefined } });
  }
  return <Stack gap="xs">
    <Text size="xs" c="parchment.5">Blank values inherit catalogue rules. No HP or resource factory is run.</Text>
    <NumberInput label="Hit die override" value={overrides.hitDie ?? ''} min={1} allowDecimal={false} onChange={(value) => number('hitDie', value)} />
    <Select label="Casting progression override" clearable value={casting?.casterProgression ?? null}
      data={progressions.map((value) => ({ value, label: value === 'artificer' ? 'Half (round up / 2024)' : value }))}
      onChange={(value) => onChange({ ...row, overrides: { ...overrides, spellcasting: progressions.includes(value as CastingProgression) ? { ...casting, casterProgression: value as CastingProgression } : undefined } })} />
    <Select label="Class casting ability override" clearable value={overrides.castingAbility ?? casting?.castingAbility ?? null}
      data={Object.entries(ABILITY_NAMES).map(([value, label]) => ({ value, label }))}
      onChange={(value) => onChange({ ...row, overrides: { ...overrides, castingAbility: (value || undefined) as AbilityKey | undefined } })} />
    <Group grow>
      <NumberInput label="Class save DC override" value={overrides.spellSaveDc ?? ''} allowDecimal={false} onChange={(value) => number('spellSaveDc', value)} />
      <NumberInput label="Class attack override" value={overrides.spellAttackBonus ?? ''} allowDecimal={false} onChange={(value) => number('spellAttackBonus', value)} />
    </Group>
    {!profile && <Text size="xs" c="gold">Repair this class level before editing own-level tables. Other manual overrides remain available.</Text>}
    {profile && <details><summary>Own-level preparation, cantrip and slot table overrides</summary><Stack gap="xs" mt="xs">
      <Text size="xs">Explicit values at class level {row.level}; choose a progression first for an unknown class. These are learning suggestions, not shared resource maxima.</Text>
      <Group grow>
        <NumberInput label="Own-level prepared / known override" disabled={!profile.progression} min={0} allowDecimal={false} value={casting?.preparedSpellsProgression?.[row.level - 1] ?? ''} placeholder={String(profile.preparedSpells ?? '')} onChange={(value) => ownCount('preparedSpellsProgression', value)} />
        <NumberInput label="Own-level cantrips override" disabled={!profile.progression} min={0} allowDecimal={false} value={casting?.cantripProgression?.[row.level - 1] ?? ''} placeholder={String(profile.cantripsKnown ?? '')} onChange={(value) => ownCount('cantripProgression', value)} />
      </Group>
      {Array.from({ length: 9 }, (_, index) => <NumberInput key={index} label={`Own class slot level ${index + 1} maximum`} disabled={!profile.progression || profile.progression === 'pact'} min={0} allowDecimal={false}
        value={casting?.spellSlotProgression?.[row.level - 1]?.[index] ?? ''} placeholder={String(profile.ownSpellSlots[index] ?? 0)}
        onChange={(value) => {
          if (!profile.progression || typeof value !== 'number') return;
          const table = [...(casting?.spellSlotProgression ?? [])];
          const own = [...(table[row.level - 1] ?? profile.ownSpellSlots)];
          own[index] = value;
          table[row.level - 1] = Array.from({ length: 9 }, (_, i) => own[i] ?? 0);
          onChange({ ...row, overrides: { ...overrides, spellcasting: { ...casting, casterProgression: profile.progression, spellSlotProgression: table } } });
        }} />)}
    </Stack></details>}
    <Group grow>
      <NumberInput label="Manual Pact slots" min={0} allowDecimal={false} value={overrides.pact?.slots ?? ''} onChange={(value) => onChange({ ...row, overrides: { ...overrides, pact: typeof value === 'number' ? { slots: value, slotLevel: overrides.pact?.slotLevel ?? 1 } : undefined } })} />
      <NumberInput label="Manual Pact slot level" min={1} max={5} allowDecimal={false} value={overrides.pact?.slotLevel ?? ''} onChange={(value) => { if (typeof value === 'number') onChange({ ...row, overrides: { ...overrides, pact: { slots: overrides.pact?.slots ?? 1, slotLevel: value } } }); }} />
    </Group>
    <Button variant="subtle" onClick={() => onChange({ ...row, overrides: undefined })}>Clear explicit overrides</Button>
  </Stack>;
}
