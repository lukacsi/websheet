import { Button, Group, NumberInput, Stack, Text } from '@mantine/core';
import type { PactSlotState, SpellSlots } from '@/types';

export function SlotPools({ slots, onChange }: { slots: SpellSlots; onChange: (slots: SpellSlots) => void }) {
  const pools = slots.pactPools?.length ? slots.pactPools : slots.pact ? [slots.pact] : [];
  function patch(index: number, partial: Partial<PactSlotState>) {
    const next = pools.map((pool, i) => i === index ? { ...pool, ...partial } : pool);
    onChange({ ...slots, pactPools: next, pact: next[0] });
  }
  return <Stack gap="xs">
    <Text fw={600}>Separate Pact Magic pools</Text>
    <Text size="xs" c="parchment.5">Recover on short or long rest. Mystic Arcanum is a feature, not a normal Pact slot. Track Arcanum in manual resources.</Text>
    {pools.map((pool, index) => <Stack key={pool.classKey ?? index} gap="xs">
      <Text size="sm">Pact {index + 1} · {pool.classKey ?? 'Legacy / unassigned'} · {pool.max} × level {pool.level} · {Math.max(0, pool.max - pool.used)} remaining {pool.used > pool.max ? '· Overdrawn; spent retained' : ''}</Text>
      <Group grow>
        <NumberInput label={`Pact ${index + 1} max`} value={pool.max} min={0} allowDecimal={false} onChange={(value) => { if (typeof value === 'number') patch(index, { max: value, origin: 'manual' }); }} />
        <NumberInput label={`Pact ${index + 1} slot level`} value={pool.level} min={1} max={5} allowDecimal={false} onChange={(value) => { if (typeof value === 'number') patch(index, { level: value, origin: 'manual' }); }} />
        <NumberInput label={`Pact ${index + 1} spent`} value={pool.used} min={0} allowDecimal={false} onChange={(value) => { if (typeof value === 'number') patch(index, { used: value }); }} />
      </Group>
    </Stack>)}
    <Button variant="subtle" onClick={() => { const next = [...pools, { max: 1, used: 0, level: 1, origin: 'manual' as const }]; onChange({ ...slots, pactPools: next, pact: next[0] }); }}>Add manual Pact pool</Button>
  </Stack>;
}
