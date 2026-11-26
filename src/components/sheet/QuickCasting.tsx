import { Button, Group, Stack, Text } from '@mantine/core';
import type { Character } from '@/types';
import { useMulticlassCatalog } from '@/hooks/useMulticlassCatalog';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';
import { adjustStoredSlot, resourceValid } from '@/utils/play-controls';
import { formatModifier } from '@/utils/derived-stats';

export function QuickCasting({ character, onChange, onEditClasses }: {
  character: Character; onChange: (patch: Partial<Character>) => void; onEditClasses: () => void;
}) {
  const catalog = useMulticlassCatalog(character.classes);
  const result = analyzeMulticlassForSheet(character, catalog);
  const slots = character.spellSlots;
  const pools = slots.pactPools?.length ? slots.pactPools : slots.pact ? [slots.pact] : [];
  function controls(kind: 'shared' | 'pact', index: number, label: string, max: number, used: number) {
    const valid = resourceValid({ max, used }) && (kind !== 'pact' || (Number.isSafeInteger(pools[index].level) && pools[index].level >= 1 && pools[index].level <= 5));
    return <Group key={`${kind}-${index}`} justify="space-between" wrap="wrap" component="section" aria-label={label}>
      <Text size="sm">{label} · {valid ? `${Math.max(0, max - used)}/${max} left · ${used} spent${used > max ? ' · Overdrawn' : ''}` : 'Invalid stored counts / level; repair in Spells'}</Text>
      <Group gap="xs" wrap="nowrap">
        <Button variant="light" size="sm" aria-label={`Spend ${label}`} disabled={!valid || used >= max} onClick={() => onChange({ spellSlots: adjustStoredSlot(slots, kind, index, 'spend') })}>Spend</Button>
        <Button variant="subtle" size="sm" aria-label={`Recover ${label}`} disabled={!valid || used === 0} onClick={() => onChange({ spellSlots: adjustStoredSlot(slots, kind, index, 'recover') })}>Recover</Button>
      </Group>
    </Group>;
  }
  return <Stack gap="sm">
    <Text fw={600}>Per-class DC / attack</Text>
    {catalog.loading && <Text role="status" size="sm">Loading class catalogue…</Text>}
    {catalog.error && <Text size="sm" c="gold">Catalogue unavailable · manual / unknown profiles remain explicit.</Text>}
    {result.status === 'invalid' ? <Text role="alert" c="gold">Class calculations paused: {result.error.message}. Stored slot controls remain available.</Text>
      : result.analysis.classProfiles.map((profile) => <Text key={profile.rowId} size="sm">
        {profile.className} {profile.classLevel} · {profile.castingActive
          ? `DC ${profile.spellSaveDc ?? '—'} · Attack ${profile.spellAttackBonus === undefined ? '—' : formatModifier(profile.spellAttackBonus)} · ${profile.dcSource}`
          : profile.warnings.length ? 'Unknown / manual casting profile · review classes' : 'No active Spellcasting'}
      </Text>)}
    <Button variant="subtle" onClick={onEditClasses}>Edit / repair class casting</Button>
    <Text fw={600}>Stored shared slots · {slots.calculated?.mode === 'calculated' ? 'calculated maxima' : 'manual / legacy maxima'}</Text>
    <Text size="xs" c="parchment.3">Actual spent counts only. Suggestions are never applied here; overdrawn counts are retained.</Text>
    {Array.from({ length: Math.max(slots.max.length, slots.used.length) }, (_, index) => {
      const max = slots.max[index] ?? 0;
      const used = slots.used[index] ?? 0;
      return max !== 0 || used !== 0 ? controls('shared', index, `Shared level ${index + 1}`, max, used) : null;
    })}
    {!slots.max.some((max) => max !== 0) && !slots.used.some((used) => used !== 0) && <Text size="sm">No stored shared slots.</Text>}
    {pools.map((pool, index) => controls('pact', index, `Pact ${index + 1} · level ${pool.level} · ${pool.classKey ?? 'Legacy / unassigned'}`, pool.max, pool.used))}
  </Stack>;
}
