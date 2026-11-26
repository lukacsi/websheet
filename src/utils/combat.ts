/**
 * Pure HP damage/healing/undo transitions.
 *
 * No React, storage or character-wide state lives here: callers spread the
 * returned `patch` over a character and keep the adjustment as the undo token.
 * Undo is deliberately narrow and becomes obsolete as soon as any HP field
 * (hp, maxHp, tempHp) differs from the adjustment's `after` snapshot.
 */

export interface HpState {
  hp: number;
  maxHp: number;
  tempHp: number;
}

/** Only the HP fields changed by an adjustment; safe to spread over a character. */
export type HpPatch = Partial<HpState>;

export type HpAdjustmentKind = 'damage' | 'healing';

export interface HpAdjustment {
  kind: HpAdjustmentKind;
  /** Amount requested by the player. */
  requested: number;
  /** HP points actually lost (damage) or restored (healing). */
  actualHP: number;
  /** Signed temp HP change; damage is negative, healing is always 0. */
  tempDelta: number;
  before: HpState;
  after: HpState;
  patch: HpPatch;
}

export type HpValidationField = keyof HpState | 'amount';

export class HpValidationError extends RangeError {
  readonly field: HpValidationField;

  constructor(field: HpValidationField, message: string) {
    super(message);
    this.name = 'HpValidationError';
    this.field = field;
  }
}

function assertHpField(field: keyof HpState, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new HpValidationError(
      field,
      `${field} must be a non-negative safe integer, got ${String(value)}`,
    );
  }
}

function assertHpState(state: HpState): void {
  assertHpField('hp', state.hp);
  assertHpField('maxHp', state.maxHp);
  assertHpField('tempHp', state.tempHp);
}

function assertAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new HpValidationError(
      'amount',
      `amount must be a non-negative safe integer, got ${String(amount)}`,
    );
  }
}

function snapshot(state: HpState): HpState {
  return { hp: state.hp, maxHp: state.maxHp, tempHp: state.tempHp };
}

function adjustment(
  kind: HpAdjustmentKind,
  requested: number,
  before: HpState,
  after: HpState,
  actualHP: number,
  tempDelta: number,
): HpAdjustment {
  const patch: HpPatch = {};
  if (after.hp !== before.hp) patch.hp = after.hp;
  if (after.tempHp !== before.tempHp) patch.tempHp = after.tempHp;
  return { kind, requested, actualHP, tempDelta, before, after, patch };
}

/** Temp HP absorbs damage first, then HP floors at 0. */
export function applyDamage(state: HpState, amount: number): HpAdjustment {
  assertHpState(state);
  assertAmount(amount);

  const before = snapshot(state);
  const absorbed = Math.min(before.tempHp, amount);
  const hpLost = Math.min(before.hp, amount - absorbed);
  const after: HpState = {
    hp: before.hp - hpLost,
    maxHp: before.maxHp,
    tempHp: before.tempHp - absorbed,
  };
  return adjustment('damage', amount, before, after, hpLost, absorbed === 0 ? 0 : -absorbed);
}

/** Healing caps at max HP, never restores temp HP and never lowers legacy hp > maxHp. */
export function applyHealing(state: HpState, amount: number): HpAdjustment {
  assertHpState(state);
  assertAmount(amount);

  const before = snapshot(state);
  const restored = before.hp >= before.maxHp
    ? 0
    : Math.min(amount, before.maxHp - before.hp);
  const after: HpState = {
    hp: before.hp + restored,
    maxHp: before.maxHp,
    tempHp: before.tempHp,
  };
  return adjustment('healing', amount, before, after, restored, 0);
}

/**
 * Returns a patch reverting exactly the fields changed by the adjustment, or
 * null when there is nothing to undo or the HP state moved on. Unrelated
 * character data (notes, resources, AC, ...) is never part of the patch.
 */
export function undoHpAdjustment(
  adjustment: HpAdjustment,
  current: HpState,
): HpPatch | null {
  assertHpState(current);

  const unchanged =
    current.hp === adjustment.after.hp &&
    current.maxHp === adjustment.after.maxHp &&
    current.tempHp === adjustment.after.tempHp;
  if (!unchanged) return null;

  const patch: HpPatch = {};
  if (adjustment.patch.hp !== undefined) patch.hp = adjustment.before.hp;
  if (adjustment.patch.tempHp !== undefined) patch.tempHp = adjustment.before.tempHp;
  return Object.keys(patch).length === 0 ? null : patch;
}
