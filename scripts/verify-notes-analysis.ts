/**
 * Deterministic notes-analysis regression checks (no UI, no network, no AI).
 *
 * Covers entity/alias resolution, Markdown-safe mention spans, derived
 * backlinks, logical chunks/fingerprints, cache keys/bounds and stale jobs.
 * Run with: pnpm verify:notes-analysis
 */
import assert from 'node:assert/strict';
import { normalizeNotes } from '../src/utils/notes-migration';
import { serializeCharacter, deserializeCharacter, importCharacter } from '../src/utils/character-import';
import type { Character, CharacterNotes, NoteEntry } from '../src/types/character';
import {
  GENERAL_SOURCE_ID,
  AnalysisCache,
  analyzeNotes,
  analysisCacheKey,
  buildEntityIndex,
  chunkDocument,
  chunkNotes,
  createJobScope,
  entityAliases,
  isJobStale,
  parseAliasCsv,
  selectRelevantEntities,
  snapshotFromEntry,
} from '../src/utils/notes-analysis';

let total = 0;
async function check(label: string, fn: () => void | Promise<void>) {
  total++;
  await fn();
  console.log(`  ok ${label}`);
}

function entry(id: string, name: string, detail = '', extra: Partial<NoteEntry> = {}): NoteEntry {
  return {
    id,
    type: 'note',
    name,
    detail,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function makeCharacter(notes: CharacterNotes): Character {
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

async function main() {
  console.log('='.repeat(64));
  console.log('notes-analysis primitives');
  console.log('='.repeat(64));

  console.log('\n[1] aliases, Unicode boundaries, ambiguity, overlaps');
  {
    const mira = entry('a', 'Mira Voss', '', {
      aliases: ['The Keeper', 'Sister Mira'],
      fields: { aliases: 'The Keeper, Keeper' },
    });
    await check('alias array and fields.aliases CSV are combined without duplicates', () => {
      assert.deepEqual(entityAliases(mira), ['The Keeper', 'Sister Mira', 'Keeper']);
      assert.deepEqual(parseAliasCsv(' Keeper, Sister Mira ,, '), ['Keeper', 'Sister Mira']);
    });

    const index = buildEntityIndex([mira]);
    await check('name and aliases match case-insensitively', () => {
      const result = analyzeNotes({ entries: [mira], general: 'the keeper met SISTER MIRA' });
      const general = result.mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.equal(general.length, 2);
      assert.equal(general[0].targetId, 'a');
      assert.equal(result.entities.ambiguousTerms.size, 0);
      assert.ok(index.entities.length === 1);
    });

    const hun = entry('hu', 'Árvíztűrő Tükörfúrógép', '', { aliases: ['Őrült Ödön'] });
    await check('Hungarian accents and case fold; no substring inside a word', () => {
      const ok = analyzeNotes({
        entries: [hun],
        general: 'Az őrült ödön és az ÁRVÍZTŰRŐ TÜKÖRFÚRÓGÉP.',
      });
      assert.equal((ok.mentionsBySource[GENERAL_SOURCE_ID] ?? []).length, 2);
      const inside = analyzeNotes({ entries: [hun], general: 'nemőrült ödön, Árvíztűrő Tükörfúrógépen' });
      assert.equal((inside.mentionsBySource[GENERAL_SOURCE_ID] ?? []).length, 0);
    });

    const short = entry('s', 'Mira');
    const long = entry('l', 'Mira Voss');
    await check('longest unambiguous name wins at the same start', () => {
      const result = analyzeNotes({ entries: [short, long], general: 'Mira Voss met Mira.' });
      const mentions = result.mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.deepEqual(mentions.map((m) => [m.surface, m.targetId]), [
        ['Mira Voss', 'l'],
        ['Mira', 's'],
      ]);
    });

    const a = entry('a2', 'Mira');
    const b = entry('b2', 'Other', '', { aliases: ['Mira', 'Unique Alias'] });
    await check('duplicate names/aliases are ambiguous and never guessed', () => {
      const result = analyzeNotes({ entries: [a, b], general: 'Mira and Unique Alias' });
      const mentions = result.mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.deepEqual(mentions.map((m) => m.surface), ['Unique Alias']);
      assert.equal(result.entities.ambiguousTerms.has('mira'), true);
    });

    await check('a newly added entity rescans older notes locally', () => {
      const older = entry('old', 'Old note', 'The Keeper waits.');
      assert.equal(analyzeNotes({ entries: [older], general: '' }).mentions.length, 0);
      const keeper = entry('keeper', 'The Keeper');
      const rescanned = analyzeNotes({ entries: [older, keeper], general: '' });
      assert.equal(rescanned.mentionsBySource.old?.[0]?.targetId, 'keeper');
    });

    await check('NFC and NFD names match with original UTF-16 spans', () => {
      const nfdName = 'A\u0301gnes';
      const source = `😀 ${nfdName} and a\u0301gnes`;
      const nfcEntity = entry('nfc', 'Ágnes');
      const spans = analyzeNotes({ entries: [nfcEntity], general: source })
        .mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.equal(spans.length, 2);
      assert.equal(spans[0].start, 3);
      assert.equal(source.slice(spans[0].start, spans[0].end), nfdName);
      assert.equal(spans[1].start, source.indexOf('a\u0301gnes'));
      assert.equal(spans[1].surface, 'a\u0301gnes');

      const nfdEntity = entry('nfd', nfdName);
      const reverse = analyzeNotes({ entries: [nfdEntity], general: 'Ágnes' })
        .mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.equal(reverse.length, 1);
      assert.equal(reverse[0].surface, 'Ágnes');
    });

    await check('proto and constructor source/target ids stay own-key safe', () => {
      const target = entry('__proto__', 'Mira');
      const source = entry('constructor', 'Source', 'Mira speaks.');
      const analysis = analyzeNotes({ entries: [source, target], general: '' });
      assert.equal(Object.hasOwn(analysis.mentionsBySource, 'constructor'), true);
      assert.equal(analysis.mentionsBySource['constructor'].length, 1);
      assert.equal(analysis.mentionsBySource['constructor'][0].targetId, '__proto__');
      assert.equal(Object.hasOwn(analysis.spansBySource, 'constructor'), true);
      assert.equal(analysis.spansBySource['constructor'].length, 1);
      assert.equal(Object.hasOwn(analysis.backlinksByTarget, '__proto__'), true);
      assert.equal(analysis.backlinksByTarget['__proto__'].length, 1);
      assert.equal(analysis.backlinksByTarget['__proto__'][0].sourceEntryId, 'constructor');

      const otherSource = entry('__proto__', 'Other source', 'Bell rings.');
      const otherTarget = entry('target', 'Bell');
      const other = analyzeNotes({ entries: [otherSource, otherTarget], general: '' });
      assert.equal(Object.hasOwn(other.mentionsBySource, '__proto__'), true);
      assert.equal(other.mentionsBySource['__proto__'].length, 1);
      assert.equal(Object.hasOwn(other.spansBySource, '__proto__'), true);
      assert.equal(other.spansBySource['__proto__'].length, 1);
    });

    await check('self mentions are ignored (mentions and backlinks)', () => {
      const self = entry('self', 'Mira Voss', 'Mira Voss trusts Mira Voss.');
      const result = analyzeNotes({ entries: [self], general: '' });
      assert.equal(result.mentions.length, 0);
      assert.equal(result.backlinksByTarget['self'], undefined);
    });
  }

  console.log('\n[2] Markdown-safe spans and derived backlinks');
  {
    const mira = entry('m', 'Mira');
    const source = [
      '`Mira` [Mira](https://example.test/x) ![Mira](mira.png) <b>Mira</b>',
      '',
      '```',
      'Mira',
      '```',
      '',
      '<div>Mira</div>',
      '',
      'https://example.test/Mira and mira@example.test',
      '',
      'Real Mira. 😀 Mira.',
    ].join('\n');
    const doc = entry('doc', 'Doc', source);
    const result = analyzeNotes({ entries: [doc, mira], general: '' });
    const spans = result.mentionsBySource.doc ?? [];
    await check('code, inline code, links, images, raw HTML and URLs never auto-link', () => {
      assert.equal(spans.length, 2);
      assert.equal(spans[0].start, source.indexOf('Real Mira') + 5);
      assert.equal(source.slice(spans[0].start, spans[0].end), 'Mira');
      assert.equal(spans[1].start, source.lastIndexOf('Mira'));
      assert.equal(source.slice(spans[1].start, spans[1].end), 'Mira');
      assert.equal(spans[1].start, source.indexOf('😀') + 3);
    });

    const note = entry('n', 'Note', 'Ask Mira. Mira agrees.');
    const manual = entry('h', 'Holder', '', { links: [{ targetId: 'm', kind: 'ally' }] });
    await check('derived backlinks are separate and manual links are untouched', () => {
      const before = JSON.stringify([manual, note, mira]);
      const analysis = analyzeNotes({ entries: [manual, note, mira], general: '' });
      assert.equal(note.links, undefined);
      assert.deepEqual(manual.links, [{ targetId: 'm', kind: 'ally' }]);
      assert.equal(analysis.backlinksByTarget.m.length, 1);
      assert.equal(analysis.backlinksByTarget.m[0].sourceEntryId, 'n');
      assert.equal(analysis.backlinksByTarget.m[0].count, 2);
      assert.equal(JSON.stringify([manual, note, mira]), before);
      assert.equal(analysis.backlinksByTarget.h, undefined);
    });

    await check('general-scope mentions have a stable synthetic source id', () => {
      const analysis = analyzeNotes({ entries: [mira], general: 'Mira speaks.' });
      assert.equal(analysis.mentionsBySource[GENERAL_SOURCE_ID]?.[0].sourceKind, 'general');
      assert.equal(analysis.backlinksByTarget.m, undefined);
    });
  }

  console.log('\n[3] logical chunks, context and fingerprints');
  {
    const before = await chunkDocument('First paragraph.\n\nSecond paragraph.', {
      characterId: 'char-1', entryId: 'entry-1', kind: 'entry',
    });
    const after = await chunkDocument('Inserted.\n\nFirst paragraph.\n\nSecond paragraph.', {
      characterId: 'char-1', entryId: 'entry-1', kind: 'entry',
    });
    await check('unchanged paragraphs keep chunk id and fingerprint when others are inserted', () => {
      assert.equal(before.length, 2);
      assert.equal(after.length, 3);
      const firstBefore = before.find((c) => c.text === 'First paragraph.');
      const firstAfter = after.find((c) => c.text === 'First paragraph.');
      const secondBefore = before.find((c) => c.text === 'Second paragraph.');
      const secondAfter = after.find((c) => c.text === 'Second paragraph.');
      assert.ok(firstBefore && firstAfter && secondBefore && secondAfter);
      assert.equal(firstBefore.id, firstAfter.id);
      assert.equal(firstBefore.fingerprint, firstAfter.fingerprint);
      assert.equal(secondBefore.id, secondAfter.id);
      assert.equal(secondBefore.fingerprint, secondAfter.fingerprint);
      assert.notEqual(firstBefore.id, secondBefore.id);
    });

    const section = await chunkDocument('# Chapter\n\nFirst.\n\nSecond.', {
      characterId: 'char-1', entryId: 'entry-1', kind: 'entry',
    });
    await check('heading path and adjacent context are included; ids are opaque SHA-256', () => {
      assert.equal(section.length, 2);
      assert.deepEqual(section[0].headingPath, ['Chapter']);
      assert.equal(section[0].contextBefore, '');
      assert.equal(section[0].contextAfter, 'Second.');
      assert.equal(section[1].contextBefore, 'First.');
      assert.equal(section[1].headingPath[0], 'Chapter');
      assert.match(section[0].fingerprint, /^[0-9a-f]{64}$/);
      assert.match(section[0].id, /^nc_[0-9a-f]{64}$/);
      assert.equal(section[0].id.includes('First'), false);
      assert.equal(section[0].characterId, 'char-1');
      assert.equal(section[0].entryId, 'entry-1');
    });

    await check('chunk scope and duplicate content keep ids distinct', async () => {
      const one = await chunkDocument('Same.', { characterId: 'char-1', entryId: 'e1', kind: 'entry' });
      const two = await chunkDocument('Same.', { characterId: 'char-1', entryId: 'e2', kind: 'entry' });
      const dup = await chunkDocument('Same.\n\nSame.', { characterId: 'char-1', entryId: 'e1', kind: 'entry' });
      assert.notEqual(one[0].fingerprint, two[0].fingerprint);
      assert.notEqual(one[0].id, two[0].id);
      assert.equal(dup.length, 2);
      assert.notEqual(dup[0].id, dup[1].id);
    });

    await check('chunkNotes includes entry and general scopes', async () => {
      const chunks = await chunkNotes(
        { entries: [entry('e1', 'One', 'Entry body.')], general: 'General body.' },
        { characterId: 'char-1' },
      );
      assert.equal(chunks.length, 2);
      assert.ok(chunks.some((c) => c.entryId === 'e1' && c.kind === 'entry'));
      assert.ok(chunks.some((c) => c.entryId === null && c.kind === 'general'));
    });
  }

  console.log('\n[4] cache identity, validation, bounds and deletion');
  {
    const miravoss = { id: 'm', name: 'Mira Voss', aliases: ['The Keeper'] };
    const bell = { id: 'b', name: 'Tidesong Bell', aliases: [] };
    const base = {
      content: 'Ask Mira Voss about the bell.',
      context: 'Chapter 1',
      entities: [miravoss],
      model: 'fake-model',
      settings: { temperature: 0, maxTokens: 256 },
      promptVersion: 'p1',
      schemaVersion: 's1',
    };
    const key = await analysisCacheKey(base);
    await check('content, context, relevant entities, model/settings and versions form the key', async () => {
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.equal(await analysisCacheKey({ ...base }), key);
      const changes = [
        { content: 'Different.' },
        { context: 'Chapter 2' },
        { entities: [bell] },
        { model: 'other-model' },
        { settings: { temperature: 0.5, maxTokens: 256 } },
        { promptVersion: 'p2' },
        { schemaVersion: 's2' },
      ];
      for (const change of changes) {
        assert.notEqual(await analysisCacheKey({ ...base, ...change }), key);
      }
    });

    await check('an unrelated new entity does not invalidate relevant-entity cache material', async () => {
      const relevant = selectRelevantEntities(base.content, [miravoss, bell]);
      const before = await analysisCacheKey({ ...base, entities: relevant });
      const unrelated = { id: 'u', name: 'Unrelated NPC', aliases: ['Nobody'] };
      const afterRelevant = selectRelevantEntities(base.content, [miravoss, bell, unrelated]);
      const after = await analysisCacheKey({ ...base, entities: afterRelevant });
      assert.deepEqual(relevant.map((e) => e.id), ['m']);
      assert.equal(after, before);
    });

    interface FakeProposal { labels: string[]; noteId: string }
    const isFakeProposal = (value: unknown): value is FakeProposal => {
      if (typeof value !== 'object' || value === null) return false;
      const v = value as Record<string, unknown>;
      return typeof v.noteId === 'string' && Array.isArray(v.labels)
        && v.labels.every((l) => typeof l === 'string');
    };

    const cache = new AnalysisCache<FakeProposal>({
      capacity: 2,
      validate: isFakeProposal,
    });
    const k1 = await analysisCacheKey({ ...base, content: 'one' });
    const k2 = await analysisCacheKey({ ...base, content: 'two' });
    const k3 = await analysisCacheKey({ ...base, content: 'three' });
    await check('validated cache stores hits and rejects invalid payloads', () => {
      assert.equal(cache.size, 0);
      assert.equal(cache.set(k1, { noteId: 'n1', labels: ['npc'] }, { characterId: 'c1', entryId: 'e1' }), true);
      assert.deepEqual(cache.get(k1), { noteId: 'n1', labels: ['npc'] });
      assert.equal(cache.set(k2, { noteId: 7 } as unknown as FakeProposal, { characterId: 'c1', entryId: 'e1' }), false);
      assert.equal(cache.size, 1);
    });

    await check('bounded capacity evicts; delete and scoped deletion work', () => {
      cache.set(k2, { noteId: 'n2', labels: [] }, { characterId: 'c1', entryId: 'e2' });
      cache.set(k3, { noteId: 'n3', labels: [] }, { characterId: 'c2', entryId: 'e3' });
      assert.equal(cache.size, 2);
      assert.equal(cache.get(k1), undefined);
      assert.equal(cache.delete(k2), true);
      assert.equal(cache.get(k2), undefined);
      cache.set(k2, { noteId: 'n2', labels: [] }, { characterId: 'c1', entryId: 'e2' });
      assert.equal(cache.deleteScope({ characterId: 'c1' }), 1);
      assert.equal(cache.get(k3)?.noteId, 'n3');
      cache.clear();
      assert.equal(cache.size, 0);
      assert.equal(cache.get(k3), undefined);
    });
  }

  console.log('\n[5] stale job results');
  {
    const snapshot = snapshotFromEntry(
      'char-1',
      entry('e1', 'Entry', 'Original body.'),
      'Context body.',
      { promptVersion: 'p1', schemaVersion: 's1' },
    );
    const scope = await createJobScope(snapshot);
    await check('a matching snapshot accepts; edits/context/versions/entry/character changes reject', async () => {
      assert.equal(await isJobStale(scope, { ...snapshot }), false);
      assert.equal(await isJobStale(scope, { ...snapshot, content: 'Edited.' }), true);
      assert.equal(await isJobStale(scope, { ...snapshot, context: 'Changed context.' }), true);
      assert.equal(await isJobStale(scope, { ...snapshot, promptVersion: 'p2' }), true);
      assert.equal(await isJobStale(scope, { ...snapshot, schemaVersion: 's2' }), true);
      assert.equal(await isJobStale(scope, { ...snapshot, entryId: 'e2' }), true);
      assert.equal(await isJobStale(scope, { ...snapshot, characterId: 'char-2' }), true);
      assert.equal(await isJobStale(scope, null), true);
    });

    await check('general scope (null entry) is supported and still character-bound', async () => {
      const general = { characterId: 'char-1', entryId: null, content: 'General.', context: '', promptVersion: 'p1', schemaVersion: 's1' };
      const generalScope = await createJobScope(general);
      assert.equal(await isJobStale(generalScope, general), false);
      assert.equal(await isJobStale(generalScope, { ...general, characterId: 'char-2' }), true);
    });
  }

  console.log('\n[6] aliases across legacy shapes and serialization');
  {
    await check('malformed aliases from JSON are ignored while valid metadata is preserved', () => {
      const malformed = ['Good Alias', null, 42, { nested: true }, ['x'], '   '];
      const parsed = normalizeNotes(JSON.stringify({
        entries: [
          {
            id: 'bad', type: 'npc', name: 'Mira', detail: 'Mira waits.',
            aliases: malformed,
            fields: { aliases: 17, role: 'Keeper' },
            links: [{ targetId: 'x', kind: 'ally' }],
            createdAt: '', updatedAt: '',
          },
          {
            id: 'other', type: 'npc', name: 'Other', detail: '',
            aliases: ['Second Alias'], fields: { aliases: 'Third Alias' },
            createdAt: '', updatedAt: '',
          },
          {
            id: 'string-alias', type: 'npc', name: 'String Alias', detail: '',
            aliases: 'Not An Array', fields: 'not a record',
            createdAt: '', updatedAt: '',
          },
        ],
        general: 'Good Alias meets Second Alias and Third Alias.',
      }));
      assert.deepEqual(entityAliases(parsed.entries[0]), ['Good Alias']);
      assert.deepEqual(parsed.entries[0].aliases, malformed);
      assert.deepEqual(parsed.entries[0].fields, { aliases: 17, role: 'Keeper' });
      assert.deepEqual(entityAliases(parsed.entries[2]), []);
      const mentions = analyzeNotes(parsed).mentionsBySource[GENERAL_SOURCE_ID] ?? [];
      assert.deepEqual(mentions.map((m) => m.targetId), ['bad', 'other', 'other']);
      for (const value of [17, null, {}, ['x'], true] as unknown[]) {
        assert.deepEqual(parseAliasCsv(value), []);
      }
    });

    await check('deserializeCharacter ignores malformed aliases in a raw notes payload', () => {
      const raw: Record<string, unknown> = {
        name: 'Raw',
        notes: JSON.stringify({
          general: '',
          entries: [
            {
              id: 'raw', type: 'npc', name: 'Raw', detail: 'Friend Alias',
              aliases: [null, 3, 'Raw Alias'], fields: { aliases: ['bad'] },
              createdAt: '', updatedAt: '',
            },
            {
              id: 'target', type: 'npc', name: 'Target', detail: '',
              aliases: ['Friend Alias'], createdAt: '', updatedAt: '',
            },
          ],
        }),
      };
      const character = deserializeCharacter(raw);
      const mentions = analyzeNotes(character.notes).mentionsBySource.raw ?? [];
      assert.equal(mentions.length, 1);
      assert.equal(mentions[0].targetId, 'target');
    });

    await check('v3 array entries keep new aliases and existing links', () => {
      const r = normalizeNotes({
        npcs: [{
          id: 'legacy', type: 'npc', name: 'Mira', detail: 'Keeper', aliases: ['The Keeper'],
          fields: { aliases: 'Sister Mira', role: 'Keeper' },
          links: [{ targetId: 'x', kind: 'ally' }],
          createdAt: '2024-01-01', updatedAt: '2024-01-01',
        }],
        quests: [], loot: [], locations: [], general: 'legacy', mindmap: [], session: [],
      } as unknown as CharacterNotes);
      assert.deepEqual(r.entries[0].aliases, ['The Keeper']);
      assert.deepEqual(r.entries[0].fields, { aliases: 'Sister Mira', role: 'Keeper' });
      assert.deepEqual(r.entries[0].links, [{ targetId: 'x', kind: 'ally' }]);
    });

    await check('v4 entries pass aliases through, v1/v2 shapes stay intact', () => {
      const v4 = normalizeNotes({
        entries: [{ ...entry('v4', 'Mira'), aliases: ['Keeper'] }],
        general: 'v4',
      });
      assert.deepEqual(v4.entries[0].aliases, ['Keeper']);
      assert.equal(normalizeNotes('plain legacy').general, 'plain legacy');
      const v2 = normalizeNotes({ npcs: 'Gandalf', quests: 'Ring', loot: '', general: 'g', session: [] } as unknown as CharacterNotes);
      assert.equal(v2.entries.length, 2);
    });

    await check('serialize/deserialize round-trips aliases, fields.aliases and manual links', () => {
      const notes: CharacterNotes = {
        general: 'notes',
        entries: [
          { ...entry('a', 'Mira'), aliases: ['The Keeper'], fields: { aliases: 'Sister Mira' }, links: [{ targetId: 'b', kind: 'ally' }] },
          entry('b', 'Bell'),
        ],
      };
      const roundTrip = deserializeCharacter(serializeCharacter(makeCharacter(notes)));
      assert.deepEqual(roundTrip.notes.entries[0].aliases, ['The Keeper']);
      assert.deepEqual(roundTrip.notes.entries[0].fields, { aliases: 'Sister Mira' });
      assert.deepEqual(roundTrip.notes.entries[0].links, [{ targetId: 'b', kind: 'ally' }]);
      assert.equal(roundTrip.notes.entries[1].name, 'Bell');
    });

    await check('import normalizes legacy string notes before the network payload is serialized', () => {
      const notes: CharacterNotes = {
        general: 'legacy export',
        entries: [
          { ...entry('a', 'Mira'), aliases: ['Keeper'], links: [{ targetId: 'b', kind: 'ally' }] },
          entry('b', 'Bell'),
        ],
      };
      const imported = importCharacter(JSON.stringify({ ...makeCharacter(notes), id: 'old-export-id', passphraseHash: 'synthetic-hash', notes: JSON.stringify(notes) }));
      assert.equal(imported.id, undefined);
      assert.equal(imported.passphraseHash, undefined);
      assert.deepEqual(imported.notes, notes);
      assert.deepEqual(deserializeCharacter(serializeCharacter(imported)).notes, notes);
      assert.deepEqual(importCharacter(JSON.stringify(makeCharacter(notes))).notes, notes);
      assert.equal(importCharacter(JSON.stringify({ ...makeCharacter(notes), notes: 'a plain old note' })).notes.general, 'a plain old note');
    });
  }

  console.log('\n' + '='.repeat(64));
  console.log(`PASS — ${total} groups`);
}

main().catch((error: unknown) => {
  console.error(error);
  console.error('\nFAIL — notes-analysis checks failed');
  process.exit(1);
});
