/**
 * Regression checks for the pure HP damage/healing/undo domain module.
 * Run: pnpm verify:combat
 *
 * No UI, hook, database or network access. Exits non-zero on failure.
 */
import assert from 'node:assert/strict';
import {
  applyDamage,
  applyHealing,
  undoHpAdjustment,
  HpValidationError,
  type HpState,
  type HpPatch,
} from '../src/utils/combat';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.error(error instanceof Error ? `    ${error.message}` : error);
  }
}

function rejectsAmount(amount: number) {
  assert.throws(
    () => applyDamage({ hp: 10, maxHp: 10, tempHp: 0 }, amount),
    (error: unknown) => error instanceof HpValidationError && error.field === 'amount',
  );
  assert.throws(
    () => applyHealing({ hp: 10, maxHp: 10, tempHp: 0 }, amount),
    (error: unknown) => error instanceof HpValidationError && error.field === 'amount',
  );
}

console.log('='.repeat(60));
console.log('combat HP transitions');
console.log('='.repeat(60));

test('42/63 temp 5, damage 12 → 35/63 temp 0', () => {
  const result = applyDamage({ hp: 42, maxHp: 63, tempHp: 5 }, 12);
  assert.deepEqual(result.after, { hp: 35, maxHp: 63, tempHp: 0 });
  assert.deepEqual(result.before, { hp: 42, maxHp: 63, tempHp: 5 });
  assert.deepEqual(result.patch, { hp: 35, tempHp: 0 });
  assert.equal(result.requested, 12);
  assert.equal(result.actualHP, 7);
  assert.equal(result.tempDelta, -5);
});

test('damage consumes temp only and leaves HP untouched', () => {
  const result = applyDamage({ hp: 42, maxHp: 63, tempHp: 5 }, 3);
  assert.deepEqual(result.after, { hp: 42, maxHp: 63, tempHp: 2 });
  assert.deepEqual(result.patch, { tempHp: 2 });
  assert.equal(result.actualHP, 0);
  assert.equal(result.tempDelta, -3);
});

test('overkill floors HP at 0 and reports only damage actually taken', () => {
  const result = applyDamage({ hp: 10, maxHp: 63, tempHp: 2 }, 20);
  assert.deepEqual(result.after, { hp: 0, maxHp: 63, tempHp: 0 });
  assert.deepEqual(result.patch, { hp: 0, tempHp: 0 });
  assert.equal(result.actualHP, 10);
  assert.equal(result.tempDelta, -2);
});

test('damage at 0 HP is a no-op with an empty patch', () => {
  const result = applyDamage({ hp: 0, maxHp: 63, tempHp: 0 }, 5);
  assert.deepEqual(result.after, { hp: 0, maxHp: 63, tempHp: 0 });
  assert.deepEqual(result.patch, {});
  assert.equal(result.actualHP, 0);
  assert.equal(result.tempDelta, 0);
});

test('healing caps at max HP and never touches temp HP', () => {
  const result = applyHealing({ hp: 50, maxHp: 63, tempHp: 2 }, 100);
  assert.deepEqual(result.after, { hp: 63, maxHp: 63, tempHp: 2 });
  assert.deepEqual(result.patch, { hp: 63 });
  assert.equal(result.actualHP, 13);
  assert.equal(result.tempDelta, 0);
});

test('healing at full HP is a no-op', () => {
  const result = applyHealing({ hp: 63, maxHp: 63, tempHp: 5 }, 10);
  assert.deepEqual(result.patch, {});
  assert.deepEqual(result.after, { hp: 63, maxHp: 63, tempHp: 5 });
});

test('legacy/manual HP above max is not reduced by healing', () => {
  const result = applyHealing({ hp: 70, maxHp: 63, tempHp: 3 }, 10);
  assert.deepEqual(result.after, { hp: 70, maxHp: 63, tempHp: 3 });
  assert.deepEqual(result.patch, {});
  assert.equal(result.actualHP, 0);
});

test('maxHp 0: healing is a no-op, damage still floors at 0', () => {
  assert.deepEqual(applyHealing({ hp: 0, maxHp: 0, tempHp: 0 }, 10).patch, {});
  assert.deepEqual(applyDamage({ hp: 0, maxHp: 0, tempHp: 0 }, 10).patch, {});
  assert.deepEqual(applyDamage({ hp: 3, maxHp: 0, tempHp: 0 }, 1).after, {
    hp: 2,
    maxHp: 0,
    tempHp: 0,
  });
});

