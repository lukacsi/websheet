import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export interface PreviewCatalogIds {
  monkClassId: string;
  shadowSubclassId: string;
  humanRaceId: string;
  acolyteBackgroundId: string;
  wizardClassId: string;
  evokerSubclassId: string;
  clericClassId: string;
  lifeDomainSubclassId: string;
}

export interface PreviewFixture {
  name: string;
  passphrase?: string;
  data: Record<string, unknown>;
}

interface CatalogRow {
  id: string;
  name?: string;
}

function queryOne(dbPath: string, sql: string, label: string): string {
  const raw = execFileSync('sqlite3', ['-json', dbPath, sql], { encoding: 'utf8' }).trim();
  if (!raw) throw new Error(`Preview catalog is missing ${label}`);
  const rows = JSON.parse(raw) as CatalogRow[];
  const id = rows[0]?.id;
  if (!id) throw new Error(`Preview catalog returned no id for ${label}`);
  return id;
}

/**
 * Discover class/subclass ids from the copied catalogue database only. These
 * are catalogue record ids, never character ids and never read from the
 * original checkout's database.
 */
export function loadCatalogIds(dbPath: string): PreviewCatalogIds {
  return {
    monkClassId: queryOne(
      dbPath,
      "select id from classes where name='Monk' and edition='one' order by id limit 1;",
      'Monk (2024)',
    ),
    shadowSubclassId: queryOne(
      dbPath,
      "select id from subclasses where name='Warrior of Shadow' and className='Monk' and classSource='XPHB' and edition='one' order by id limit 1;",
      'Warrior of Shadow (2024 Monk)',
    ),
    humanRaceId: queryOne(
      dbPath,
      "select id from races where name='Human' and edition='one' order by id limit 1;",
      'Human (2024)',
    ),
    acolyteBackgroundId: queryOne(
      dbPath,
      "select id from backgrounds where name='Acolyte' and edition='one' order by id limit 1;",
      'Acolyte (2024)',
    ),
    wizardClassId: queryOne(
      dbPath,
      "select id from classes where name='Wizard' and edition='one' order by id limit 1;",
      'Wizard (2024)',
    ),
    evokerSubclassId: queryOne(
      dbPath,
      "select id from subclasses where name='Evoker' and className='Wizard' and classSource='XPHB' and edition='one' order by id limit 1;",
      'Evoker (2024 Wizard)',
    ),
    clericClassId: queryOne(
      dbPath,
      "select id from classes where name='Cleric' and edition='one' order by id limit 1;",
      'Cleric (2024)',
    ),
    lifeDomainSubclassId: queryOne(
      dbPath,
      "select id from subclasses where name='Life Domain' and className='Cleric' and classSource='XPHB' and edition='one' order by id limit 1;",
      'Life Domain (2024 Cleric)',
    ),
  };
}

const FIXTURE_TIME = '2026-01-01T00:00:00.000Z';
const PREVIEW_PASSPHRASE = 'preview';
const PREVIEW_PASSPHRASE_HASH = createHash('sha256').update(PREVIEW_PASSPHRASE).digest('hex');

