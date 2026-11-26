/**
 * Deterministic multiclass domain regression checks (no UI, no network, no DB writes).
 *
 * Covers class-row validation, total level/PB, hit-dice pools, full/half/third/
 * artificer/Pact casting, label-driven Pact table parsing, source-level feature
 * unlocks, subclass short-name resolution, advisory prerequisites, gained
 * proficiencies, unarmored-defense selection, manual overrides and legacy
 * character round-trips.
 *
 * Run with: pnpm verify:multiclass
 */
import assert from 'node:assert/strict';
import type {
  AbilityScores,
  Character,
  Class,
  ClassFeature,
  Subclass,
} from '../src/types';
import {
  MulticlassValidationError,
  advisoryPrerequisites,
  analyzeMulticlass,
  applyHitDiceByDie,
  applyHitDicePerClass,
  applyMulticlassDerived,
  assignSpellOrigin,
  KNOWN_SUBCLASS_CASTERS,
  classRowKey,
  dedupeNonStackingFeatures,
  multiclassGainedProficiencies,
  parseMulticlassRequirement,
  parsePactTable,
  resolveUnarmoredDefense,
  selectClassFeatures,
  suggestUnarmoredAc,
} from '../src/utils/multiclass';
import { deserializeCharacter, serializeCharacter } from '../src/utils/character-import';

type Row = Character['classes'][number];
type Feature = ClassFeature;

let total = 0;
function check(label: string, fn: () => void) {
  total++;
  fn();
  console.log(`  ok ${label}`);
}

const CORE_ABILITIES: AbilityScores = { str: 13, dex: 13, con: 13, int: 16, wis: 14, cha: 13 };

