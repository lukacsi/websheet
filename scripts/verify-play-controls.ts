import assert from 'node:assert/strict';
import { adjustResource, legacyAttackPins, legacyResourcePins, movePin, parseHpAmount, pinIndices, togglePin } from '../src/utils/play-controls';
import { deserializeCharacter, exportCharacter, importCharacter, serializeCharacter } from '../src/utils/character-import';
import { sanitizeDraftCharacter } from '../src/utils/character-draft';
import type { Character, CharacterAttack, TrackedResource } from '../src/types/character';
import type { SpellSlots } from '../src/types/character';
import { adjustStoredSlot } from '../src/utils/play-controls';

let checks = 0;
function check(name: string, run: () => void) { run(); checks++; console.log(`✓ ${name}`); }
const attacks: CharacterAttack[] = [
  { name: 'Staff', attackBonus: '+5', damage: '1d8' },
  { name: 'Kick', attackBonus: '+7', damage: '1d6' },
  { name: 'Staff', attackBonus: '+2', damage: '1d4' },
];
const resources: TrackedResource[] = ['Focus', 'Charges', 'Luck', 'Arrows'].map((name) => ({ name, used: 0, max: 6, resetsOn: 'short' }));
let minted = 0;
const mint = () => `play-${++minted}`;
const selectedNames = (items: CharacterAttack[]) => pinIndices(items, legacyAttackPins(items)).map((i) => items[i].name);