function pingBoNotes() {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const npcId = '22222222-2222-4222-8222-222222222222';
  const locationId = '33333333-3333-4333-8333-333333333333';
  const questId = '44444444-4444-4444-8444-444444444444';
  const lootId = '55555555-5555-4555-8555-555555555555';

  return {
    general: [
      '# Preview scratchpad (TESTCOPY)',
      '',
      'Synthetic notes for the isolated preview. Nothing here is live campaign data.',
      '',
      'Mira Voss keeps the Lantern Vault and knows the old story of the Tidesong Bell.',
    ].join('\n'),
    entries: [
      {
        id: sessionId,
        type: 'session',
        name: 'Session 01 — The Lantern Vault (TESTCOPY)',
        detail: [
          '## Session 01 (TESTCOPY)',
          '',
          'The party met Mira Voss at the Lantern Vault. She asked about the Tidesong Bell.',
          '',
          '- [ ] Recover the bell from the tide-ward',
          '- [x] Ask the Keeper about the drowned stair',
        ].join('\n'),
        tags: ['preview', 'session'],
        links: [
          { targetId: npcId, kind: 'contains' },
          { targetId: locationId, kind: 'contains' },
          { targetId: questId, kind: 'contains' },
          { targetId: lootId, kind: 'contains' },
        ],
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
      {
        id: npcId,
        type: 'npc',
        name: 'Mira Voss (TESTCOPY)',
        detail:
          'Keeper of the Lantern Vault. Fictional preview NPC. Mentions Tidesong Bell and the Drowned Stair.',
        tags: ['preview', 'npc'],
        fields: {
          aliases: 'Mira Voss, The Keeper, Keeper, Sister Mira',
          role: 'Keeper of the Lantern Vault',
        },
        links: [
          { targetId: questId, kind: 'ally' },
          { targetId: locationId, kind: 'visited' },
        ],
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
      {
        id: locationId,
        type: 'location',
        name: 'Lantern Vault (TESTCOPY)',
        detail:
          'A fictional tidal archive. Alias: the Drowned Stair. See also Mira Voss.',
        tags: ['preview', 'location'],
        fields: { aliases: 'Lantern Vault, The Drowned Stair, Drowned Stair' },
        links: [{ targetId: npcId, kind: 'home-of' }],
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
      {
        id: questId,
        type: 'quest',
        name: 'Recover the Tidesong Bell (TESTCOPY)',
        detail:
          'Fictional quest. Find the Tidesong Bell before the tide turns. Ask Mira Voss for the ward-word.',
        tags: ['preview', 'quest'],
        fields: { aliases: 'Recover the Tidesong Bell' },
        links: [{ targetId: lootId, kind: 'rewards' }],
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
      {
        id: lootId,
        type: 'loot',
        name: 'Tidesong Bell (TESTCOPY)',
        detail:
          'A fictional brass bell that hums with a fake tide. Related to Lantern Vault.',
        tags: ['preview', 'loot'],
        fields: { aliases: 'Tidesong Bell, The Bell, Tide Bell' },
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
    ],
  };
}

function casterNotes() {
  return {
    general: [
      '# Synthetic caster notes (TESTCOPY)',
      '',
      'Prepared for later multiclass and spellcasting UI checks. All names are fictional.',
      '',
      'Aster Vex studies tide-signs at the Lantern Vault.',
    ].join('\n'),
    entries: [
      {
        id: '66666666-6666-4666-8666-666666666666',
        type: 'note',
        name: 'Spellbook scraps (TESTCOPY)',
        detail:
          'Fictional spellbook notes. Aster Vex is a Wizard 3 / Cleric 2 multiclass fixture.',
        tags: ['preview', 'caster'],
        fields: { aliases: 'Aster Vex, Aster, The Tide-Scribe' },
        createdAt: FIXTURE_TIME,
        updatedAt: FIXTURE_TIME,
      },
    ],
  };
}

export function buildPreviewFixtures(catalog: PreviewCatalogIds): PreviewFixture[] {
  return [
    {
      name: 'Ping Bo (TESTCOPY)',
      passphrase: PREVIEW_PASSPHRASE,
      data: {
        name: 'Ping Bo (TESTCOPY)',
        passphraseHash: PREVIEW_PASSPHRASE_HASH,
        edition: 'one',
        playerName: 'Preview Player (TESTCOPY)',
        raceId: catalog.humanRaceId,
        raceName: 'Human',
        backgroundId: catalog.acolyteBackgroundId,
        backgroundName: 'Acolyte',
        classes: [
          {
            classId: catalog.monkClassId,
            className: 'Monk',
            subclassId: catalog.shadowSubclassId,
            subclassName: 'Warrior of Shadow',
            level: 6,
          },
        ],
        alignment: 'Lawful Neutral',
        abilities: { str: 10, dex: 17, con: 14, int: 12, wis: 16, cha: 8 },
        hp: 42,
        maxHp: 63,
        tempHp: 5,
        ac: 16,
        speed: { walk: 40 },
        initiative: 3,
        proficiencyBonus: 3,
        deathSaves: { successes: 0, failures: 0 },
        hitDice: [{ die: 8, total: 6, used: 0 }],
        conditions: [],
        exhaustionLevel: 0,
        savingThrowProficiencies: ['str', 'dex'],
        skillProficiencies: ['acrobatics', 'stealth', 'insight', 'religion'],
        skillExpertise: ['stealth'],
        armorProficiencies: [],
        weaponProficiencies: ['Simple weapons', 'Martial weapons'],
        toolProficiencies: ["Calligrapher's supplies"],
        languages: ['Common', 'Elvish'],
        spellSlots: { max: [], used: [] },
        spells: [],
        items: [
          { itemId: '', name: 'Quarterstaff (TESTCOPY)', quantity: 1, equipped: true, attuned: false },
          { itemId: '', name: 'Traveler\'s clothes (TESTCOPY)', quantity: 1, equipped: true, attuned: false },
        ],
        currency: { cp: 0, sp: 0, ep: 0, gp: 12, pp: 0 },
        attunementSlots: 3,
        attacks: [
          { name: 'Unarmed strike (TESTCOPY)', attackBonus: '+6', damage: '1d8+3 bludgeoning' },
          { name: 'Quarterstaff (TESTCOPY)', attackBonus: '+3', damage: '1d6 bludgeoning' },
        ],
        actionUsed: false,
        bonusActionUsed: false,
        reactionUsed: false,
        movementUsed: 0,
        pinnedCombatFeatures: [],
        pinnedCombatSpells: [],
        featureIds: [],
        featureChoices: {},
        feats: [],
        resources: [{ name: 'Focus', max: 6, used: 0, resetsOn: 'short' }],
        personalityTraits: 'Watches the tide before speaking (TESTCOPY).',
        ideals: 'A promise kept is a lantern lit (TESTCOPY).',
        bonds: 'Owes the Lantern Vault a fictional debt (TESTCOPY).',
        flaws: 'Trusts old maps too much (TESTCOPY).',
        appearance: {
          age: '34',
          height: "5'9\"",
          weight: '150 lb',
          eyes: 'Grey',
          skin: 'Weathered',
          hair: 'Black',
        },
        backstory:
          'Ping Bo is a synthetic preview fixture. Monk 6 (Warrior of Shadow), HP 42/63 with 5 temporary HP, and 6 Focus.',
        alliesAndOrganizations: 'The Lantern Vault (fictional, TESTCOPY).',
        additionalFeaturesAndTraits: 'Preview-only manual note. No live character data.',
        level: 6,
        xp: 14000,
        inspiration: true,
        notes: JSON.stringify(pingBoNotes()),
        portraitUrl: '',
      },
    },
    {
      name: 'Aster Vex (TESTCOPY)',
      data: {
        name: 'Aster Vex (TESTCOPY)',
        edition: 'one',
        playerName: 'Preview Player (TESTCOPY)',
        raceId: catalog.humanRaceId,
        raceName: 'Human',
        backgroundId: catalog.acolyteBackgroundId,
        backgroundName: 'Acolyte',
        classes: [
          {
            classId: catalog.wizardClassId,
            className: 'Wizard',
            subclassId: catalog.evokerSubclassId,
            subclassName: 'Evoker',
            level: 3,
          },
          {
            classId: catalog.clericClassId,
            className: 'Cleric',
            subclassId: catalog.lifeDomainSubclassId,
            subclassName: 'Life Domain',
            level: 2,
          },
        ],
        alignment: 'Neutral Good',
        abilities: { str: 8, dex: 14, con: 12, int: 17, wis: 13, cha: 10 },
        hp: 32,
        maxHp: 32,
        tempHp: 0,
        ac: 12,
        speed: { walk: 30 },
        initiative: 2,
        proficiencyBonus: 3,
        deathSaves: { successes: 0, failures: 0 },
        hitDice: [
          { die: 6, total: 3, used: 0 },
          { die: 8, total: 2, used: 0 },
        ],
        conditions: [],
        exhaustionLevel: 0,
        savingThrowProficiencies: ['int', 'wis'],
        skillProficiencies: ['arcana', 'history', 'insight', 'medicine'],
        skillExpertise: [],
        armorProficiencies: ['Light armor'],
        weaponProficiencies: ['Simple weapons'],
        toolProficiencies: ["Calligrapher's supplies"],
        languages: ['Common', 'Celestial'],
        spellcastingAbility: 'int',
        spellSlots: { max: [4, 3, 2], used: [0, 0, 0] },
        spells: [],
        items: [
          { itemId: '', name: 'Spellbook (TESTCOPY)', quantity: 1, equipped: true, attuned: false },
        ],
        currency: { cp: 0, sp: 0, ep: 0, gp: 25, pp: 0 },
        attunementSlots: 3,
        attacks: [
          { name: 'Dagger (TESTCOPY)', attackBonus: '+5', damage: '1d4+2 piercing' },
        ],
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
        personalityTraits: 'Catalogues everything (TESTCOPY).',
        ideals: 'Knowledge should be shared (TESTCOPY).',
        bonds: 'The Lantern Vault archive (fictional, TESTCOPY).',
        flaws: 'Talks to books (TESTCOPY).',
        appearance: {
          age: '27',
          height: "5'6\"",
          weight: '130 lb',
          eyes: 'Green',
          skin: 'Pale',
          hair: 'Copper',
        },
        backstory:
          'Aster Vex is a synthetic Wizard 3 / Cleric 2 preview fixture for later multiclass and spellcasting UI work.',
        alliesAndOrganizations: 'The Lantern Vault (fictional, TESTCOPY).',
        additionalFeaturesAndTraits: 'Preview-only caster fixture. No live character data.',
        level: 5,
        xp: 6500,
        inspiration: false,
        notes: JSON.stringify(casterNotes()),
        portraitUrl: '',
      },
    },
  ];
}
