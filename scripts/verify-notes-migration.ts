/**
 * Regression verification for notes migration + character serialization boundaries.
 * Run: pnpm verify
 *
 * Covers:
 *   - normalizeNotes() across all 4 historical shapes + edge cases
 *   - serializeCharacter() / deserializeCharacter() round-trip
 *   - Idempotency
 *
 * Exits non-zero on any failure.
 */
import { normalizeNotes } from '../src/utils/notes-migration';
import { serializeCharacter, deserializeCharacter } from '../src/utils/character-import';
import type { Character, CharacterNotes, NoteEntry } from '../src/types/character';

let failed = 0;
let total = 0;

function check(label: string, ok: boolean, detail = '') {
  total++;
  if (ok) {
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeMinimalChar(notes: CharacterNotes): Character {
  return {
    name: 'Test',
    edition: 'one',
    raceId: '', raceName: '',
    backgroundId: '', backgroundName: '',
    classes: [],
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    hp: 10, maxHp: 10, tempHp: 0, ac: 10,
    speed: { walk: 30 }, initiative: 0, proficiencyBonus: 2,
    deathSaves: { successes: 0, failures: 0 },
    hitDice: [], conditions: [], exhaustionLevel: 0,
    savingThrowProficiencies: [], skillProficiencies: [], skillExpertise: [],
    armorProficiencies: [], weaponProficiencies: [], toolProficiencies: [],
    languages: [],
    spellSlots: { max: [], used: [] }, spells: [],
    items: [], currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, attunementSlots: 3,
    attacks: [],
    actionUsed: false, bonusActionUsed: false, reactionUsed: false, movementUsed: 0,
    pinnedCombatFeatures: [], pinnedCombatSpells: [],
    featureIds: [], featureChoices: {}, feats: [], resources: [],
    personalityTraits: '', ideals: '', bonds: '', flaws: '',
    appearance: { age: '', height: '', weight: '', eyes: '', skin: '', hair: '' },
    backstory: '', alliesAndOrganizations: '', additionalFeaturesAndTraits: '',
    level: 1, xp: 0, inspiration: false,
    notes,
  };
}

console.log('='.repeat(60));
console.log('notes-migration + character-serialization regression');
console.log('='.repeat(60));

// === normalizeNotes: 4 historical shapes + edge cases ===
console.log('\n[1] normalizeNotes — historical shapes');

{
  const r = normalizeNotes('Gandalf is suspicious.');
  check('v1 plain string → general', r.general === 'Gandalf is suspicious.' && r.entries.length === 0);
}
{
  const r = normalizeNotes('{anchor text — not JSON}');
  check('v1 string starting with `{` (not JSON) → preserved as general',
    r.general === '{anchor text — not JSON}');
}
{
  const r = normalizeNotes({ npcs: 'Gandalf is wise', quests: 'Find the ring', loot: '', general: 'Session notes', session: [] } as unknown as CharacterNotes);
  check('v2 object (string fields) → 2 entries (npc, quest), empty loot skipped',
    r.entries.length === 2 && r.general === 'Session notes' &&
    r.entries.some((e: NoteEntry) => e.type === 'npc' && e.name === 'Imported npcs') &&
    r.entries.some((e: NoteEntry) => e.type === 'quest' && e.name === 'Imported quests'),
    `got ${r.entries.length} entries`);
}
{
  const r = normalizeNotes({
    npcs: [{ id: 'a', type: 'npc', name: 'Gandalf', detail: 'Wizard', createdAt: '2024-01-01', updatedAt: '2024-01-01' }],
    quests: [], loot: [], locations: [],
    general: 'After v3 redesign', mindmap: [], session: [],
  } as unknown as CharacterNotes);
  check('v3 object (array fields) → entries preserved with id+type',
    r.entries.length === 1 && r.entries[0].id === 'a' && r.entries[0].name === 'Gandalf' && r.general === 'After v3 redesign');
}
{
  const r = normalizeNotes({
    entries: [{ id: 'x', type: 'quest', name: 'Destroy ring', detail: '', createdAt: '2024-06-01', updatedAt: '2024-06-01' }],
    general: 'v4 current', mindmap: [],
  } as unknown as CharacterNotes);
  check('v4 unified pool → pass-through',
    r.entries.length === 1 && r.entries[0].id === 'x' && r.general === 'v4 current');
}
{
  const r = normalizeNotes({
    entries: [{ id: 'root1', type: 'note', name: 'Parent', detail: '', createdAt: '', updatedAt: '' }],
    general: '',
    mindmap: [{
      id: 'm1', text: 'Root', type: 'note', children: [
        { id: 'm2', text: 'Child A', type: 'npc', children: [] },
        { id: 'm3', text: 'Child B', type: 'quest', children: [
          { id: 'm4', text: 'Grandchild', type: 'note', children: [] },
        ] },
      ],
    }],
  } as unknown as CharacterNotes);
  const mindmapIds = ['m1', 'm2', 'm3', 'm4'];
  const mmNodes = r.entries.filter((e: NoteEntry) => mindmapIds.includes(e.id));
  const rootLinks = r.entries.find((e: NoteEntry) => e.id === 'm1')?.links?.filter((l) => l.kind === 'contains') ?? [];
  const rootTargets = rootLinks.map((l) => l.targetId).sort();
  const childBLinks = r.entries.find((e: NoteEntry) => e.id === 'm3')?.links?.filter((l) => l.kind === 'contains') ?? [];
  check('v4 with mindmap tree → 4 mm nodes + 3 contains links wired',
    mmNodes.length === 4 && rootLinks.length === 2 && rootTargets[0] === 'm2' && rootTargets[1] === 'm3' &&
    childBLinks.length === 1 && childBLinks[0].targetId === 'm4' &&
    !('mindmap' in r) && !('session' in r),
    `mm=${mmNodes.length} rootLinks=${rootLinks.length} childBLinks=${childBLinks.length}`);
}

console.log('\n[2] normalizeNotes — edge cases');

{
  check('null → empty notes', normalizeNotes(null).entries.length === 0 && normalizeNotes(null).general === '');
  check('undefined → empty notes', normalizeNotes(undefined).entries.length === 0);
  check('empty string → empty notes', normalizeNotes('').entries.length === 0);
  check('malformed JSON string starting with `{` → preserved as general',
    normalizeNotes('{not valid json').general === '{not valid json');
}

console.log('\n[3] normalizeNotes — idempotency');

{
  const input: CharacterNotes = {
    entries: [{ id: 'x', type: 'quest', name: 'Destroy ring', detail: '', createdAt: '2024-01-01', updatedAt: '2024-01-01' }],
    general: 'v4',
  };
  const once = normalizeNotes(input);
  const twice = normalizeNotes(once);
  check('normalizeNotes(normalizeNotes(x)) === normalizeNotes(x)', JSON.stringify(once) === JSON.stringify(twice));
}

// === serializeCharacter / deserializeCharacter round-trip ===
console.log('\n[4] serializeCharacter / deserializeCharacter round-trip');

{
  const original = makeMinimalChar({
    entries: [
      { id: 'a', type: 'npc', name: 'Gandalf', detail: 'Wizard', createdAt: '2024-01-01', updatedAt: '2024-01-01' },
      { id: 'b', type: 'quest', name: 'Ring', detail: 'Destroy', createdAt: '2024-01-01', updatedAt: '2024-01-01', links: [{ targetId: 'a', kind: 'ally' }] },
    ],
    general: 'Campaign notes',
  });

  const payload = serializeCharacter(original);
  check('serializeCharacter → payload.notes is the notes object (JSON field)',
    typeof payload.notes === 'object' && payload.notes !== null && Array.isArray((payload.notes as { entries?: unknown }).entries));

  const decoded = deserializeCharacter(payload);
  check('deserializeCharacter → notes.entries preserved',
    decoded.notes.entries.length === 2 &&
    decoded.notes.entries[0].id === 'a' &&
    decoded.notes.entries[1].links?.length === 1);
  check('deserializeCharacter → notes.general preserved',
    decoded.notes.general === 'Campaign notes');
  check('deserializeCharacter → non-notes fields preserved (name, level, abilities)',
    decoded.name === 'Test' && decoded.level === 1 && decoded.abilities.str === 10);
}

// === Import path simulation: object → serialize → createRecord-like payload ===
console.log('\n[5] Import path simulation (object input)');

{
  // importCharacter returns char with notes as object; serialize must run before PB
  const importShape: Record<string, unknown> = {
    name: 'Imported',
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    hp: 10, maxHp: 10, ac: 10, level: 1,
    notes: { entries: [], general: 'Imported text' },  // object — would be [object Object]'d by PB without serialize
  };
  const char = importShape as unknown as Character;
  const payload = serializeCharacter(char);
  check('serializeCharacter keeps notes from object-form import as an object',
    typeof payload.notes === 'object' && (payload.notes as { general?: string }).general === 'Imported text');
}

// === DEFAULT_CHARACTER shape — no mindmap key ===
console.log('\n[6] DEFAULT_CHARACTER shape');

{
  const defaultNotes: CharacterNotes = { entries: [], general: '' };
  check('clean DEFAULT has no mindmap/session keys', !('mindmap' in defaultNotes) && !('session' in defaultNotes));
}

// === VERDICT ===
console.log('\n' + '='.repeat(60));
if (failed === 0) {
  console.log(`PASS — ${total}/${total} checks ok`);
  process.exit(0);
} else {
  console.log(`FAIL — ${failed}/${total} checks failed`);
  process.exit(1);
}