check('legacy best attack and first three resources, without mutation', () => {
  assert.deepEqual(legacyAttackPins(attacks), [1]);
  assert.deepEqual(pinIndices(resources, legacyResourcePins(resources)), [0, 1, 2]);
  assert.equal(attacks[0].playId, undefined);
});
check('explicit selection materializes defaults and stable unique identities', () => {
  const next = togglePin(attacks, 0, legacyAttackPins(attacks), mint);
  assert.deepEqual(selectedNames(next), ['Kick', 'Staff']);
  assert.equal(new Set(next.map((item) => item.playId)).size, 3);
  assert.ok(next.every((item) => typeof item.playPinned === 'boolean'));
});
check('order changes pins, not underlying attack order or IDs', () => {
  const next = togglePin(attacks, 0, [1], mint);
  const moved = movePin(next, 0, -1, [], mint);
  assert.deepEqual(selectedNames(moved), ['Staff', 'Kick']);
  assert.deepEqual(moved.map((item) => item.playId), next.map((item) => item.playId));
  assert.deepEqual(moved.map((item) => item.name), attacks.map((item) => item.name));
});
check('intentional unpin all stays empty, including new unconfigured row', () => {
  const empty = togglePin(attacks, 1, [1], mint);
  assert.deepEqual(pinIndices(empty, [1]), []);
  assert.deepEqual(pinIndices([...empty, { name: 'New', attackBonus: '+99', damage: '1d4' }], [3]), []);
});
check('rename, array reorder and deletion keep entity pin ownership', () => {
  const next = togglePin(attacks, 0, [1], mint);
  const id = next[0].playId;
  const renamed = next.map((item, i) => i === 0 ? { ...item, name: 'Renamed' } : item).reverse();
  assert.deepEqual(selectedNames(renamed), ['Kick', 'Renamed']);
  assert.equal(renamed.find((item) => item.name === 'Renamed')?.playId, id);
  const deleted = renamed.filter((item) => item.playId !== id);
  assert.deepEqual(selectedNames(deleted), ['Kick']);
});
check('duplicate names and imported duplicate IDs do not select the wrong row', () => {
  const next = togglePin(attacks.map((item) => ({ ...item, playId: 'duplicate' })), 2, [1], mint);
  assert.equal(new Set(next.map((item) => item.playId)).size, 3);
  assert.deepEqual(pinIndices(next, []), [1, 2]);
});
check('resource pins can select fourth resource and reorder', () => {
  const next = togglePin(resources, 3, [0, 1, 2], mint);
  const moved = movePin(next, 3, -1, [], mint);
  assert.deepEqual(pinIndices(moved, []), [0, 1, 3, 2]);
});
check('resource spend/recover preserves over-max spent after max drops', () => {
  const spent = { ...resources[0], used: 6, max: 3 };
  assert.equal(adjustResource(spent, 'spend').used, 6);
  assert.equal(adjustResource(spent, 'recover').used, 5);
  assert.equal(adjustResource(resources[0], 'spend').used, 1);
  assert.equal(adjustResource(resources[0], 'recover').used, 0);
});
check('invalid legacy resource counters are not silently repaired', () => {
  for (const used of [-1, NaN, 0.5, Infinity]) {
    const bad = { ...resources[0], used };
    assert.equal(adjustResource(bad, 'recover'), bad);
    assert.equal(adjustResource(bad, 'spend'), bad);
  }
});
check('HP amount accepts positive safe integers only', () => {
  assert.equal(parseHpAmount('12'), 12);
  for (const input of ['', '0', '-1', '1.5', '1e3', ' 12 ', 'NaN', '9007199254740992']) assert.equal(parseHpAmount(input), null);
});
check('boundary ordering cannot drop or duplicate a pin', () => {
  const next = togglePin(attacks, 0, [1], mint);
  assert.deepEqual(pinIndices(movePin(next, 1, -1, [], mint), []), [1, 0]);
  assert.deepEqual(pinIndices(movePin(next, 0, 1, [], mint), []), [1, 0]);
});
check('import/export/network/draft preserve additive pin metadata', () => {
  const character = deserializeCharacter({
    name: 'Pins TESTCOPY', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hp: 42, maxHp: 63, tempHp: 5, ac: 10, level: 6,
    attacks: togglePin(attacks, 0, [1], mint), resources: togglePin(resources, 0, [0, 1, 2], mint),
    classes: [], notes: { entries: [], general: 'Keep my prose' },
  });
  const imported: Character = importCharacter(exportCharacter(character));
  assert.deepEqual(imported.attacks, character.attacks);
  assert.deepEqual(imported.resources, character.resources);
  assert.deepEqual(serializeCharacter(imported).attacks, character.attacks);
  assert.deepEqual(sanitizeDraftCharacter(imported).resources, character.resources);
});
const slots: SpellSlots = {
  max: [2, 1, 0], used: [3, 0, 1], manual: { max: [2, 1, 0] },
  calculated: { mode: 'manual', casterLevel: 5, calculatedMax: [4, 3, 2], warnings: ['Keep'] },
  pactPools: [{ classKey: 'a', max: 2, used: 1, level: 2, origin: 'manual' }, { classKey: 'b', max: 1, used: 3, level: 3, origin: 'manual' }],
  pact: { classKey: 'a', max: 2, used: 1, level: 2, origin: 'manual' },
};
check('stored shared actions retain manual/calculated metadata and other levels/pools', () => {
  assert.equal(adjustStoredSlot(slots, 'shared', 0, 'spend'), slots);
  assert.deepEqual(adjustStoredSlot(slots, 'shared', 0, 'recover'), { ...slots, used: [2, 0, 1] });
  const spent = adjustStoredSlot(slots, 'shared', 1, 'spend');
  assert.deepEqual(spent, { ...slots, used: [3, 1, 1] });
  assert.equal(adjustStoredSlot(spent, 'shared', 1, 'spend'), spent);
  assert.deepEqual(adjustStoredSlot(slots, 'shared', 2, 'recover').used, [3, 0, 0]);
  assert.deepEqual(slots.used, [3, 0, 1]);
});
check('Pact pools stay separate with keys/origin and first-pool legacy mirror intact', () => {
  const recovered = adjustStoredSlot(slots, 'pact', 1, 'recover');
  assert.deepEqual(recovered.pactPools, [slots.pactPools![0], { ...slots.pactPools![1], used: 2 }]);
  assert.deepEqual(recovered.pact, slots.pact);
  assert.equal(adjustStoredSlot(slots, 'pact', 1, 'spend'), slots);
  const spent = adjustStoredSlot(recovered, 'pact', 0, 'spend');
  assert.deepEqual(spent, { ...slots, pactPools: [{ ...slots.pact!, used: 2 }, { ...slots.pactPools![1], used: 2 }], pact: { ...slots.pact!, used: 2 } });
  const legacy = { ...slots, pactPools: undefined };
  assert.deepEqual(adjustStoredSlot(legacy, 'pact', 0, 'recover'), { ...legacy, pact: { ...slots.pact!, used: 0 } });
});
check('invalid counters, Pact levels and indices cannot spend or recover', () => {
  for (const value of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const bad of [{ ...slots, max: [value] }, { ...slots, used: [value] }, { ...slots, pactPools: [{ ...slots.pact!, used: value }] }, { ...slots, pactPools: [{ ...slots.pact!, max: value }] }, { ...slots, pactPools: [{ ...slots.pact!, level: value }] }]) {
      const pool = bad.pactPools !== slots.pactPools ? 'pact' : 'shared';
      for (const action of ['spend', 'recover'] as const) assert.equal(adjustStoredSlot(bad, pool, 0, action), bad);
    }
  }
  for (const index of [-1, 0.5, NaN, 99]) for (const pool of ['shared', 'pact'] as const) assert.equal(adjustStoredSlot(slots, pool, index, 'recover'), slots);
  assert.equal(adjustStoredSlot({ ...slots, pactPools: [{ ...slots.pact!, level: 6 }] }, 'pact', 0, 'spend').pactPools![0].used, 1);
});
console.log(`${checks}/${checks} play-controls checks passed`);
