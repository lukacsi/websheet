import assert from 'node:assert/strict';
import type { Class, CharacterClass, SpellSlots } from '../src/types';
import { deserializeCharacter, serializeCharacter } from '../src/utils/character-import';
import { analyzeMulticlass, applyMulticlassDerived, assignSpellOrigin, classRowKey, MulticlassValidationError, selectClassFeatures } from '../src/utils/multiclass';
import { analyzeMulticlassForSheet, classLevelText, parseClassLevelInput } from '../src/utils/multiclass-sheet-analysis';
import { editClassRows, isAdvisoryClassFeature, replaceClass, restSpellSlots, selectedOptionalFeatures, setSharedSlot } from '../src/utils/multiclass-sheet';
import { findClassDef, resolveClassMetadata } from '../src/utils/multiclass/catalog';

const monk: CharacterClass = { classId: 'monk', className: 'Monk', level: 6 };
const fighter = { id: 'fighter', name: 'Fighter', source: 'XPHB', hitDie: 10, casterProgression: null } as Class;
const character = deserializeCharacter({ name: 'Transition TESTCOPY', level: 6, classes: [monk],
  hp: 35, maxHp: 63, tempHp: 0, notes: { general: 'preserve', entries: [] },
  resources: [{ name: 'Focus', used: 1, max: 6, resetsOn: 'short', playPinned: true }],
  spells: [{ spellId: 'custom:1', name: 'Fiction', prepared: true, custom: { level: 9, description: '<script>text only</script>' } }],
  spellSlots: { max: [4], used: [5], pact: { max: 2, used: 3, level: 1, origin: 'legacy' } },
  hitDice: [], featureChoices: { custom: ['keep'] }, pinnedCombatFeatures: ['keep'],
});
let checks = 0;
function check(label: string, run: () => void) { run(); checks++; console.log(`ok ${label}`); }
check('add / remove narrow class edits preserve all manual fields', () => {
  const added = { ...character, ...editClassRows(character, [monk, { classId: 'fighter', className: 'Fighter', level: 1, rowId: 'f' }]) };
  assert.equal(added.level, 7); assert.equal(added.proficiencyBonus, 3);
  for (const key of ['notes', 'resources', 'spells', 'hitDice', 'hp', 'maxHp', 'featureChoices', 'pinnedCombatFeatures'] as const) assert.deepEqual(added[key], character[key]);
  const removed = { ...added, ...editClassRows(added, [added.classes[0]]) };
  assert.equal(removed.level, 6); assert.deepEqual(removed.resources, character.resources);
});
check('an empty class list returns to manual level without applying nonexistent suggestions', () => {
  const manual = { ...character, classes: [], proficiencyBonus: 4 };
  assert.deepEqual(editClassRows(manual, []), { classes: [], level: 6, proficiencyBonus: 4 });
  const result = applyMulticlassDerived(manual, analyzeMulticlass(manual, { classes: [] }), { spellSlots: false, force: true });
  assert.equal(Object.keys(result.patch).length, 0);
  assert.deepEqual(result.patch, {});
  assert.deepEqual(manual.notes, character.notes);
});
check('replace legacy class stabilizes ownership without dropping overrides or other rows', () => {
  const row = { ...monk, overrides: { spellSaveDc: 17 } };
  const owned = assignSpellOrigin(character.spells[0], row);
  const replaced = replaceClass(row, fighter);
  assert.equal(classRowKey(replaced), owned.classKey);
  assert.deepEqual(replaced.overrides, row.overrides);
});
check('mismatch remains advisory until explicit choice', () => {
  const mismatch = { ...character, classes: [{ ...monk, level: 1 }] };
  assert.deepEqual(analyzeMulticlass(mismatch, { classes: [] }).levelMismatch, { characterLevel: 6, classLevelTotal: 1 });
  assert.equal(mismatch.level, 6);
  assert.equal(editClassRows(mismatch, mismatch.classes).level, 1);
  assert.equal(editClassRows(mismatch, [{ ...monk, level: mismatch.level }]).level, 6);
});
check('level 9 manual maximum and usage preserve metadata / overdrawn counts', () => {
  const slots = setSharedSlot(character.spellSlots, 8, 'max', 1);
  const spent = setSharedSlot(slots, 8, 'used', 4);
  assert.equal(spent.max[8], 1); assert.equal(spent.used[8], 4); assert.equal(spent.pact?.used, 3);
  assert.equal(setSharedSlot(spent, 8, 'max', 0).used[8], 4);
});
check('short / long rests reset independent pools, retain manual metadata', () => {
  const slots: SpellSlots = { ...character.spellSlots, manual: { max: [4] }, pactPools: [{ max: 2, level: 1, used: 3, origin: 'manual', classKey: 'w' }] };
  const short = restSpellSlots(slots, 'short');
  assert.deepEqual(short.used, [5]); assert.equal(short.pactPools?.[0].used, 0); assert.equal(short.pact?.used, 0);
  const long = restSpellSlots(slots, 'long'); assert.deepEqual(long.used, [0]); assert.deepEqual(long.manual, slots.manual);
});
check('custom / legacy ownership and roundtrip stay additive', () => {
  const owned = assignSpellOrigin(character.spells[0], monk);
  assert.deepEqual(owned.custom, character.spells[0].custom); assert.equal(character.spells[0].classKey, undefined);
  const roundtrip = deserializeCharacter(serializeCharacter({ ...character, spells: [owned, character.spells[0]] }));
  assert.deepEqual(roundtrip.spells, [owned, character.spells[0]]);
});
check('optional variants require explicit choice and own-level filtering', () => {
  const features = [{ id: 'optional', name: 'Variant', className: 'Monk', classSource: 'XPHB', source: 'TCE', level: 2, entries: [], isClassFeatureVariant: true },
    { id: 'later', name: 'Monk7', className: 'Monk', classSource: 'XPHB', source: 'XPHB', level: 7, entries: [] }];
  const selected = selectClassFeatures([monk], features).all;
  const chosen = selectedOptionalFeatures({});
  assert.equal(selected.filter((feature) => !isAdvisoryClassFeature(feature) || chosen.includes(feature.id ?? '')).length, 0);
  assert.equal(isAdvisoryClassFeature({ ...features[0], isClassFeatureVariant: undefined }), true);
  assert.deepEqual(selectedOptionalFeatures({ 'multiclass:optional-features': ['optional'], custom: ['keep'] }), ['optional']);
});
check('explicit derived apply retains manual Pact maxima and spent', () => {
  const warlock: Class = { ...fighter, id: 'w', name: 'Warlock', casterProgression: 'pact', classTableGroups: [{ colLabels: ['Spell Slots', 'Slot Level'], rows: [[1, 1], [2, 1]] }] };
  const row = { classId: 'w', className: 'Warlock', rowId: 'w', level: 2 };
  const c = { ...character, classes: [row], spellSlots: { max: [], used: [], pactPools: [{ max: 7, used: 8, level: 3, classKey: 'w', origin: 'manual' as const }, { max: 2, used: 2, level: 2, classKey: 'extra', origin: 'manual' as const }] } };
  const result = applyMulticlassDerived(c, analyzeMulticlass(c, { classes: [warlock] })).patch.spellSlots;
  assert.equal(result?.pactPools?.[0].max, 7); assert.equal(result?.pactPools?.[0].used, 8); assert.equal(result?.pactPools?.length, 2);
});
check('ability-only override preserves half-caster progression and unlock', () => {
  const paladin: Class = { ...fighter, id: 'p', name: 'Paladin', edition: 'classic', casterProgression: '1/2', spellcastingAbility: 'cha', spellSlotProgression: [[], [2], [3]] };
  const row: CharacterClass = { classId: 'p', className: 'Paladin', level: 3, overrides: { castingAbility: 'wis' } };
  const result = analyzeMulticlass({ ...character, classes: [row] }, { classes: [paladin] });
  assert.equal(result.classProfiles[0].progression, '1/2'); assert.equal(result.classProfiles[0].castingAbility, 'wis');
  assert.equal(result.classProfiles[0].castingUnlockLevel, 2);
});
check('catalogue edition conflicts warn without repairing imported flags', () => {
  const paladin: Class = { ...fighter, id: 'p14', name: 'Paladin', source: 'PHB', edition: 'classic', casterProgression: '1/2' };
  const row: CharacterClass = { classId: 'p14', className: 'Paladin', level: 3, edition: 'one' };
  const before = structuredClone(row);
  const analysis = analyzeMulticlass({ classes: [row] }, { classes: [paladin] });
  assert.equal(analysis.classProfiles[0].edition, 'classic');
  assert.ok(analysis.warnings.some((warning) => warning.includes('2024') && warning.includes('2014') && warning.includes('Class picker')));
  assert.deepEqual(row, before);
  assert.equal(findClassDef(row, [paladin], 'one').classDef, paladin);
});
check('metadata shares domain ID/name/source fallbacks even before level repair', () => {
  const paladin: Class = { ...fighter, id: 'p14', name: 'Paladin', source: 'PHB', edition: 'classic' };
  const revised: Class = { ...paladin, id: 'p24', source: 'XPHB', edition: 'one' };
  for (const row of [
    { classId: 'p14', className: 'Paladin', edition: 'one' as const },
    { classId: '', className: 'Paladin', classSource: 'PHB', edition: 'classic' as const },
    { classId: 'missing', className: 'Paladin', classSource: 'missing', edition: 'classic' as const },
  ]) {
    const metadata = resolveClassMetadata({ ...row, level: 0 }, [paladin, revised], 'one');
    assert.equal(metadata.classDef, paladin); assert.equal(metadata.edition, 'classic');
  }
  const manual: CharacterClass = { classId: '', className: 'My custom class', level: 0, edition: 'classic' };
  assert.equal(resolveClassMetadata(manual, [paladin], 'one').classDef, undefined);
  assert.equal(resolveClassMetadata({ ...manual, edition: 'one' }, [paladin], 'classic').edition, 'one');
});
check('class picker replacement changes rules together and preserves owned/manual data', () => {
  const paladin: Class = { ...fighter, id: 'p14', name: 'Paladin', source: 'PHB', edition: 'classic', casterProgression: '1/2', spellcastingAbility: 'cha' };
  const revised: Class = { ...paladin, id: 'p24', source: 'XPHB', edition: 'one', casterProgression: 'artificer' };
  const sorcerer: Class = { ...paladin, id: 's14', name: 'Sorcerer', casterProgression: 'full' };
  const row: CharacterClass = { classId: 'p14', className: 'Paladin', classSource: 'PHB', level: 3, rowId: 'pal', edition: 'classic', overrides: { spellSaveDc: 17 } };
  const other: CharacterClass = { classId: 's14', className: 'Sorcerer', level: 3, rowId: 'sorc' };
  const original = { ...character, classes: [row, other], spells: [assignSpellOrigin(character.spells[0], row)] };
  const catalog = { classes: [paladin, revised, sorcerer], features: ['PHB', 'XPHB'].map((source) => ({ name: `Paladin ${source}`, className: 'Paladin', classSource: source, source, level: 1, entries: [] })) };
  const before = analyzeMulticlass(original, catalog);
  assert.equal(before.classProfiles[0].edition, 'classic'); assert.equal(before.spellcasting.shared.casterLevel, 4);
  assert.deepEqual(before.spellcasting.shared.max, [4, 3]);
  const next = { ...original, ...editClassRows(original, [replaceClass(row, revised), other]) };
  const after = analyzeMulticlass(next, catalog);
  assert.equal(next.classes[0].classId, 'p24'); assert.equal(next.classes[0].classSource, 'XPHB');
  assert.equal(after.classProfiles[0].edition, 'one'); assert.equal(after.classProfiles[0].progression, 'artificer');
  assert.equal(after.spellcasting.shared.casterLevel, 5); assert.deepEqual(after.spellcasting.shared.max, [4, 3, 2]);
  assert.deepEqual(after.features.byClass[0].baseFeatures.map((feature) => feature.source), ['XPHB']);
  assert.equal(next.classes[0].rowId, 'pal'); assert.deepEqual(next.classes[0].overrides, row.overrides);
  assert.deepEqual(next.classes[1], other);
  for (const key of ['spells', 'hp', 'maxHp', 'resources', 'notes', 'featureChoices', 'spellSlots'] as const) assert.deepEqual(next[key], original[key]);
});
check('sequential repairs preserve stored total and PB until every row is valid', () => {
  const imported = deserializeCharacter({ ...character, classes: [{ ...monk, level: 0 }, { classId: 'fighter', className: 'Fighter', level: null }], level: 6, proficiencyBonus: 3 });
  const first = { ...imported, ...editClassRows(imported, [{ ...imported.classes[0], level: 4 }, imported.classes[1]]) };
  assert.equal(first.classes[0].level, 4); assert.equal(first.classes[1].level, null);
  assert.equal(first.level, 6); assert.equal(first.proficiencyBonus, 3);
  const second = { ...first, ...editClassRows(first, [first.classes[0], { ...first.classes[1], level: 3 }]) };
  assert.equal(second.level, 7); assert.equal(second.proficiencyBonus, 3);
  assert.deepEqual(second.notes, imported.notes); assert.equal(second.maxHp, imported.maxHp);
  assert.deepEqual(second.resources, imported.resources);
});
check('invalid imported levels have an explicit UI result without coercion or domain weakening', () => {
  for (const level of [0, null, '6', 'broken', -1, 1.5, NaN, Infinity]) {
    const imported = deserializeCharacter({ ...character, classes: [{ ...monk, level }] });
    const result = analyzeMulticlassForSheet(imported, { classes: [] });
    assert.equal(result.status, 'invalid');
    if (result.status === 'invalid') assert.ok(result.error instanceof MulticlassValidationError);
    assert.throws(() => analyzeMulticlass(imported, { classes: [] }), MulticlassValidationError);
    assert.ok(Object.is(imported.classes[0].level, level));
    const patch = editClassRows(imported, imported.classes);
    assert.equal(patch.level, 6); assert.equal(patch.proficiencyBonus, imported.proficiencyBonus);
    assert.ok(Object.is(patch.classes[0].level, level));
  }
});
check('UI analysis rethrows unexpected errors instead of hiding catalogue failures', () => {
  const failure = new Error('Unexpected catalogue failure');
  assert.throws(() => analyzeMulticlassForSheet(character, { get classes(): Class[] { throw failure; } }), (error) => error === failure);
});
check('repair text is literal and only explicit positive safe whole-number input is accepted', () => {
  assert.equal(classLevelText(null), ''); assert.equal(classLevelText(0), '0');
  assert.equal(classLevelText('broken'), 'broken'); assert.equal(classLevelText(Infinity), 'Infinity');
  for (const text of ['', '0', '-1', '1.5', '6e0', ' 6 ', 'Infinity', '9007199254740992']) assert.equal(parseClassLevelInput(text), null);
  assert.equal(parseClassLevelInput('6'), 6);
  assert.equal(analyzeMulticlassForSheet(character, { classes: [] }).status, 'valid');
});
console.log(`Passed ${checks} multiclass sheet transition checks`);