test('amount 0 is a no-op for damage and healing', () => {
  for (const result of [
    applyDamage({ hp: 30, maxHp: 40, tempHp: 4 }, 0),
    applyHealing({ hp: 30, maxHp: 40, tempHp: 4 }, 0),
  ]) {
    assert.deepEqual(result.patch, {});
    assert.deepEqual(result.after, result.before);
    assert.equal(result.requested, 0);
    assert.equal(result.actualHP, 0);
    assert.equal(result.tempDelta, 0);
  }
});

test('negative, fractional, non-finite and unsafe amounts are rejected', () => {
  for (const amount of [
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    rejectsAmount(amount);
  }
});

test('invalid HP states are rejected before any transition', () => {
  const badStates: Array<[keyof HpState, number]> = [
    ['hp', -1],
    ['hp', 1.5],
    ['maxHp', Number.NaN],
    ['tempHp', Number.POSITIVE_INFINITY],
    ['tempHp', Number.MAX_SAFE_INTEGER + 1],
  ];
  for (const [field, value] of badStates) {
    const state = { hp: 10, maxHp: 10, tempHp: 0, [field]: value };
    assert.throws(
      () => applyDamage(state, 1),
      (error: unknown) => error instanceof HpValidationError && error.field === field,
    );
    assert.throws(
      () => applyHealing(state, 1),
      (error: unknown) => error instanceof HpValidationError && error.field === field,
    );
  }
});

test('undo healing patches only HP and survives an unrelated notes edit', () => {
  const adjustment = applyHealing({ hp: 30, maxHp: 60, tempHp: 4 }, 10);
  const character = {
    ...adjustment.after,
    notes: { general: 'the player edited notes after healing' },
    ac: 17,
  };
  const undo = undoHpAdjustment(adjustment, character);
  assert.deepEqual(undo, { hp: 30 });
  assert.equal(undo !== null && 'tempHp' in undo, false);
  assert.equal(undo !== null && 'maxHp' in undo, false);

  const reverted = { ...character, ...undo };
  assert.deepEqual(reverted, {
    hp: 30,
    maxHp: 60,
    tempHp: 4,
    notes: { general: 'the player edited notes after healing' },
    ac: 17,
  });
});

test('undo damage restores only the HP fields that changed', () => {
  const adjustment = applyDamage({ hp: 42, maxHp: 63, tempHp: 5 }, 12);
  const undo = undoHpAdjustment(adjustment, adjustment.after);
  assert.deepEqual(undo, { hp: 42, tempHp: 5 });
  assert.equal(undo !== null && 'maxHp' in undo, false);
});

test('undo is obsolete after an intervening HP, max HP or temp HP edit', () => {
  const adjustment = applyDamage({ hp: 42, maxHp: 63, tempHp: 5 }, 12);
  for (const current of [
    { ...adjustment.after, hp: 36 },
    { ...adjustment.after, maxHp: 64 },
    { ...adjustment.after, tempHp: 1 },
  ]) {
    assert.equal(undoHpAdjustment(adjustment, current), null);
  }
});

test('undo rejects invalid current state and no-op adjustments', () => {
  const noop = applyHealing({ hp: 63, maxHp: 63, tempHp: 0 }, 10);
  assert.equal(undoHpAdjustment(noop, noop.after), null);

  const adjustment = applyDamage({ hp: 10, maxHp: 10, tempHp: 0 }, 1);
  assert.throws(
    () => undoHpAdjustment(adjustment, { hp: -1, maxHp: 10, tempHp: 0 }),
    (error: unknown) => error instanceof HpValidationError && error.field === 'hp',
  );
});

test('patch is a plain partial object usable by a character update', () => {
  const adjustment = applyDamage({ hp: 42, maxHp: 63, tempHp: 5 }, 12);
  const patch: HpPatch = adjustment.patch;
  assert.deepEqual(Object.keys(patch).sort(), ['hp', 'tempHp']);
});

console.log(`\n${passed}/${passed + failed} combat checks passed`);
if (failed > 0) process.exitCode = 1;
