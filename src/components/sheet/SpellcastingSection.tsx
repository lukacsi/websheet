import { Group, NumberInput, Select, Stack, Text } from '@mantine/core';
import type { AbilityKey, AbilityScores, SpellSlots } from '@/types';
import { ABILITY_NAMES } from '@/types';
import { spellSaveDc, spellAttackBonus, formatModifier } from '@/utils/derived-stats';
import { setSharedSlot } from '@/utils/multiclass-sheet';
import { SlotPools } from './SlotPools';

interface Props {
  spellcastingAbility?: AbilityKey; abilities: AbilityScores; level: number; spellSlots: SpellSlots;
  onAbilityChange: (ability: AbilityKey | undefined) => void; onSlotsChange: (slots: SpellSlots) => void;
}
export function SpellcastingSection({ spellcastingAbility, abilities, level, spellSlots, onAbilityChange, onSlotsChange }: Props) {
  return <Stack gap="sm">
    <Group>
      <Select label="Legacy / unassigned casting ability" clearable value={spellcastingAbility ?? null}
        data={Object.entries(ABILITY_NAMES).map(([value, label]) => ({ value, label }))}
        onChange={(value) => onAbilityChange((value || undefined) as AbilityKey | undefined)} />
      {spellcastingAbility && <Text size="sm">Legacy DC {spellSaveDc(abilities[spellcastingAbility], level)} · Attack {formatModifier(spellAttackBonus(abilities[spellcastingAbility], level))}</Text>}
    </Group>
    <Text fw={600}>Shared Spellcasting slots</Text>
    <Text size="xs" c="parchment.5">{spellSlots.calculated?.mode === 'calculated' ? 'Calculated maxima (editable)' : 'Legacy / manual maxima (default)'} · Long rest recovery. Upcast any eligible spell using a higher slot; learning uses its own class level.</Text>
    <details><summary>Manual shared slot levels 1–9 (maximum and spent)</summary>
      <Stack gap="xs" mt="xs">{Array.from({ length: 9 }, (_, index) => {
        const max = spellSlots.max[index] ?? 0;
        const used = spellSlots.used[index] ?? 0;
        return <Group key={index} grow align="start">
          <NumberInput label={`Level ${index + 1} slots max`} value={max} min={0} allowDecimal={false}
            onChange={(value) => { if (typeof value === 'number') onSlotsChange(setSharedSlot(spellSlots, index, 'max', value)); }} />
          <NumberInput label={`Level ${index + 1} slots spent`} value={used} min={0} allowDecimal={false}
            onChange={(value) => { if (typeof value === 'number') onSlotsChange(setSharedSlot(spellSlots, index, 'used', value)); }} />
          <Text size="xs" pt="md">{Math.max(0, max - used)} remaining {used > max ? '· Overdrawn; spent retained' : ''}</Text>
        </Group>;
      })}</Stack>
    </details>
    <SlotPools slots={spellSlots} onChange={onSlotsChange} />
  </Stack>;
}