/** Standard full-caster table (also the multiclass table). */
const FULL_SLOTS: number[][] = [
  [2, 0, 0, 0, 0, 0, 0, 0, 0],
  [3, 0, 0, 0, 0, 0, 0, 0, 0],
  [4, 2, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 2, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 1, 0, 0, 0, 0, 0],
  [4, 3, 3, 2, 0, 0, 0, 0, 0],
  [4, 3, 3, 3, 1, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

const PALADIN_CLASSIC_SLOTS: number[][] = [
  [0, 0, 0, 0, 0],
  [2, 0, 0, 0, 0],
  [3, 0, 0, 0, 0],
  [3, 0, 0, 0, 0],
  [4, 2, 0, 0, 0],
];
const PALADIN_ONE_SLOTS: number[][] = [
  [2, 0, 0, 0, 0],
  [2, 0, 0, 0, 0],
  [3, 0, 0, 0, 0],
  [3, 0, 0, 0, 0],
  [4, 2, 0, 0, 0],
];
const ARTIFICER_SLOTS = PALADIN_ONE_SLOTS;

function cat(
  name: string,
  edition: 'classic' | 'one',
  progression: Class['casterProgression'],
  opts: {
    id?: string;
    source?: string;
    hitDie?: number;
    castingAbility?: Class['spellcastingAbility'];
    slots?: number[][];
    cantrips?: number[];
    prepared?: number[];
    tableGroups?: unknown;
    multiclassing?: Class['multiclassing'];
  } = {},
): Class {
  return {
    id: opts.id ?? `${name.toLowerCase()}-${edition}`,
    name,
    source: opts.source ?? (edition === 'one' ? 'XPHB' : 'PHB'),
    edition,
    hitDie: opts.hitDie ?? 8,
    primaryAbility: [],
    savingThrows: [],
    spellcastingAbility: opts.castingAbility,
    casterProgression: progression,
    armorProficiencies: [],
    weaponProficiencies: [],
    toolProficiencies: [],
    skillChoices: { from: [], count: 0 },
    startingEquipment: [],
    classFeatures: [],
    subclassTitle: '',
    subclasses: [],
    multiclassing: opts.multiclassing,
    cantripProgression: opts.cantrips,
    preparedSpellsProgression: opts.prepared,
    spellSlotProgression: opts.slots,
    classTableGroups: opts.tableGroups as Class['classTableGroups'],
  };
}

function sub(
  name: string,
  shortName: string,
  className: string,
  edition: 'classic' | 'one',
  opts: { id?: string; source?: string; castingAbility?: Subclass['spellcastingAbility'] } = {},
): Subclass {
  return {
    id: opts.id ?? `${shortName.toLowerCase().replace(/\s+/g, '-')}-${edition}`,
    name,
    shortName,
    source: opts.source ?? (edition === 'one' ? 'XPHB' : 'PHB'),
    className,
    classSource: edition === 'one' ? 'XPHB' : 'PHB',
    edition,
    features: [],
    spellcastingAbility: opts.castingAbility,
  };
}

function feature(
  name: string,
  className: string,
  level: number,
  opts: {
    source?: string;
    classSource?: string;
    subclass?: string;
    isSubclassFeature?: boolean;
  } = {},
): Feature {
  return {
    id: `${className.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${level}`,
    name,
    source: opts.source ?? 'XPHB',
    className,
    classSource: opts.classSource ?? 'XPHB',
    level,
    entries: [],
    isSubclassFeature: opts.isSubclassFeature ?? false,
    subclassName: opts.subclass,
  };
}

function makeCharacter(
  classes: Row[],
  overrides: Partial<Character> = {},
): Character {
  return {
    name: 'Multiclass Test',
    edition: 'one',
    raceId: '',
    raceName: '',
    backgroundId: '',
    backgroundName: '',
    classes,
    abilities: { ...CORE_ABILITIES },
    hp: 42,
    maxHp: 55,
    tempHp: 2,
    ac: 17,
    speed: { walk: 30 },
    initiative: 2,
    proficiencyBonus: 3,
    deathSaves: { successes: 0, failures: 0 },
    hitDice: [],
    conditions: [],
    exhaustionLevel: 0,
    savingThrowProficiencies: ['dex', 'int'],
    skillProficiencies: [],
    skillExpertise: [],
    armorProficiencies: [],
    weaponProficiencies: [],
    toolProficiencies: [],
    languages: ['Common'],
    spellcastingAbility: 'int',
    spellSlots: { max: [], used: [] },
    spells: [],
    items: [],
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    attunementSlots: 3,
    attacks: [],
    actionUsed: false,
    bonusActionUsed: false,
    reactionUsed: false,
    movementUsed: 0,
    pinnedCombatFeatures: [],
    pinnedCombatSpells: [],
    featureIds: [],
    featureChoices: {},
    feats: [],
    resources: [],
    personalityTraits: '',
    ideals: '',
    bonds: '',
    flaws: '',
    appearance: { age: '', height: '', weight: '', eyes: '', skin: '', hair: '' },
    backstory: '',
    alliesAndOrganizations: '',
    additionalFeaturesAndTraits: '',
    level: 6,
    inspiration: false,
    notes: { entries: [], general: '' },
    ...overrides,
  };
}

function analyze(
  rows: Row[],
  classes: Class[],
  options: {
    subclasses?: Subclass[];
    features?: Feature[];
    abilities?: AbilityScores;
    edition?: 'classic' | 'one';
    spellSlots?: Character['spellSlots'];
    hitDice?: Character['hitDice'];
    level?: number;
  } = {},
) {
  return analyzeMulticlass(
    {
      edition: options.edition ?? 'one',
      classes: rows,
      abilities: options.abilities ?? CORE_ABILITIES,
      spellSlots: options.spellSlots,
      hitDice: options.hitDice,
      level: options.level,
    },
    { classes, subclasses: options.subclasses, features: options.features },
  );
}

const MONK = cat('Monk', 'classic', null, { hitDie: 8 });
const FIGHTER = cat('Fighter', 'one', null, {
  hitDie: 10,
  multiclassing: {
    requirements: { or: [{ str: 13 }, { dex: 13 }] },
    proficienciesGained: {
      armor: ['light', 'medium', 'shield'],
      weapons: ['simple', 'martial'],
    },
  },
});
const WIZARD = cat('Wizard', 'one', 'full', {
  hitDie: 6,
  castingAbility: 'int',
  slots: FULL_SLOTS,
  cantrips: [3, 3, 3],
  prepared: [4, 5, 6, 7, 9],
  multiclassing: { requirements: { int: 13 }, proficienciesGained: {} },
});
const WIZARD_CLASSIC = cat('Wizard', 'classic', 'full', {
  hitDie: 6,
  castingAbility: 'int',
  slots: FULL_SLOTS,
  cantrips: [3, 3, 3],
});
const CLERIC_ONE = cat('Cleric', 'one', 'full', {
  hitDie: 8,
  castingAbility: 'wis',
  slots: FULL_SLOTS,
  cantrips: [3, 3, 3],
  prepared: [4, 5, 6, 7, 9],
  multiclassing: { requirements: { wis: 13 }, proficienciesGained: {} },
});
const PALADIN_CLASSIC = cat('Paladin', 'classic', '1/2', {
  hitDie: 10,
  castingAbility: 'cha',
  slots: PALADIN_CLASSIC_SLOTS,
  multiclassing: {
    requirements: { str: 13, cha: 13 },
    proficienciesGained: { armor: ['light', 'medium', 'shield'], weapons: ['simple', 'martial'] },
  },
});
const PALADIN_ONE = cat('Paladin', 'one', 'artificer', {
  hitDie: 10,
  castingAbility: 'cha',
  slots: PALADIN_ONE_SLOTS,
  prepared: [2, 3, 4],
  multiclassing: { requirements: { str: 13, cha: 13 }, proficienciesGained: {} },
});
const RANGER_CLASSIC = cat('Ranger', 'classic', '1/2', {
  hitDie: 10,
  castingAbility: 'wis',
  slots: PALADIN_CLASSIC_SLOTS,
});
const RANGER_ONE = cat('Ranger', 'one', 'artificer', {
  hitDie: 10,
  castingAbility: 'wis',
  slots: PALADIN_ONE_SLOTS,
  prepared: [2, 3, 4],
});
const SORCERER_CLASSIC = cat('Sorcerer', 'classic', 'full', {
  hitDie: 6,
  castingAbility: 'cha',
  slots: FULL_SLOTS,
  cantrips: [4, 4, 4],
});
const SORCERER_ONE = cat('Sorcerer', 'one', 'full', {
  hitDie: 6,
  castingAbility: 'cha',
  slots: FULL_SLOTS,
  cantrips: [4, 4, 4],
});
const ARTIFICER_CLASSIC = cat('Artificer', 'classic', 'artificer', {
  hitDie: 8,
  castingAbility: 'int',
  slots: ARTIFICER_SLOTS,
  cantrips: [2, 2, 2],
});
const ROGUE = cat('Rogue', 'one', null, { hitDie: 8 });
const BARBARIAN = cat('Barbarian', 'classic', null, { hitDie: 12 });

const row = (classDef: Class, level: number, extra: Partial<Row> = {}): Row => ({
  classId: classDef.id!,
  className: classDef.name,
  classSource: classDef.source,
  level,
  ...extra,
});

/* ------------------------------------------------------------------ */
console.log('='.repeat(64));
console.log('multiclass domain checks');
console.log('='.repeat(64));

check('invalid class levels throw a typed validation error', () => {
  for (const level of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => analyze([{ ...row(MONK, 1), level }], [MONK]),
      (error: unknown) =>
        error instanceof MulticlassValidationError && error.field === 'level',
    );
  }
});

check('Monk6/Fighter1: total 7, PB 3, 6d8 + 1d10 hit dice', () => {
  const rows = [row(MONK, 6), row(FIGHTER, 1)];
  const result = analyze(rows, [MONK, FIGHTER]);
  assert.equal(result.totalLevel, 7);
  assert.equal(result.proficiencyBonus, 3);
  assert.deepEqual(result.hitDice.byDie, [
    { die: 8, total: 6, used: 0 },
    { die: 10, total: 1, used: 0 },
  ]);
  assert.equal(result.hitDice.perClass.length, 2);
  assert.equal(result.hitDice.perClass[1].classKey, classRowKey(rows[1]));
});

check('feature selection uses each class OWN level and the subclass shortName', () => {
  const subclass = sub('Warrior of Shadow', 'Shadow', 'Monk', 'one', { id: 'shadow-id' });
  const rows = [
    row(MONK, 6, {
      classSource: 'XPHB',
      subclassId: subclass.id,
      subclassName: 'Warrior of Shadow',
    }),
    row(FIGHTER, 1),
  ];
  const features = [
    feature('Martial Arts', 'Monk', 1, { classSource: 'XPHB' }),
    feature('Ki', 'Monk', 2, { classSource: 'XPHB' }),
    feature('Perfect Soul', 'Monk', 7, { classSource: 'XPHB' }),
    feature('Shadow Arts', 'Monk', 3, {
      classSource: 'XPHB',
      subclass: 'Shadow',
      isSubclassFeature: true,
    }),
    feature('Second Wind', 'Fighter', 1),
  ];
  const selection = selectClassFeatures(rows, features, [subclass]);
  assert.equal(selection.byClass.length, 2);
  assert.deepEqual(
    selection.byClass[0].baseFeatures.map((f) => f.name),
    ['Martial Arts', 'Ki'],
  );
  assert.equal(selection.byClass[0].baseFeatures.some((f) => f.level === 7), false);
  assert.deepEqual(selection.byClass[0].subclassFeatures.map((f) => f.name), ['Shadow Arts']);
  assert.equal(selection.byClass[0].subclassFetch?.subclassShortName, 'Shadow');
  assert.equal(selection.byClass[0].subclassFetch?.className, 'Monk');
  assert.equal(selection.byClass[1].baseFeatures[0].name, 'Second Wind');
  assert.equal(selection.all.some((f) => f.name === 'Perfect Soul'), false);
});

check('non-stacking summary only annotates Extra Attack and Unarmored Defense', () => {
  const features = [
    feature('Extra Attack', 'Fighter', 5),
    feature('Extra Attack', 'Barbarian', 5, { classSource: 'PHB' }),
    feature('Unarmored Defense', 'Barbarian', 1, { classSource: 'PHB' }),
    feature('Unarmored Defense', 'Monk', 1),
  ];
  const result = dedupeNonStackingFeatures(features);
  assert.equal(result.kept.length, 2);
  assert.equal(result.suppressed.length, 2);
  assert.deepEqual(result.kept.map((f) => f.name), ['Extra Attack', 'Unarmored Defense']);
});

check('feature view retains every earned Extra Attack description and level', () => {
  const bladesinger = sub('Bladesinger', 'Bladesinger', 'Wizard', 'one', { id: 'bladesinger' });
  const rows = [
    row(FIGHTER, 11),
    row(WIZARD, 6, { subclassId: bladesinger.id, subclassName: bladesinger.shortName }),
    row(BARBARIAN, 5),
  ];
  const fighter5 = feature('Extra Attack', 'Fighter', 5);
  const fighter11 = feature('Extra Attack (2)', 'Fighter', 11);
  const bladesingerExtra = {
    ...feature('Extra Attack', 'Wizard', 6, {
      subclass: 'Bladesinger',
      isSubclassFeature: true,
    }),
    entries: ['You can attack twice, and one attack can be a cantrip.'],
  };
  const barbarian5 = feature('Extra Attack', 'Barbarian', 5, { classSource: 'PHB' });
  const selection = selectClassFeatures(
    rows,
    [fighter5, fighter11, bladesingerExtra, barbarian5],
    [bladesinger],
  );
  assert.deepEqual(
    selection.all.map((entry) => `${entry.className}:${entry.name}:${entry.level}`),
    [
      'Fighter:Extra Attack:5',
      'Fighter:Extra Attack (2):11',
      'Wizard:Extra Attack:6',
      'Barbarian:Extra Attack:5',
    ],
  );
  assert.equal(selection.byClass[0].baseFeatures.length, 2);
  assert.deepEqual(selection.groupByLevel[5].map((entry) => entry.className), ['Fighter', 'Barbarian']);
  assert.deepEqual(selection.groupByLevel[11].map((entry) => entry.name), ['Extra Attack (2)']);
  assert.deepEqual(selection.groupByLevel[6].map((entry) => entry.entries), [
    ['You can attack twice, and one attack can be a cantrip.'],
  ]);
  assert.equal(selection.suppressed.length, 3);
  assert.equal(
    selection.all.some((entry) => entry.name === 'Extra Attack' && entry.className === 'Wizard'),
    true,
  );
});

check('Wizard3/Cleric2: two spellcasting classes share caster level 5', () => {
  const result = analyze(
    [row(WIZARD, 3), row(CLERIC_ONE, 2)],
    [WIZARD, CLERIC_ONE],
  );
  assert.equal(result.spellcasting.shared.mode, 'multiclass-table');
  assert.equal(result.spellcasting.shared.casterLevel, 5);
  assert.deepEqual(result.spellcasting.shared.max, [4, 3, 2]);
  assert.equal(result.spellcasting.shared.totalSlots, 9);
});

check('Paladin3/Ranger1 classic: Ranger has not gained Spellcasting, so Paladin own table applies', () => {
  const result = analyze(
    [row(PALADIN_CLASSIC, 3), row(RANGER_CLASSIC, 1)],
    [PALADIN_CLASSIC, RANGER_CLASSIC],
    { edition: 'classic' },
  );
  assert.equal(result.classProfiles[0].castingActive, true);
  assert.equal(result.classProfiles[1].castingActive, false);
  assert.equal(result.spellcasting.shared.mode, 'single-class-table');
  assert.equal(result.spellcasting.shared.casterLevel, 3);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
  assert.equal(result.spellcasting.shared.contributions.length, 1);
  assert.equal(result.spellcasting.shared.contributions[0].className, 'Paladin');
});

check('third-caster subclass is inactive before class level 3 unless overridden', () => {
  const ek = sub('Eldritch Knight', 'Eldritch Knight', 'Fighter', 'one', { id: 'ek-early' });
  const rows = [
    row(FIGHTER, 2, { subclassId: ek.id, subclassName: ek.name }),
    row(PALADIN_CLASSIC, 3),
  ];
  const inactive = analyze(rows, [FIGHTER, PALADIN_CLASSIC], {
    subclasses: [ek],
    edition: 'classic',
  });
  assert.equal(inactive.classProfiles[0].castingActive, false);
  assert.equal(inactive.spellcasting.shared.mode, 'single-class-table');
  assert.equal(inactive.spellcasting.shared.contributions.length, 1);
  assert.deepEqual(inactive.spellcasting.shared.max, [3]);

  const overridden = analyze(
    [
      row(FIGHTER, 2, {
        subclassId: ek.id,
        subclassName: ek.name,
        overrides: { spellcasting: { casterProgression: '1/3', castingAbility: 'int' } },
      }),
      row(PALADIN_CLASSIC, 3),
    ],
    [FIGHTER, PALADIN_CLASSIC],
    { subclasses: [ek], edition: 'classic' },
  );
  assert.equal(overridden.classProfiles[0].castingActive, true);
  assert.equal(overridden.spellcasting.shared.mode, 'multiclass-table');
  assert.equal(overridden.spellcasting.shared.contributions.length, 2);
  assert.deepEqual(overridden.spellcasting.shared.max, [2]);
});

check('active caster with an unavailable class table is still counted', () => {
  const paladinNoTable = cat('Paladin', 'classic', '1/2', {
    hitDie: 10,
    castingAbility: 'cha',
  });
  const result = analyze(
    [row(paladinNoTable, 3), row(WIZARD_CLASSIC, 1)],
    [paladinNoTable, WIZARD_CLASSIC],
    { edition: 'classic' },
  );
  assert.equal(result.classProfiles[0].castingActive, true);
  assert.equal(result.spellcasting.shared.mode, 'multiclass-table');
  assert.equal(result.spellcasting.shared.contributions.length, 2);
  assert.equal(result.spellcasting.shared.casterLevel, 2);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
  assert.equal(
    result.warnings.some((warning) => warning.includes('no classic half-caster slot table')),
    true,
  );
});

check('Paladin3/Sorcerer3: classic half rounds down, 2024 rounds up', () => {
  const classic = analyze(
    [
      row(PALADIN_CLASSIC, 3),
      row(SORCERER_CLASSIC, 3),
    ],
    [PALADIN_CLASSIC, SORCERER_CLASSIC],
    { edition: 'classic' },
  );
  assert.equal(classic.spellcasting.shared.casterLevel, 4);
  assert.deepEqual(classic.spellcasting.shared.max, [4, 3]);

  const one = analyze(
    [
      row(PALADIN_ONE, 3),
      row(SORCERER_ONE, 3),
    ],
    [PALADIN_ONE, SORCERER_ONE],
    { edition: 'one' },
  );
  assert.equal(one.spellcasting.shared.casterLevel, 5);
  assert.deepEqual(one.spellcasting.shared.max, [4, 3, 2]);
});

check('Ranger1/Wizard1: classic combined floor gives 2 slots, 2024 round-up gives 3', () => {
  const classic = analyze(
    [
      row(RANGER_CLASSIC, 1),
      row(WIZARD_CLASSIC, 1),
    ],
    [RANGER_CLASSIC, WIZARD_CLASSIC],
    { edition: 'classic' },
  );
  assert.equal(classic.spellcasting.shared.mode, 'single-class-table');
  assert.equal(classic.spellcasting.shared.casterLevel, 1);
  assert.deepEqual(classic.spellcasting.shared.max, [2]);

  const one = analyze(
    [
      row(RANGER_ONE, 1),
      row(WIZARD, 1),
    ],
    [RANGER_ONE, WIZARD],
    { edition: 'one' },
  );
  assert.equal(one.spellcasting.shared.mode, 'multiclass-table');
  assert.equal(one.spellcasting.shared.casterLevel, 2);
  assert.deepEqual(one.spellcasting.shared.max, [3]);
});

check('Artificer1/Wizard1: round-up half contributes one caster level', () => {
  const result = analyze(
    [
      row(ARTIFICER_CLASSIC, 1),
      row(WIZARD_CLASSIC, 1),
    ],
    [ARTIFICER_CLASSIC, WIZARD_CLASSIC],
    { edition: 'classic' },
  );
  assert.equal(result.spellcasting.shared.casterLevel, 2);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
});

check('Paladin3/Fighter1: only one Spellcasting class uses own 3-slot table', () => {
  const result = analyze(
    [
      row(PALADIN_CLASSIC, 3),
      row(FIGHTER, 1),
    ],
    [PALADIN_CLASSIC, FIGHTER],
    { edition: 'classic' },
  );
  assert.equal(result.spellcasting.shared.mode, 'single-class-table');
  assert.equal(result.spellcasting.shared.casterLevel, 3);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
});

check('EK4 + noncaster: explicit third-caster profile gives own 3 slots', () => {
  const ek = sub('Eldritch Knight', 'Eldritch Knight', 'Fighter', 'one', {
    id: 'ek-one',
    castingAbility: 'int',
  });
  const rows = [row(FIGHTER, 4, { subclassId: ek.id, subclassName: ek.name })];
  const result = analyze(rows, [FIGHTER], { subclasses: [ek] });
  const profile = result.classProfiles[0];
  assert.equal(profile.progression, '1/3');
  assert.equal(profile.progressionSource, 'subclass');
  assert.equal(result.spellcasting.shared.mode, 'single-class-table');
  assert.equal(result.spellcasting.shared.casterLevel, 2);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
});

check('EK4/Arcane Trickster4: third casters floor individually then combine', () => {
  const ek = sub('Eldritch Knight', 'Eldritch Knight', 'Fighter', 'one', { id: 'ek-one' });
  const at = sub('Arcane Trickster', 'Arcane Trickster', 'Rogue', 'one', { id: 'at-one' });
  const result = analyze(
    [
      row(FIGHTER, 4, { subclassId: ek.id, subclassName: ek.shortName }),
      row(ROGUE, 4, { subclassId: at.id, subclassName: at.shortName }),
    ],
    [FIGHTER, ROGUE],
    { subclasses: [ek, at] },
  );
  assert.equal(result.spellcasting.shared.mode, 'multiclass-table');
  assert.equal(result.spellcasting.shared.casterLevel, 2);
  assert.deepEqual(result.spellcasting.shared.max, [3]);
});

check('unknown caster subclass warns and never guesses; manual override works', () => {
  const mystery = sub('Mystery Knight', 'Mystery Knight', 'Fighter', 'one', {
    id: 'mystery',
    castingAbility: 'int',
  });
  const base = analyze(
    [row(FIGHTER, 4, { subclassId: mystery.id, subclassName: mystery.name })],
    [FIGHTER],
    { subclasses: [mystery] },
  );
  assert.equal(base.classProfiles[0].progression, null);
  assert.equal(base.spellcasting.shared.mode, 'none');
  assert.equal(
    base.warnings.some((w) => w.toLowerCase().includes('no supported casting progression')),
    true,
  );

  const overridden = analyze(
    [
      row(FIGHTER, 4, {
        subclassId: mystery.id,
        subclassName: mystery.name,
        overrides: {
          spellcasting: { casterProgression: '1/3', castingAbility: 'int' },
        },
      }),
    ],
    [FIGHTER],
    { subclasses: [mystery] },
  );
  assert.equal(overridden.classProfiles[0].progressionSource, 'override');
  assert.deepEqual(overridden.spellcasting.shared.max, [3]);
});

const WARLOCK_CLASSIC_GROUPS = [
  {
    colLabels: [
      '{@filter Cantrips Known|spells|level=0|class=Warlock}',
      '{@filter Spells Known|spells|class=Warlock}',
      'Spell Slots',
      'Slot Level',
      '{@filter Invocations Known|optionalfeatures|feature type=ei}',
    ],
    rows: [
      [2, 2, 1, '{@filter 1st|spells|level=1|class=Warlock}', 0],
      [2, 3, 2, '{@filter 1st|spells|level=1|class=Warlock}', 2],
      [2, 4, 2, '{@filter 2nd|spells|level=2|class=Warlock}', 2],
      [3, 5, 2, '{@filter 2nd|spells|level=2|class=Warlock}', 2],
      [3, 6, 2, '{@filter 3rd|spells|level=3|class=Warlock}', 3],
      [3, 7, 2, '{@filter 3rd|spells|level=3|class=Warlock}', 3],
      [3, 8, 2, '{@filter 4th|spells|level=4|class=Warlock}', 4],
      [3, 9, 2, '{@filter 4th|spells|level=4|class=Warlock}', 4],
      [3, 10, 2, '{@filter 5th|spells|level=5|class=Warlock}', 5],
      [4, 10, 2, '{@filter 5th|spells|level=5|class=Warlock}', 5],
      [4, 11, 3, '{@filter 5th|spells|level=5|class=Warlock}', 5],
    ],
  },
];
const WARLOCK_ONE_GROUPS = [
  {
    colLabels: [
      '{@filter Invocations|optionalfeatures|feature type=ei}',
      '{@filter Cantrips|spells|level=0|class=Warlock}',
      '{@filter Prepared Spells|spells|level=!0|class=Warlock}',
      'Spell Slots',
      'Slot Level',
    ],
    rows: [
      [1, 2, 2, 1, 1],
      [3, 2, 3, 2, 1],
      [3, 2, 4, 2, 2],
      [3, 3, 5, 2, 2],
      [5, 3, 6, 2, 3],
      [5, 3, 7, 2, 3],
      [6, 3, 8, 2, 4],
      [6, 3, 9, 2, 4],
      [7, 3, 10, 2, 5],
      [7, 4, 10, 2, 5],
      [7, 4, 11, 3, 5],
    ],
  },
];
const WARLOCK_CLASSIC = cat('Warlock', 'classic', 'pact', {
  hitDie: 8,
  castingAbility: 'cha',
  cantrips: [2, 2, 2, 3],
  tableGroups: WARLOCK_CLASSIC_GROUPS,
});
const WARLOCK_ONE = cat('Warlock', 'one', 'pact', {
  hitDie: 8,
  castingAbility: 'cha',
  cantrips: [2, 2, 2, 3],
  prepared: [2, 3, 4, 5],
  tableGroups: WARLOCK_ONE_GROUPS,
});

check('Pact table parses both catalog label variants by label', () => {
  const classic = parsePactTable(WARLOCK_CLASSIC);
  assert.ok(classic);
  assert.equal(classic.cantripsByLevel[0], 2);
  assert.equal(classic.knownOrPreparedByLevel[1], 3);
  assert.equal(classic.slotsByLevel[1], 2);
  assert.equal(classic.slotLevelByLevel[1], 1);
  assert.equal(classic.invocationsByLevel[1], 2);
  assert.equal(classic.slotsByLevel[10], 3);
  assert.equal(classic.slotLevelByLevel[10], 5);

  const one = parsePactTable(WARLOCK_ONE);
  assert.ok(one);
  assert.equal(one.invocationsByLevel[0], 1);
  assert.equal(one.cantripsByLevel[0], 2);
  assert.equal(one.knownOrPreparedByLevel[4], 6);
  assert.equal(one.slotsByLevel[4], 2);
  assert.equal(one.slotLevelByLevel[4], 3);
  assert.equal(one.slotLevelByLevel[10], 5);
});

check('Pact parser is label-driven, not tied to fixed column indexes', () => {
  const reordered = [
    {
      colLabels: [
        'Slot Level',
        '{@filter Invocations|optionalfeatures|feature type=ei}',
        'Spell Slots',
        '{@filter Cantrips|spells|level=0|class=Warlock}',
        '{@filter Prepared Spells|spells|level=!0|class=Warlock}',
      ],
      rows: WARLOCK_ONE_GROUPS[0].rows.map((r) => [r[4], r[0], r[3], r[1], r[2]]),
    },
  ];
  const parsed = parsePactTable(cat('Warlock', 'one', 'pact', { tableGroups: reordered }));
  assert.ok(parsed);
  assert.deepEqual(parsed.slotsByLevel, parsePactTable(WARLOCK_ONE)!.slotsByLevel);
  assert.deepEqual(parsed.slotLevelByLevel, parsePactTable(WARLOCK_ONE)!.slotLevelByLevel);
  assert.deepEqual(
    parsed.knownOrPreparedByLevel,
    parsePactTable(WARLOCK_ONE)!.knownOrPreparedByLevel,
  );
});

check('Warlock2/Wizard3: Wizard-only shared table plus a separate 2-slot Pact pool', () => {
  const rows = [row(WARLOCK_ONE, 2), row(WIZARD, 3)];
  const result = analyze(rows, [WARLOCK_ONE, WIZARD]);
  assert.equal(result.spellcasting.shared.mode, 'single-class-table');
  assert.equal(result.spellcasting.shared.casterLevel, 3);
  assert.deepEqual(result.spellcasting.shared.max, [4, 2]);
  assert.equal(result.spellcasting.shared.contributions.length, 1);
  assert.equal(result.spellcasting.shared.contributions[0].progression, 'full');
  assert.equal(result.spellcasting.pactPools.length, 1);
  assert.equal(result.spellcasting.pactPools[0].slotCount, 2);
  assert.equal(result.spellcasting.pactPools[0].slotLevel, 1);
  assert.equal(result.spellcasting.pactPools[0].source, 'class-table');
});

check('distinct Pact pools are never combined', () => {
  const otherWarlock = cat('Warlock', 'one', 'pact', {
    id: 'homebrew-warlock',
    source: 'HB',
    tableGroups: WARLOCK_ONE_GROUPS,
  });
  const result = analyze(
    [row(WARLOCK_ONE, 2), row(otherWarlock, 1)],
    [WARLOCK_ONE, otherWarlock],
  );
  assert.equal(result.spellcasting.pactPools.length, 2);
  assert.deepEqual(
    result.spellcasting.pactPools.map((p) => p.classLevel),
    [2, 1],
  );
  assert.notEqual(
    classRowKey(row(WARLOCK_ONE, 2)),
    classRowKey(row(otherWarlock, 1)),
  );
  assert.equal(
    result.spellcasting.pactPools.some((p) => p.slotLevel > 5),
    false,
  );
});

check('Mystic Arcanum feature is not treated as a Pact slot', () => {
  const arcanum = feature('Mystic Arcanum', 'Warlock', 11);
  const result = analyze(
    [row(WARLOCK_ONE, 11)],
    [WARLOCK_ONE],
    { features: [arcanum] },
  );
  assert.equal(result.spellcasting.pactPools[0].slotLevel, 5);
  assert.equal(result.spellcasting.pactPools[0].slotCount, 3);
});

check('class DC/attack use total PB; own limits use own class level', () => {
  const result = analyze(
    [row(WIZARD, 3), row(CLERIC_ONE, 2)],
    [WIZARD, CLERIC_ONE],
    { abilities: { ...CORE_ABILITIES, int: 16, wis: 14 } },
  );
  assert.equal(result.proficiencyBonus, 3);
  const wizard = result.classProfiles[0];
  assert.equal(wizard.classLevel, 3);
  assert.equal(wizard.proficiencyBonus, 3);
  assert.equal(wizard.spellSaveDc, 14);
  assert.equal(wizard.spellAttackBonus, 6);
  assert.equal(wizard.dcSource, 'calculated');
  assert.equal(wizard.preparedSpells, 6);
  assert.equal(wizard.maxLearnableSpellLevel, 2);
  assert.deepEqual(wizard.ownSpellSlots, [4, 2]);

  const cleric = result.classProfiles[1];
  assert.equal(cleric.classLevel, 2);
  assert.equal(cleric.preparedSpells, 5);
  assert.equal(cleric.maxLearnableSpellLevel, 1);
  assert.equal(cleric.spellSaveDc, 13);
});

check('manual class DC/attack overrides stay explicit and strong', () => {
  const result = analyze(
    [row(WIZARD, 3, { overrides: { spellSaveDc: 20, spellAttackBonus: 9 } })],
    [WIZARD],
  );
  const profile = result.classProfiles[0];
  assert.equal(profile.spellSaveDc, 20);
  assert.equal(profile.spellAttackBonus, 9);
  assert.equal(profile.dcSource, 'manual');
});

check('advisory prerequisites support catalog AND/OR and 2024 fallbacks', () => {
  const fighter = advisoryPrerequisites(
    [row(FIGHTER, 1)],
    [FIGHTER],
    { ...CORE_ABILITIES, str: 8, dex: 13 },
  )[0];
  assert.equal(fighter.satisfied, true);
  assert.equal(fighter.source, 'catalog');
  assert.equal(fighter.summary, 'STR 13 or DEX 13');

  const monk = cat('Monk', 'classic', null, {
    multiclassing: { requirements: { dex: 13, wis: 13 }, proficienciesGained: {} },
  });
  const monkResult = advisoryPrerequisites(
    [row(monk, 1)],
    [monk],
    { ...CORE_ABILITIES, dex: 13, wis: 12 },
  )[0];
  assert.equal(monkResult.satisfied, false);
  assert.deepEqual(monkResult.missing, ['wis']);
  assert.equal(monkResult.summary, 'DEX 13 and WIS 13');

  const fighterOneNoMeta = cat('Fighter', 'one', null);
  const fallback = advisoryPrerequisites(
    [row(fighterOneNoMeta, 1)],
    [fighterOneNoMeta],
    { ...CORE_ABILITIES, str: 8, dex: 14 },
  )[0];
  assert.equal(fallback.source, 'advisory-fallback');
  assert.equal(fallback.satisfied, true);
  assert.equal(fallback.summary, 'STR 13 or DEX 13');
});

check('every core 2024 class without catalog requirements gets a fallback', () => {
  const expectations: Array<[string, AbilityScores, boolean, string]> = [
    ['Barbarian', { ...CORE_ABILITIES, str: 12 }, false, 'STR 13'],
    ['Bard', { ...CORE_ABILITIES, cha: 14 }, true, 'CHA 13'],
    ['Cleric', { ...CORE_ABILITIES, wis: 14 }, true, 'WIS 13'],
    ['Druid', { ...CORE_ABILITIES, wis: 12 }, false, 'WIS 13'],
    ['Fighter', { ...CORE_ABILITIES, str: 8, dex: 13 }, true, 'STR 13 or DEX 13'],
    ['Monk', { ...CORE_ABILITIES, dex: 13, wis: 12 }, false, 'DEX 13 and WIS 13'],
    ['Paladin', { ...CORE_ABILITIES, str: 13, cha: 12 }, false, 'STR 13 and CHA 13'],
    ['Ranger', { ...CORE_ABILITIES, dex: 14, wis: 13 }, true, 'DEX 13 and WIS 13'],
    ['Rogue', { ...CORE_ABILITIES, dex: 12 }, false, 'DEX 13'],
    ['Sorcerer', { ...CORE_ABILITIES, cha: 14 }, true, 'CHA 13'],
    ['Warlock', { ...CORE_ABILITIES, cha: 12 }, false, 'CHA 13'],
    ['Wizard', { ...CORE_ABILITIES, int: 14 }, true, 'INT 13'],
    ['Artificer', { ...CORE_ABILITIES, int: 14 }, true, 'INT 13'],
  ];
  for (const [name, abilities, satisfied, summary] of expectations) {
    const classDef = cat(name, 'one', null);
    const result = advisoryPrerequisites([row(classDef, 1)], [classDef], abilities)[0];
    assert.equal(result.source, 'advisory-fallback', name);
    assert.equal(result.satisfied, satisfied, name);
    assert.equal(result.summary, summary, name);
  }
});

check('requirements parser narrows AND/OR shapes and ignores unknown cells', () => {
  assert.deepEqual(parseMulticlassRequirement({ dex: 13, wis: 13 }).requirement, {
    kind: 'all',
    children: [
      { kind: 'ability', ability: 'dex', minimum: 13 },
      { kind: 'ability', ability: 'wis', minimum: 13 },
    ],
  });
  assert.deepEqual(parseMulticlassRequirement({ or: [{ dex: 13, str: 13 }] }).requirement, {
    kind: 'any',
    children: [
      { kind: 'ability', ability: 'str', minimum: 13 },
      { kind: 'ability', ability: 'dex', minimum: 13 },
    ],
  });
  assert.equal(parseMulticlassRequirement({}).requirement, null);
});

check('gained proficiencies exclude starting saves and are not replacements', () => {
  const result = multiclassGainedProficiencies([row(ROGUE, 1), row(FIGHTER, 2)], [ROGUE, FIGHTER]);
  assert.equal(result.startingSavingThrowsPreserved, true);
  assert.equal(result.gained.length, 1);
  assert.equal(result.gained[0].className, 'Fighter');
  assert.deepEqual(result.gained[0].armor, ['light', 'medium', 'shield']);
  assert.deepEqual(result.gained[0].weapons, ['simple', 'martial']);
  assert.equal('savingThrows' in result.gained[0], false);

  const firstOnly = multiclassGainedProficiencies([row(FIGHTER, 2)], [FIGHTER]);
  assert.equal(firstOnly.gained.length, 0);
});

check('Unarmored Defense: first acquired class wins, Monk denies shields', () => {
  const barbFirst = resolveUnarmoredDefense([
    row(BARBARIAN, 1),
    row(MONK, 1),
  ]);
  assert.deepEqual(barbFirst, {
    rowId: classRowKey(row(BARBARIAN, 1)),
    className: 'Barbarian',
    ability: 'con',
    allowsShield: true,
  });

  const monkFirst = resolveUnarmoredDefense([row(MONK, 1), row(BARBARIAN, 1)]);
  assert.equal(monkFirst?.className, 'Monk');
  assert.equal(monkFirst?.ability, 'wis');
  assert.equal(monkFirst?.allowsShield, false);

  const manual = suggestUnarmoredAc({
    abilities: { ...CORE_ABILITIES, dex: 16, wis: 14, con: 12 },
    manualAc: 18,
    defense: monkFirst,
    shield: true,
  });
  assert.equal(manual.ac, 18);
  assert.equal(manual.source, 'manual');

  const suggested = suggestUnarmoredAc({
    abilities: { ...CORE_ABILITIES, dex: 16, wis: 14, con: 12 },
    defense: monkFirst,
    shield: true,
  });
  assert.equal(suggested.ac, 15);
  assert.equal(suggested.source, 'unarmored');
  assert.equal(
    suggested.warnings.some((w) => w.toLowerCase().includes('shield')),
    true,
  );
});

check('hit dice apply preserves usage and never touches manual HP', () => {
  const existing = [
    { die: 8, total: 7, used: 2 },
    { die: 6, total: 1, used: 1 },
  ];
  const applied = applyHitDiceByDie(existing, [
    { die: 8, total: 6, used: 0 },
    { die: 10, total: 1, used: 0 },
  ]);
  assert.deepEqual(applied, [
    { die: 8, total: 6, used: 2 },
    { die: 10, total: 1, used: 0 },
  ]);

  const character = makeCharacter([row(MONK, 6), row(FIGHTER, 1)], {
    hp: 42,
    maxHp: 55,
    hitDice: [{ die: 8, total: 7, used: 2 }],
  });
  const analysis = analyze(character.classes, [MONK, FIGHTER]);
  const { patch } = applyMulticlassDerived(character, analysis);
  assert.equal('resources' in patch, false);
  assert.equal('spells' in patch, false);
  assert.equal('level' in patch, false);
  const next = { ...character, ...patch };
  assert.equal(next.hp, 42);
  assert.equal(next.maxHp, 55);
  assert.deepEqual(next.hitDice, [
    { die: 8, total: 6, used: 2 },
    { die: 10, total: 1, used: 0 },
  ]);
});

check('down-then-up class edits do not regenerate spent slots or hit dice', () => {
  const upClasses = [row(WIZARD, 3), row(CLERIC_ONE, 2)];
  const character = makeCharacter(upClasses, {
    hp: 42,
    maxHp: 55,
    resources: [{ name: 'Focus', max: 3, used: 2, resetsOn: 'short' }],
    spellSlots: { max: [4, 3, 2], used: [4, 3, 2] },
    hitDice: [{ die: 6, total: 5, used: 5 }],
  });
  const initial = analyze(upClasses, [WIZARD, CLERIC_ONE]);
  const afterInitial = { ...character, ...applyMulticlassDerived(character, initial).patch };
  assert.deepEqual(afterInitial.spellSlots.used, [4, 3, 2]);

  const downClasses = [row(WIZARD, 1), row(CLERIC_ONE, 1)];
  const downCharacter = { ...afterInitial, classes: downClasses };
  const down = analyze(downClasses, [WIZARD, CLERIC_ONE]);
  const afterDown = { ...downCharacter, ...applyMulticlassDerived(downCharacter, down).patch };
  assert.deepEqual(afterDown.spellSlots.max, [3]);
  assert.deepEqual(afterDown.spellSlots.used, [4, 3, 2]);

  const reupCharacter = { ...afterDown, classes: upClasses };
  const reup = analyze(upClasses, [WIZARD, CLERIC_ONE]);
  const afterReup = { ...reupCharacter, ...applyMulticlassDerived(reupCharacter, reup).patch };
  assert.deepEqual(afterReup.spellSlots.max, [4, 3, 2]);
  assert.deepEqual(afterReup.spellSlots.used, [4, 3, 2]);
  assert.equal(afterReup.hp, 42);
  assert.equal(afterReup.maxHp, 55);
  assert.deepEqual(afterReup.resources, [{ name: 'Focus', max: 3, used: 2, resetsOn: 'short' }]);

  const monkUp = makeCharacter([row(MONK, 6), row(FIGHTER, 1)], {
    hitDice: [{ die: 8, total: 6, used: 5 }, { die: 10, total: 1, used: 1 }],
  });
  const monkUpResult = analyze(monkUp.classes, [MONK, FIGHTER]);
  const afterMonkUp = { ...monkUp, ...applyMulticlassDerived(monkUp, monkUpResult).patch };
  const monkDown = { ...afterMonkUp, classes: [row(MONK, 4), row(FIGHTER, 1)] };
  const monkDownResult = analyze(monkDown.classes, [MONK, FIGHTER]);
  const afterMonkDown = { ...monkDown, ...applyMulticlassDerived(monkDown, monkDownResult).patch };
  assert.deepEqual(afterMonkDown.hitDice, [
    { die: 8, total: 4, used: 5 },
    { die: 10, total: 1, used: 1 },
  ]);
  const monkReup = { ...afterMonkDown, classes: [row(MONK, 6), row(FIGHTER, 1)] };
  const monkReupResult = analyze(monkReup.classes, [MONK, FIGHTER]);
  const afterMonkReup = { ...monkReup, ...applyMulticlassDerived(monkReup, monkReupResult).patch };
  assert.deepEqual(afterMonkReup.hitDice, [
    { die: 8, total: 6, used: 5 },
    { die: 10, total: 1, used: 1 },
  ]);
});

check('per-class hit dice apply keeps classKey usage', () => {
  const applied = applyHitDicePerClass(
    [
      { die: 8, total: 6, used: 2, classKey: 'monk-row' },
      { die: 10, total: 1, used: 1, classKey: 'fighter-row' },
    ],
    [
      { rowId: 'fighter-row', classKey: 'fighter-row', className: 'Fighter', die: 10, total: 1, used: 0, warnings: [] },
      { rowId: 'monk-row', classKey: 'monk-row', className: 'Monk', die: 8, total: 6, used: 0, warnings: [] },
    ],
  );
  assert.deepEqual(applied, [
    { die: 10, total: 1, used: 1, classKey: 'fighter-row' },
    { die: 8, total: 6, used: 2, classKey: 'monk-row' },
  ]);
});

check('manual shared slots stay authoritative during explicit apply', () => {
  const character = makeCharacter([row(WIZARD, 3), row(CLERIC_ONE, 2)], {
    spellSlots: {
      max: [9, 9],
      used: [1, 0],
      manual: { max: [9, 9] },
    },
  });
  const analysis = analyze(character.classes, [WIZARD, CLERIC_ONE], {
    spellSlots: character.spellSlots,
  });
  assert.deepEqual(analysis.spellcasting.manual?.sharedMax, [9, 9]);
  const { patch, warnings } = applyMulticlassDerived(character, analysis);
  assert.deepEqual(patch.spellSlots?.max, [9, 9]);
  assert.deepEqual(patch.spellSlots?.used, [1, 0]);
  assert.equal(patch.spellSlots?.calculated?.mode, 'manual');
  assert.equal(warnings.some((w) => w.toLowerCase().includes('manual')), true);
});

check('manual Pact override is strong and preserved on apply', () => {
  const rows = [
    row(WARLOCK_ONE, 2, {
      overrides: { pact: { slots: 3, slotLevel: 2 } },
    }),
  ];
  const character = makeCharacter(rows, {
    spellSlots: {
      max: [],
      used: [],
      pact: { max: 3, used: 1, level: 2 },
      manual: { pact: { max: 3, level: 2 } },
    },
  });
  const analysis = analyze(rows, [WARLOCK_ONE], {
    spellSlots: character.spellSlots,
  });
  assert.deepEqual(analysis.spellcasting.manual?.pact, { max: 3, level: 2 });
  const pool = analysis.spellcasting.pactPools[0];
  assert.equal(pool.source, 'manual');
  assert.equal(pool.slotCount, 3);
  assert.equal(pool.slotLevel, 2);

  const { patch } = applyMulticlassDerived(character, analysis);
  assert.equal(patch.spellSlots?.pact?.max, 3);
  assert.equal(patch.spellSlots?.pact?.level, 2);
  assert.equal(patch.spellSlots?.pact?.used, 1);
});

check('Warlock-only keeps legacy shared slots and updates only the Pact pool', () => {
  const rows = [row(WARLOCK_ONE, 2)];
  const character = makeCharacter(rows, {
    spellSlots: { max: [1], used: [1] },
  });
  const analysis = analyze(rows, [WARLOCK_ONE]);
  const { patch } = applyMulticlassDerived(character, analysis);
  assert.deepEqual(patch.spellSlots?.max, [1]);
  assert.deepEqual(patch.spellSlots?.used, [1]);
  assert.equal(patch.spellSlots?.pact?.max, 2);
  assert.equal(patch.spellSlots?.pact?.level, 1);
});

check('removing a derived Warlock drops its stale Pact pool; manual/legacy pools survive', () => {
  const warlockCharacter = makeCharacter([row(WARLOCK_ONE, 2)], {
    spellSlots: { max: [], used: [] },
  });
  const warlockAnalysis = analyze(warlockCharacter.classes, [WARLOCK_ONE]);
  const afterWarlock = {
    ...warlockCharacter,
    ...applyMulticlassDerived(warlockCharacter, warlockAnalysis).patch,
  };
  assert.equal(afterWarlock.spellSlots.pact?.origin, 'derived');
  assert.equal(afterWarlock.spellSlots.pact?.classKey, classRowKey(row(WARLOCK_ONE, 2)));

  const removedCharacter = { ...afterWarlock, classes: [row(FIGHTER, 1)] };
  const removedAnalysis = analyze(removedCharacter.classes, [FIGHTER]);
  const removed = applyMulticlassDerived(removedCharacter, removedAnalysis);
  assert.equal(removed.patch.spellSlots?.pact, undefined);
  assert.equal(removed.patch.spellSlots?.pactPools, undefined);
  assert.equal(removed.warnings.some((warning) => warning.includes('Removed')), true);

  const legacyCharacter = makeCharacter([row(FIGHTER, 1)], {
    spellSlots: { max: [], used: [], pact: { max: 2, used: 1, level: 1 } },
  });
  const legacyAnalysis = analyze(legacyCharacter.classes, [FIGHTER]);
  const legacy = applyMulticlassDerived(legacyCharacter, legacyAnalysis);
  assert.equal(legacy.patch.spellSlots?.pact?.max, 2);
  assert.equal(legacy.patch.spellSlots?.pact?.used, 1);
  assert.equal(legacy.patch.spellSlots?.pact?.origin, 'legacy');
  assert.equal(legacy.warnings.some((warning) => warning.toLowerCase().includes('legacy')), true);

  const manualCharacter = makeCharacter([row(FIGHTER, 1)], {
    spellSlots: {
      max: [],
      used: [],
      pact: { max: 2, used: 1, level: 1, classKey: 'old-warlock' },
      manual: { pact: { max: 2, level: 1 } },
    },
  });
  const manualAnalysis = analyze(manualCharacter.classes, [FIGHTER]);
  const manual = applyMulticlassDerived(manualCharacter, manualAnalysis);
  assert.equal(manual.patch.spellSlots?.pact?.max, 2);
  assert.equal(manual.patch.spellSlots?.pact?.origin, 'manual');
  assert.equal(manual.warnings.some((warning) => warning.toLowerCase().includes('manual')), true);
});

check('known subclass casters carry no PocketBase IDs', () => {
  assert.equal(KNOWN_SUBCLASS_CASTERS.every((entry) => !('ids' in entry)), true);
});

check('total > 20 warns, clamps only the table lookup, and needs explicit force', () => {
  const result = analyze(
    [row(WIZARD, 12), row(CLERIC_ONE, 10)],
    [WIZARD, CLERIC_ONE],
  );
  assert.equal(result.totalLevel, 22);
  assert.equal(result.requiresManualSupport, true);
  assert.equal(result.spellcasting.shared.casterLevel, 22);
  assert.deepEqual(result.spellcasting.shared.max, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
  assert.equal(
    result.warnings.some((w) => w.includes('Total class levels (22) exceed 20')),
    true,
  );

  const character = makeCharacter([row(WIZARD, 12), row(CLERIC_ONE, 10)]);
  const unforced = applyMulticlassDerived(character, result);
  assert.equal(unforced.patch.spellSlots, undefined);
  assert.equal(unforced.skipped.some((s) => s.includes('manual support')), true);

  const forced = applyMulticlassDerived(character, result, { force: true });
  assert.deepEqual(forced.patch.spellSlots?.max, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
});

check('existing level 6 / class level 1 is never normalized', () => {
  const character = makeCharacter([row(FIGHTER, 1)], { level: 6 });
  const result = analyze([row(FIGHTER, 1)], [FIGHTER], { level: 6 });
  assert.equal(result.totalLevel, 1);
  assert.equal(result.proficiencyBonus, 2);
  assert.equal(result.levelMismatch?.characterLevel, 6);
  assert.equal(result.levelMismatch?.classLevelTotal, 1);
  assert.equal(
    result.warnings.some((w) => w.includes('no normalization applied')),
    true,
  );
  const { patch } = applyMulticlassDerived(character, result);
  assert.equal('level' in patch, false);
  assert.equal('proficiencyBonus' in patch, false);
});

check('legacy serialize round-trip preserves unassigned innate spells and custom payload', () => {
  const spells: Character['spells'] = [
    { spellId: '', name: 'Ki-Empowered Strikes', prepared: false, source: undefined },
    {
      spellId: '',
      name: 'Homebrew Spark',
      prepared: true,
      classKey: classRowKey(row(WIZARD, 1)),
      custom: {
        level: 1,
        school: 'V',
        castingTime: '1 action',
        range: '60 feet',
        components: 'V, S',
        duration: 'Instantaneous',
        description: 'A tiny custom spark.',
        ritual: false,
      },
    },
  ];
  const character = makeCharacter([row(MONK, 6), row(FIGHTER, 1)], {
    spells,
    hp: 42,
    maxHp: 55,
    hitDice: [{ die: 8, total: 7, used: 3 }],
    spellSlots: { max: [2], used: [1], pact: { max: 1, used: 0, level: 1 } },
  });
  const analysis = analyze(character.classes, [MONK, FIGHTER]);
  const { patch } = applyMulticlassDerived(character, analysis);
  assert.equal('resources' in patch, false);
  assert.equal('spells' in patch, false);
  assert.equal('level' in patch, false);
  const next = { ...character, ...patch };
  assert.equal(next.hp, 42);
  assert.equal(next.maxHp, 55);
  assert.deepEqual(next.spells, spells);

  const roundTrip = deserializeCharacter(
    JSON.parse(JSON.stringify(serializeCharacter(next))) as Record<string, unknown>,
  );
  assert.deepEqual(roundTrip.spells, JSON.parse(JSON.stringify(spells)));
  assert.equal(roundTrip.spells[0].classKey, undefined);
  assert.deepEqual(roundTrip.hitDice, [
    { die: 8, total: 6, used: 3 },
    { die: 10, total: 1, used: 0 },
  ]);
  assert.equal(roundTrip.hp, 42);
  assert.equal(roundTrip.maxHp, 55);
  const origin = assignSpellOrigin(spells[0], row(WIZARD, 1));
  assert.equal(origin.classKey, classRowKey(row(WIZARD, 1)));
  assert.equal(origin.source, undefined);
});

check('class row keys are stable and explicit rowId wins', () => {
  const base = row(WIZARD, 3);
  assert.equal(classRowKey(base), `${base.classId}::`);
  assert.equal(classRowKey({ ...base, rowId: 'slot-a' }), 'slot-a');
});

check('malformed Pact catalog cells fail closed without throwing', () => {
  const broken = cat('Warlock', 'one', 'pact', {
    tableGroups: [{ colLabels: ['Spell Slots', 'Slot Level'], rows: [['nope', { x: 1 }]] }],
  });
  const parsed = parsePactTable(broken);
  assert.equal(parsed, null);
  const result = analyze([row(broken, 2)], [broken]);
  assert.equal(result.spellcasting.pactPools[0].source, 'unavailable');
  assert.equal(result.spellcasting.pactPools[0].slotCount, 0);
  assert.equal(result.spellcasting.pactPools[0].warnings.length > 0, true);
});

check('actual-shaped blank Evoker/Life Domain metadata inherits Wizard INT and Cleric WIS', () => {
  const evoker = sub('Evoker', 'Evoker', 'Wizard', 'one', {
    id: 'evoker-blank',
    castingAbility: '',
  });
  const life = sub('Life Domain', 'Life', 'Cleric', 'one', {
    id: 'life-blank',
    castingAbility: '',
  });
  const result = analyze(
    [
      row(WIZARD, 3, { subclassId: evoker.id, subclassName: evoker.name }),
      row(CLERIC_ONE, 2, { subclassId: life.id, subclassName: life.name }),
    ],
    [WIZARD, CLERIC_ONE],
    {
      subclasses: [evoker, life],
      abilities: { ...CORE_ABILITIES, int: 17, wis: 13 },
    },
  );
  assert.equal(result.spellcasting.shared.casterLevel, 5);
  assert.deepEqual(result.spellcasting.shared.max, [4, 3, 2]);

  const wizard = result.classProfiles[0];
  assert.equal(wizard.castingAbility, 'int');
  assert.equal(wizard.dcSource, 'calculated');
  assert.equal(wizard.spellSaveDc, 14);
  assert.equal(wizard.spellAttackBonus, 6);
  assert.equal(wizard.maxLearnableSpellLevel, 2);
  assert.equal(wizard.preparedSpells, 6);

  const cleric = result.classProfiles[1];
  assert.equal(cleric.castingAbility, 'wis');
  assert.equal(cleric.dcSource, 'calculated');
  assert.equal(cleric.spellSaveDc, 12);
  assert.equal(cleric.spellAttackBonus, 4);
  assert.equal(cleric.maxLearnableSpellLevel, 1);
  assert.equal(cleric.preparedSpells, 5);
});

check('blank EK/AT subclass metadata falls back to the known INT third-caster default', () => {
  const ek = sub('Eldritch Knight', 'Eldritch Knight', 'Fighter', 'one', {
    id: 'ek-blank',
    castingAbility: '',
  });
  const at = sub('Arcane Trickster', 'Arcane Trickster', 'Rogue', 'one', {
    id: 'at-blank',
    castingAbility: '',
  });
  const result = analyze(
    [
      row(FIGHTER, 4, { subclassId: ek.id, subclassName: ek.name }),
      row(ROGUE, 3, { subclassId: at.id, subclassName: at.name }),
    ],
    [FIGHTER, ROGUE],
    { subclasses: [ek, at], abilities: { ...CORE_ABILITIES, int: 16 } },
  );
  for (const profile of result.classProfiles) {
    assert.equal(profile.progression, '1/3');
    assert.equal(profile.progressionSource, 'subclass');
    assert.equal(profile.castingAbility, 'int');
    assert.equal(profile.spellSaveDc, 14);
    assert.equal(profile.spellAttackBonus, 6);
  }
});

check('manual progression without ability inherits a valid parent/known ability; valid manual wins', () => {
  const evoker = sub('Evoker', 'Evoker', 'Wizard', 'one', {
    id: 'evoker-manual',
    castingAbility: '',
  });
  const inherited = analyze(
    [
      row(WIZARD, 3, {
        subclassId: evoker.id,
        subclassName: evoker.name,
        overrides: { spellcasting: { casterProgression: 'full' } },
      }),
    ],
    [WIZARD],
    { subclasses: [evoker], abilities: { ...CORE_ABILITIES, int: 17 } },
  );
  assert.equal(inherited.classProfiles[0].progressionSource, 'override');
  assert.equal(inherited.classProfiles[0].castingAbility, 'int');
  assert.equal(inherited.classProfiles[0].spellSaveDc, 13);
  assert.equal(inherited.classProfiles[0].spellAttackBonus, 5);

  const ek = sub('Eldritch Knight', 'Eldritch Knight', 'Fighter', 'one', {
    id: 'ek-manual',
    castingAbility: '',
  });
  const knownInherited = analyze(
    [
      row(FIGHTER, 4, {
        subclassId: ek.id,
        subclassName: ek.name,
        overrides: { spellcasting: { casterProgression: '1/3' } },
      }),
    ],
    [FIGHTER],
    { subclasses: [ek], abilities: { ...CORE_ABILITIES, int: 16 } },
  );
  assert.equal(knownInherited.classProfiles[0].progressionSource, 'override');
  assert.equal(knownInherited.classProfiles[0].castingAbility, 'int');

  const manual = analyze(
    [
      row(WIZARD, 3, {
        subclassId: evoker.id,
        subclassName: evoker.name,
        overrides: { spellcasting: { casterProgression: 'full', castingAbility: 'wis' } },
      }),
    ],
    [WIZARD],
    { subclasses: [evoker], abilities: { ...CORE_ABILITIES, int: 17, wis: 13 } },
  );
  assert.equal(manual.classProfiles[0].castingAbility, 'wis');
  assert.equal(manual.classProfiles[0].spellSaveDc, 11);
  assert.equal(manual.classProfiles[0].spellAttackBonus, 3);

  const direct = analyze(
    [
      row(WIZARD, 3, {
        subclassId: evoker.id,
        subclassName: evoker.name,
        overrides: { castingAbility: 'cha', spellcasting: { casterProgression: 'full' } },
      }),
    ],
    [WIZARD],
    { subclasses: [evoker], abilities: { ...CORE_ABILITIES, int: 17, cha: 13 } },
  );
  assert.equal(direct.classProfiles[0].castingAbility, 'cha');
  assert.equal(direct.classProfiles[0].spellSaveDc, 11);
  assert.equal(direct.classProfiles[0].spellAttackBonus, 3);
});

check('blank, null and invalid optional subclass metadata never shadow a valid parent', () => {
  for (const metadata of ['', null, 'not-an-ability'] as const) {
    const subclass = sub('Evoker', 'Evoker', 'Wizard', 'one', {
      id: `evoker-${metadata ?? 'null'}`,
      castingAbility: metadata,
    });
    const result = analyze(
      [row(WIZARD, 3, { subclassId: subclass.id, subclassName: subclass.name })],
      [WIZARD],
      { subclasses: [subclass], abilities: { ...CORE_ABILITIES, int: 17 } },
    );
    assert.equal(result.classProfiles[0].castingAbility, 'int');
    assert.equal(result.classProfiles[0].spellSaveDc, 13);
  }

  const blank = sub('Mystery Knight', 'Mystery Knight', 'Fighter', 'one', {
    id: 'mystery-no-parent',
    castingAbility: null,
  });
  const result = analyze(
    [row(FIGHTER, 4, { subclassId: blank.id, subclassName: blank.name })],
    [FIGHTER],
    { subclasses: [blank] },
  );
  assert.equal(result.classProfiles[0].progression, null);
  assert.equal(result.classProfiles[0].castingAbility, undefined);
  assert.equal(result.classProfiles[0].spellSaveDc, undefined);
  assert.equal(result.classProfiles[0].dcSource, 'unavailable');
});

check('unknown custom subclass still warns and never gains an ability from blank metadata', () => {
  const mystery = sub('Mystery Knight', 'Mystery Knight', 'Fighter', 'one', {
    id: 'mystery-valid',
    castingAbility: 'int',
  });
  const base = analyze(
    [row(FIGHTER, 4, { subclassId: mystery.id, subclassName: mystery.name })],
    [FIGHTER],
    { subclasses: [mystery] },
  );
  assert.equal(base.classProfiles[0].progression, null);
  assert.equal(base.classProfiles[0].castingAbility, 'int');
  assert.equal(
    base.warnings.some((warning) => warning.includes('no supported casting progression')),
    true,
  );

  const blankMystery = sub('Mystery Knight', 'Mystery Knight', 'Fighter', 'one', {
    id: 'mystery-blank',
    castingAbility: '',
  });
  const blank = analyze(
    [row(FIGHTER, 4, { subclassId: blankMystery.id, subclassName: blankMystery.name })],
    [FIGHTER],
    { subclasses: [blankMystery] },
  );
  assert.equal(blank.classProfiles[0].progression, null);
  assert.equal(blank.classProfiles[0].castingAbility, undefined);

  const overridden = analyze(
    [
      row(FIGHTER, 4, {
        subclassId: blankMystery.id,
        subclassName: blankMystery.name,
        overrides: { spellcasting: { casterProgression: '1/3', castingAbility: 'int' } },
      }),
    ],
    [FIGHTER],
    { subclasses: [blankMystery] },
  );
  assert.equal(overridden.classProfiles[0].progressionSource, 'override');
  assert.equal(overridden.classProfiles[0].castingAbility, 'int');
});

console.log(`\n${total} multiclass check groups passed`);
