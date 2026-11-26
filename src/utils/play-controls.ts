import type { CharacterAttack, PlayPin, SpellSlots, TrackedResource } from '../types/character';

export function legacyAttackPins(attacks: CharacterAttack[]): number[] {
  if (!attacks.length) return [];
  const bonus = (index: number) => Number.parseInt(attacks[index].attackBonus, 10) || 0;
  return [attacks.reduce((best, _, index) => bonus(index) > bonus(best) ? index : best, 0)];
}

export function legacyResourcePins(resources: TrackedResource[]): number[] {
  return resources.slice(0, 3).map((_, index) => index);
}

export function pinIndices<T extends PlayPin>(items: T[], legacy: number[]): number[] {
  if (!items.some((item) => typeof item.playPinned === 'boolean')) return legacy;
  const order = (item: T) => typeof item.playPinOrder === 'number' && Number.isSafeInteger(item.playPinOrder) && item.playPinOrder >= 0
    ? item.playPinOrder : Number.MAX_SAFE_INTEGER;
  return items.map((_, index) => index).filter((index) => items[index].playPinned === true)
    .sort((a, b) => order(items[a]) - order(items[b]) || a - b);
}

function configure<T extends PlayPin>(items: T[], legacy: number[], mint: () => string): T[] {
  const selected = pinIndices(items, legacy);
  const ids = new Set<string>();
  return items.map((item, index) => {
    const playId = typeof item.playId === 'string' && item.playId && !ids.has(item.playId) ? item.playId : mint();
    ids.add(playId);
    return { ...item, playId, playPinned: selected.includes(index), playPinOrder: selected.indexOf(index) };
  });
}

export function togglePin<T extends PlayPin>(items: T[], index: number, legacy: number[], mint: () => string = () => crypto.randomUUID()): T[] {
  const next = configure(items, legacy, mint);
  const selected = pinIndices(next, []);
  return next.map((item, i) => i === index
    ? { ...item, playPinned: !item.playPinned, playPinOrder: selected.length } : item);
}

export function movePin<T extends PlayPin>(items: T[], index: number, direction: -1 | 1, legacy: number[], mint: () => string = () => crypto.randomUUID()): T[] {
  const next = configure(items, legacy, mint);
  const selected = pinIndices(next, []);
  const from = selected.indexOf(index);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= selected.length) return next;
  [selected[from], selected[to]] = [selected[to], selected[from]];
  return next.map((item, i) => ({ ...item, playPinOrder: selected.indexOf(i) }));
}

export function resourceValid(resource: Pick<TrackedResource, 'max' | 'used'>): boolean {
  return [resource.max, resource.used].every((value) => Number.isSafeInteger(value) && value >= 0);
}

export function adjustResource(resource: TrackedResource, action: 'spend' | 'recover'): TrackedResource {
  if (!resourceValid(resource)) return resource;
  if (action === 'spend' && resource.used < resource.max) return { ...resource, used: resource.used + 1 };
  if (action === 'recover' && resource.used > 0) return { ...resource, used: resource.used - 1 };
  return resource;
}

export function parseHpAmount(input: string): number | null {
  const value = Number(input);
  return /^\d+$/.test(input) && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function adjustStoredSlot(slots: SpellSlots, kind: 'shared' | 'pact', index: number, action: 'spend' | 'recover'): SpellSlots {
  if (!Number.isSafeInteger(index) || index < 0) return slots;
  const pools = slots.pactPools?.length ? slots.pactPools : slots.pact ? [slots.pact] : [];
  if (kind === 'shared' && index >= Math.max(slots.max.length, slots.used.length)) return slots;
  const pool = kind === 'shared' ? { max: slots.max[index] ?? 0, used: slots.used[index] ?? 0 } : pools[index];
  if (!pool || !resourceValid(pool)) return slots;
  if (kind === 'pact' && (!('level' in pool) || !Number.isSafeInteger(pool.level) || Number(pool.level) < 1 || Number(pool.level) > 5)) return slots;
  if (action === 'spend' ? pool.used >= pool.max : pool.used === 0) return slots;
  const used = pool.used + (action === 'spend' ? 1 : -1);
  if (kind === 'shared') {
    const next = slots.used.slice();
    next[index] = used;
    return { ...slots, used: next };
  }
  const next = pools.map((item, i) => i === index ? { ...item, used } : item);
  return { ...slots, ...(slots.pactPools?.length ? { pactPools: next } : {}), pact: next[0] };
}
