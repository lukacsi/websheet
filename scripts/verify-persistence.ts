/**
 * Regression checks for the pure character persistence controller and draft
 * storage utilities. Run: pnpm verify:persistence
 *
 * No React, network, database or browser access. Uses manual promises/timers.
 */
import assert from 'node:assert/strict';
import type { Character } from '../src/types';
import { serializeCharacter } from '../src/utils/character-import';
import {
  CharacterPersistenceController,
  mergeExplicitPassphrase,
  type SaveRequest,
  type TimerApi,
  type PersistenceOptions,
} from '../src/utils/character-persistence';
import {
  characterDraftScope,
  clearDraft,
  clearDraftAtKey,
  createNewDraftScope,
  draftFingerprint,
  draftKey,
  getDraftWriterId,
  isDraftBaseChanged,
  legacyCharacterDraftKey,
  migrateDraft,
  readDraft,
  resolveDraftStorages,
  writeDraft,
  type DraftStorages,
  type StorageLike,
} from '../src/utils/character-draft';
import { listCharacterDrafts } from '../src/utils/character-draft-discovery';
import {
  adoptPreviewWriteBase,
  completePreviewWrite,
  getPreviewWriteBase,
  getPreviewWriteBaseVersion,
  resetPreviewWriteBases,
  storePreviewReadEtag,
  takePreviewReadEtag,
} from '../src/api/preview-write-base';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}`);
    console.error(error instanceof Error ? `    ${error.message}` : error);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function manualTimers(): { api: TimerApi; fire: () => void } {
  let callback: (() => void) | null = null;
  let handle = 0;
  return {
    api: {
      setTimeout(next) {
        callback = next;
        handle += 1;
        return handle;
      },
      clearTimeout() {
        callback = null;
      },
    },
    fire() {
      const next = callback;
      callback = null;
      next?.();
    },
  };
}

function makeCharacter(overrides: Partial<Character> = {}): Character {
  return {
    name: 'Test',
    edition: 'one',
    raceId: '',
    raceName: '',
    backgroundId: '',
    backgroundName: '',
    classes: [],
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    hp: 10,
    maxHp: 10,
    tempHp: 0,
    ac: 10,
    speed: { walk: 30 },
    initiative: 0,
    proficiencyBonus: 2,
    deathSaves: { successes: 0, failures: 0 },
    hitDice: [],
    conditions: [],
    exhaustionLevel: 0,
    savingThrowProficiencies: [],
    skillProficiencies: [],
    skillExpertise: [],
    armorProficiencies: [],
    weaponProficiencies: [],
    toolProficiencies: [],
    languages: ['Common'],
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
    level: 1,
    xp: 0,
    inspiration: false,
    notes: { entries: [], general: '' },
    ...overrides,
  };
}

interface SaveCall {
  request: SaveRequest;
  deferred: Deferred<{ id: string }>;
}

function persistentController(options: {
  character?: Character;
  isConflict?: (error: unknown) => boolean;
  writeDraft?: PersistenceOptions['writeDraft'];
  clearDraft?: (revision: number) => { ok: boolean; warning?: string };
  timers?: TimerApi;
} = {}) {
  const calls: SaveCall[] = [];
  const created: string[] = [];
  const savedRevisions: number[] = [];
  const controller = new CharacterPersistenceController(
    options.character ?? makeCharacter(),
    {
      save(request) {
        const pending = deferred<{ id: string }>();
        calls.push({ request, deferred: pending });
        return pending.promise;
      },
      isConflict: options.isConflict,
      timers: options.timers,
      writeDraft: options.writeDraft,
      clearDraft: options.clearDraft,
      onCreated: (id) => created.push(id),
      onSaved: (snapshot) => savedRevisions.push(snapshot.revision),
    },
  );
  return { controller, calls, created, savedRevisions };
}

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

function memoryStorages(): DraftStorages {
  return { local: new MemoryStorage(), session: new MemoryStorage() };
}

function tabStorages(local: StorageLike, tabId: string): DraftStorages {
  const session = new MemoryStorage();
  session.setItem('websheet:draft:v1:tab', tabId);
  return { local, session };
}

function writerController(
  scope: Parameters<typeof writeDraft>[0],
  storages: DraftStorages,
) {
  const calls: SaveCall[] = [];
  const controller = new CharacterPersistenceController(makeCharacter(), {
    save(request) {
      const pending = deferred<{ id: string }>();
      calls.push({ request, deferred: pending });
      return pending.promise;
    },
    writeDraft: (character, meta) => writeDraft(scope, character, meta, storages),
    clearDraft: (revision) => clearDraft(scope, revision, storages),
  });
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  return { controller, calls };
}

console.log('='.repeat(60));
console.log('character persistence and draft safety');
console.log('='.repeat(60));

await test('delayed write plus newer edits never marks the newer snapshot clean', async () => {
  const { controller, calls } = persistentController();
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'first' }));
  const drain = controller.saveNow();
  await tick();
  assert.equal(calls.length, 1);

  controller.change(makeCharacter({ name: 'second' }));
  calls[0].deferred.resolve({ id: 'char-1' });
  await tick();

  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.character.name, 'second');
  assert.equal(controller.getStatus().savedRevision, 1);
  assert.equal(controller.getStatus().revision, 2);
  assert.notEqual(controller.getStatus().state, 'saved');

  calls[1].deferred.resolve({ id: 'char-1' });
  await drain;
  assert.equal(controller.getStatus().state, 'saved');
  assert.equal(controller.getStatus().savedRevision, 2);
});

await test('queue coalesces to the latest serial write (no intermediate revision)', async () => {
  const { controller, calls } = persistentController();
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'one' }));
  const drain = controller.saveNow();
  await tick();
  controller.change(makeCharacter({ name: 'two' }));
  controller.change(makeCharacter({ name: 'three' }));

  calls[0].deferred.resolve({ id: 'char-1' });
  await tick();

  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.revision, 3);
  assert.equal(calls[1].request.character.name, 'three');
  calls[1].deferred.resolve({ id: 'char-1' });
  await drain;
  assert.equal(controller.getStatus().savedRevision, 3);
});

await test('explicit save passphrase merges without replacing newer notes', () => {
  const latest = makeCharacter({
    notes: { general: 'newer notes', entries: [] },
  });
  const provided = makeCharacter({
    notes: { general: 'older notes', entries: [] },
    passphraseHash: 'passphrase-hash',
  });
  const merged = mergeExplicitPassphrase(latest, provided);
  const payload = serializeCharacter(merged);
  assert.equal(payload.passphraseHash, 'passphrase-hash');
  assert.equal(payload.notes, JSON.stringify(latest.notes));
  assert.deepEqual(merged.notes, latest.notes);
});

await test('failed write keeps the latest draft and never clears it', async () => {
  const writes: Character[] = [];
  const clears: number[] = [];
  const { controller, calls } = persistentController({
    writeDraft: (character) => {
      writes.push(character);
      return { ok: true };
    },
    clearDraft: (revision) => {
      clears.push(revision);
      return { ok: true };
    },
  });
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'unsaved' }));
  const drain = controller.saveNow();
  await tick();
  calls[0].deferred.reject(new Error('network down'));
  await drain;

  assert.equal(controller.getStatus().state, 'error');
  assert.equal(controller.getStatus().revision, 1);
  assert.equal(controller.getStatus().savedRevision, 0);
  assert.equal(writes.at(-1)?.name, 'unsaved');
  assert.equal(clears.length, 0);
  assert.equal(controller.hasPending(), true);
});

await test('autosave debounce resets on each edit and writes the latest snapshot', async () => {
  const timers = manualTimers();
  let scheduled = 0;
  const api: TimerApi = {
    setTimeout(callback, ms) {
      scheduled += 1;
      return timers.api.setTimeout(callback, ms);
    },
    clearTimeout: (handle) => timers.api.clearTimeout(handle),
  };
  const { controller, calls } = persistentController({ timers: api, character: makeCharacter() });
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'one' }));
  controller.change(makeCharacter({ name: 'two' }));
  assert.equal(scheduled, 2);
  timers.fire();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].request.character.name, 'two');
  calls[0].deferred.resolve({ id: 'char-1' });
  await tick();
});

await test('stale conflict blocks blind resave; explicit retry writes latest', async () => {
  const timers = manualTimers();
  const { controller, calls } = persistentController({
    timers: timers.api,
    isConflict: (error) =>
      typeof error === 'object' && error !== null && 'status' in error && error.status === 409,
  });
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'local' }));
  const drain = controller.saveNow();
  await tick();
  calls[0].deferred.reject({ status: 409, data: { message: 'stale' } });
  await drain;
  assert.equal(controller.getStatus().state, 'conflict');

  controller.change(makeCharacter({ name: 'newer local' }));
  timers.fire();
  await tick();
  assert.equal(calls.length, 1, 'no blind auto-resave after conflict');

  const retry = controller.retry();
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.character.name, 'newer local');
  calls[1].deferred.resolve({ id: 'char-1' });
  await retry;
  assert.equal(controller.getStatus().state, 'saved');
});

await test('restoring a changed-base draft holds all later edits and exit flushes in conflict', async () => {
  const timers = manualTimers();
  const storages = memoryStorages();
  const scope = characterDraftScope('char-1', 'writer-1');
  const { controller, calls } = persistentController({ timers: timers.api, writeDraft: (character, meta) => writeDraft(scope, character, meta, storages) });
  controller.acceptServer('char-1', makeCharacter({ name: 'new remote base' }));
  controller.restore(makeCharacter({ name: 'old local draft' }), true);
  assert.equal(controller.getStatus().state, 'conflict');
  controller.change(makeCharacter({ name: 'draft plus another keystroke' }));
  timers.fire();
  await controller.flush();
  await controller.saveNow(false);
  assert.equal(calls.length, 0);
  const stored = readDraft(scope, storages);
  assert.equal(stored.status, 'valid');
  if (stored.status !== 'valid') throw new Error('Conflict draft missing');
  assert.equal(isDraftBaseChanged(stored.draft, makeCharacter({ name: 'new remote base' })), true, 'a second reload must still require explicit review');
  controller.acceptServer('char-1', makeCharacter({ name: 'explicitly adopted remote' }));
  assert.equal(controller.getStatus().state, 'saved');
});

await test('old record completion cannot mark a switched-in record clean', async () => {
  const timers = manualTimers();
  const { controller, calls } = persistentController({ timers: timers.api });
  controller.acceptServer('char-1', makeCharacter({ name: 'one' }));
  controller.change(makeCharacter({ name: 'one dirty' }));
  const first = controller.saveNow();
  await tick();

  controller.acceptServer('char-2', makeCharacter({ name: 'two' }));
  controller.change(makeCharacter({ name: 'two dirty' }));
  calls[0].deferred.resolve({ id: 'char-1' });
  await first;

  const status = controller.getStatus();
  assert.equal(status.savedId, 'char-2');
  assert.equal(status.revision, 1);
  assert.equal(status.savedRevision, 0);
  assert.notEqual(status.state, 'saved');

  timers.fire();
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.recordId, 'char-2');
  calls[1].deferred.resolve({ id: 'char-2' });
  await tick();
  assert.equal(controller.getStatus().state, 'saved');
});

await test('suspended controller never dispatches save or flush', async () => {
  const { controller, calls } = persistentController();
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'dirty' }));
  controller.suspend();
  await controller.saveNow();
  await controller.flush();
  assert.equal(calls.length, 0);
  assert.equal(controller.hasPending(), true);
});

await test('unmount suspension ignores an in-flight completion', async () => {
  const { controller, calls } = persistentController();
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'dirty' }));
  const drain = controller.saveNow();
  await tick();
  controller.suspend();
  calls[0].deferred.resolve({ id: 'char-1' });
  await drain;
  const status = controller.getStatus();
  assert.notEqual(status.state, 'saved');
  assert.equal(status.savedRevision, 0);
});

await test('new record creates once, binds id, then persists mid-flight edits', async () => {
  const { controller, calls, created } = persistentController();
  controller.change(makeCharacter({ name: 'draft one' }));
  const first = controller.saveNow();
  await tick();
  assert.equal(calls[0].request.recordId, null);

  controller.change(makeCharacter({ name: 'draft two' }));
  const second = controller.saveNow();
  await tick();
  assert.equal(calls.length, 1, 'only one POST while it is in flight');

  calls[0].deferred.resolve({ id: 'created-1' });
  await tick();
  assert.deepEqual(created, ['created-1']);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.recordId, 'created-1');
  assert.equal(calls[1].request.character.name, 'draft two');

  calls[1].deferred.resolve({ id: 'created-1' });
  await Promise.all([first, second]);
  assert.equal(controller.getStatus().savedId, 'created-1');
  assert.equal(controller.getStatus().savedRevision, 2);
  assert.equal(controller.getStatus().state, 'saved');
});

await test('hidden flush never creates an unsaved new record', async () => {
  const { controller, calls } = persistentController();
  controller.change(makeCharacter({ name: 'new draft' }));
  await controller.flush();
  assert.equal(calls.length, 0);
  assert.equal(controller.hasPending(), true);
});

await test('manual save on a clean record still performs one save', async () => {
  const { controller, calls } = persistentController();
  controller.acceptServer('char-1', makeCharacter({ name: 'clean' }));
  assert.equal(controller.getStatus().state, 'saved');
  const drain = controller.saveNow();
  await tick();
  assert.equal(calls.length, 1);
  calls[0].deferred.resolve({ id: 'char-1' });
  await drain;
  assert.equal(controller.getStatus().state, 'saved');
});

await test('old save completion cannot clear a newer draft', async () => {
  const clears: number[] = [];
  const { controller, calls } = persistentController({
    writeDraft: () => ({ ok: true }),
    clearDraft: (revision) => {
      clears.push(revision);
      return { ok: true };
    },
  });
  controller.acceptServer('char-1', makeCharacter({ name: 'base' }));
  controller.change(makeCharacter({ name: 'saved snapshot' }));
  const drain = controller.saveNow();
  await tick();
  controller.change(makeCharacter({ name: 'newer draft' }));
  calls[0].deferred.resolve({ id: 'char-1' });
  await tick();
  assert.deepEqual(clears, []);

  calls[1].deferred.resolve({ id: 'char-1' });
  await drain;
  assert.deepEqual(clears, [2]);
});

await test('two new tabs get separate session draft namespaces', () => {
  const first = memoryStorages();
  const second = memoryStorages();
  first.session?.setItem('websheet:draft:v1:tab', 'tab-a');
  second.session?.setItem('websheet:draft:v1:tab', 'tab-b');
  const scopeA = createNewDraftScope(first).scope;
  const scopeB = createNewDraftScope(second).scope;
  assert.notEqual(draftKey(scopeA), draftKey(scopeB));

  assert.equal(
    writeDraft(scopeA, makeCharacter({ name: 'tab a' }), {
      savedId: null,
      revision: 1,
      baseCharacter: null,
    }, first).ok,
    true,
  );
  assert.equal(
    writeDraft(scopeB, makeCharacter({ name: 'tab b' }), {
      savedId: null,
      revision: 1,
      baseCharacter: null,
    }, second).ok,
    true,
  );
  const readA = readDraft(scopeA, first);
  const readB = readDraft(scopeB, second);
  assert.equal(readA.status, 'valid');
  assert.equal(readB.status, 'valid');
  if (readA.status === 'valid' && readB.status === 'valid') {
    assert.equal(readA.draft.character.name, 'tab a');
    assert.equal(readB.draft.character.name, 'tab b');
  }
});

await test('per-writer drafts survive another tab save completion (even higher revision)', async () => {
  const local = new MemoryStorage();
  const storagesA = tabStorages(local, 'tab-a');
  const storagesB = tabStorages(local, 'tab-b');
  const scopeA = characterDraftScope('char-1', 'tab-a');
  const scopeB = characterDraftScope('char-1', 'tab-b');
  const tabA = writerController(scopeA, storagesA);
  const tabB = writerController(scopeB, storagesB);

  for (let index = 0; index < 10; index += 1) {
    tabA.controller.change(makeCharacter({ name: `A rev ${index}` }));
  }
  tabB.controller.change(makeCharacter({ name: 'B pending' }));
  const saveA = tabA.controller.saveNow();
  await tick();
  const saveB = tabB.controller.saveNow();
  await tick();

  tabA.calls[0].deferred.resolve({ id: 'char-1' });
  await saveA;
  tabB.calls[0].deferred.reject(new Error('offline'));
  await saveB;

  assert.equal(readDraft(scopeA, storagesA).status, 'none');
  assert.equal(local.getItem(draftKey(scopeA)), null);
  const draftB = readDraft(scopeB, storagesB);
  assert.equal(draftB.status, 'valid');
  if (draftB.status === 'valid') {
    assert.equal(draftB.draft.character.name, 'B pending');
    assert.equal(draftB.draft.revision, 1);
  }
  assert.notEqual(local.getItem(draftKey(scopeB)), null);
});

await test('identity, not revision, isolates same-revision writer drafts', () => {
  const local = new MemoryStorage();
  const storagesA = tabStorages(local, 'tab-a');
  const storagesB = tabStorages(local, 'tab-b');
  const scopeA = characterDraftScope('char-1', 'tab-a');
  const scopeB = characterDraftScope('char-1', 'tab-b');
  writeDraft(scopeA, makeCharacter({ name: 'A same revision' }), {
    savedId: 'char-1',
    revision: 5,
    baseCharacter: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  }, storagesA);
  writeDraft(scopeB, makeCharacter({ name: 'B same revision' }), {
    savedId: 'char-1',
    revision: 5,
    baseCharacter: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  }, storagesB);

  assert.equal(clearDraft(scopeA, 5, storagesA).cleared, true);
  const draftB = readDraft(scopeB, storagesB);
  assert.equal(draftB.status, 'valid');
  if (draftB.status === 'valid') assert.equal(draftB.draft.character.name, 'B same revision');
});

await test('a third tab can enumerate own, other and legacy drafts without mutating them', () => {
  const local = new MemoryStorage();
  const storagesA = tabStorages(local, 'tab-a');
  const storagesB = tabStorages(local, 'tab-b');
  const storagesC = tabStorages(local, 'tab-c');
  const scopeA = characterDraftScope('char-1', 'tab-a');
  const scopeB = characterDraftScope('char-1', 'tab-b');
  writeDraft(scopeA, makeCharacter({ name: 'A draft' }), {
    savedId: 'char-1',
    revision: 2,
    baseCharacter: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  }, storagesA);
  writeDraft(scopeB, makeCharacter({ name: 'B draft' }), {
    savedId: 'char-1',
    revision: 3,
    baseCharacter: null,
    savedAt: '2026-01-02T00:00:00.000Z',
  }, storagesB);
  local.setItem(legacyCharacterDraftKey('char-1'), JSON.stringify({
    version: 1,
    scope: 'character:char-1',
    savedId: 'char-1',
    savedAt: '2026-01-03T00:00:00.000Z',
    revision: 7,
    baseFingerprint: null,
    character: makeCharacter({ name: 'legacy draft' }),
  }));
  const before = new Map(local.data);

  const listing = listCharacterDrafts('char-1', storagesC);
  assert.deepEqual(
    listing.drafts.map((candidate) => candidate.owner).sort(),
    [null, 'tab-a', 'tab-b'].sort(),
  );
  assert.deepEqual(new Map(local.data), before);
  assert.equal(readDraft(scopeA, storagesA).status, 'valid');
  assert.equal(readDraft(scopeB, storagesB).status, 'valid');
  assert.equal(clearDraft(scopeA, undefined, storagesA).cleared, true);
  assert.notEqual(local.getItem(legacyCharacterDraftKey('char-1')), null);
});

await test('same-tab reload recovers its own writer key, not another tab draft', () => {
  const local = new MemoryStorage();
  const storagesA = tabStorages(local, 'tab-a');
  const storagesB = tabStorages(local, 'tab-b');
  const scopeA = characterDraftScope('char-1', 'tab-a');
  const scopeB = characterDraftScope('char-1', 'tab-b');
  writeDraft(scopeA, makeCharacter({ name: 'own draft' }), {
    savedId: 'char-1',
    revision: 1,
    baseCharacter: null,
  }, storagesA);
  writeDraft(scopeB, makeCharacter({ name: 'other draft' }), {
    savedId: 'char-1',
    revision: 9,
    baseCharacter: null,
  }, storagesB);

  const writer = getDraftWriterId(storagesA);
  assert.equal(writer.writerId, 'tab-a');
  const reloaded = readDraft(characterDraftScope('char-1', writer.writerId), storagesA);
  assert.equal(reloaded.status, 'valid');
  if (reloaded.status === 'valid') assert.equal(reloaded.draft.character.name, 'own draft');
});

await test('explicit discard is compare-and-clear guarded for the offered copy', () => {
  const local = new MemoryStorage();
  const storagesB = tabStorages(local, 'tab-b');
  const storagesC = tabStorages(local, 'tab-c');
  const scopeB = characterDraftScope('char-1', 'tab-b');
  writeDraft(scopeB, makeCharacter({ name: 'offered draft' }), {
    savedId: 'char-1',
    revision: 1,
    baseCharacter: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  }, storagesB);
  const listed = listCharacterDrafts('char-1', storagesC).drafts[0];
  writeDraft(scopeB, makeCharacter({ name: 'newer writer edit' }), {
    savedId: 'char-1',
    revision: 1,
    baseCharacter: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  }, storagesB);

  const guarded = clearDraftAtKey(
    listed.key,
    {
      owner: listed.owner,
      revision: listed.draft.revision,
      savedAt: listed.draft.savedAt,
      fingerprint: draftFingerprint(listed.draft),
    },
    'local',
    storagesB,
  );
  assert.equal(guarded.cleared, false);
  assert.match(guarded.warning ?? '', /changed since review/);
  const surviving = readDraft(scopeB, storagesB);
  assert.equal(surviving.status, 'valid');
  if (surviving.status === 'valid') {
    assert.equal(surviving.draft.revision, 1);
    assert.equal(surviving.draft.character.name, 'newer writer edit');
  }

  const refreshed = listCharacterDrafts('char-1', storagesC).drafts[0];
  const discarded = clearDraftAtKey(
    refreshed.key,
    {
      owner: refreshed.owner,
      revision: refreshed.draft.revision,
      savedAt: refreshed.draft.savedAt,
      fingerprint: draftFingerprint(refreshed.draft),
    },
    'local',
    storagesB,
  );
  assert.equal(discarded.cleared, true);
  assert.equal(readDraft(scopeB, storagesB).status, 'none');
});

await test('new-record migration moves only the creating tab draft', () => {
  const local = new MemoryStorage();
  const storagesA = tabStorages(local, 'tab-a');
  const storagesB = tabStorages(local, 'tab-b');
  const sourceA = createNewDraftScope(storagesA).scope;
  const sourceB = createNewDraftScope(storagesB).scope;
  writeDraft(sourceA, makeCharacter({ name: 'A new' }), {
    savedId: null,
    revision: 1,
    baseCharacter: null,
  }, storagesA);
  writeDraft(sourceB, makeCharacter({ name: 'B new' }), {
    savedId: null,
    revision: 1,
    baseCharacter: null,
  }, storagesB);

  assert.equal(migrateDraft(sourceA, 'created-1', storagesA).migrated, true);
  assert.equal(
    local.getItem(draftKey(characterDraftScope('created-1', 'tab-a'))) === null,
    false,
  );
  assert.equal(local.getItem(draftKey(characterDraftScope('created-1', 'tab-b'))), null);
  assert.equal(readDraft(sourceA, storagesA).status, 'none');
  const otherNew = readDraft(sourceB, storagesB);
  assert.equal(otherNew.status, 'valid');
  if (otherNew.status === 'valid') assert.equal(otherNew.draft.character.name, 'B new');
});

await test('draft recovery detects a changed server base and preserves the local copy', () => {
  const storages = memoryStorages();
  const scope = characterDraftScope('char-1', 'writer-a');
  const server = makeCharacter({ name: 'server base' });
  const local = makeCharacter({ name: 'local draft' });
  assert.equal(
    writeDraft(scope, local, { savedId: 'char-1', revision: 4, baseCharacter: server }, storages).ok,
    true,
  );
  const read = readDraft(scope, storages);
  assert.equal(read.status, 'valid');
  if (read.status !== 'valid') return;
  assert.equal(isDraftBaseChanged(read.draft, server), false);
  const changedServer = makeCharacter({ name: 'server moved' });
  assert.equal(isDraftBaseChanged(read.draft, changedServer), true);
  assert.equal(read.draft.character.name, 'local draft');
  assert.notEqual(storages.local?.getItem(draftKey(scope)), null);
});

await test('malformed, unknown-version, quota and blocked storage surface warnings', () => {
  const storages = memoryStorages();
  const scope = characterDraftScope('char-1', 'writer-a');
  storages.local?.setItem(draftKey(scope), '{not json');
  const malformed = readDraft(scope, storages);
  assert.equal(malformed.status, 'invalid');
  assert.match(malformed.status === 'invalid' ? malformed.warning : '', /not valid JSON/);

  storages.local?.setItem(draftKey(scope), JSON.stringify({
    version: 99,
    scope: 'character:char-1',
    savedId: 'char-1',
    savedAt: new Date().toISOString(),
    revision: 1,
    baseFingerprint: null,
    character: makeCharacter(),
  }));
  const unknown = readDraft(scope, storages);
  assert.equal(unknown.status, 'invalid');

  const quota: StorageLike = {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => {
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    },
    removeItem: () => undefined,
  };
  const quotaResult = writeDraft(
    scope,
    makeCharacter(),
    { savedId: 'char-1', revision: 1, baseCharacter: null },
    { local: quota, session: null },
  );
  assert.equal(quotaResult.ok, false);
  assert.match(quotaResult.warning ?? '', /full/);

  const blocked = readDraft(scope, { local: null, session: null });
  assert.equal(blocked.status, 'unavailable');
  assert.ok(blocked.status === 'unavailable' && blocked.warning.length > 0);
  const blockedWrite = writeDraft(
    scope,
    makeCharacter(),
    { savedId: 'char-1', revision: 1, baseCharacter: null },
    { local: null, session: null },
  );
  assert.equal(blockedWrite.ok, false);
  assert.ok((blockedWrite.warning ?? '').length > 0);
});

await test('new draft migrates to the created character key', () => {
  const storages = memoryStorages();
  storages.session?.setItem('websheet:draft:v1:tab', 'tab-migrate');
  const source = createNewDraftScope(storages).scope;
  const character = makeCharacter({ name: 'fresh draft' });
  writeDraft(source, character, { savedId: null, revision: 2, baseCharacter: null }, storages);

  const result = migrateDraft(source, 'created-9', storages);
  assert.equal(result.migrated, true);
  const moved = readDraft(characterDraftScope('created-9', 'tab-migrate'), storages);
  assert.equal(moved.status, 'valid');
  if (moved.status === 'valid') {
    assert.equal(moved.draft.savedId, 'created-9');
    assert.equal(moved.draft.character.name, 'fresh draft');
    assert.equal(moved.draft.revision, 2);
  }
  assert.equal(readDraft(source, storages).status, 'none');
});

await test('draft round-trip preserves nested user metadata without storing hashes', () => {
  const storages = memoryStorages();
  const scope = characterDraftScope('char-1', 'writer-a');
  const character = makeCharacter({
    passphraseHash: 'deadbeef',
    classes: [{
      classId: 'class-1',
      className: 'Warlock',
      classSource: 'XPHB',
      level: 5,
      rowId: 'row-a',
      edition: 'one',
      overrides: {
        hitDie: 8,
        pact: { slots: 2, slotLevel: 3 },
        spellcasting: {
          casterProgression: 'pact',
          spellSlotProgression: [[1]],
        },
      },
    }],
    spells: [{
      spellId: '',
      name: 'Custom Bolt',
      prepared: true,
      classKey: 'row-a',
      custom: { level: 1, school: 'V', description: 'kept', higherLevel: '2d6' },
    }],
    spellSlots: {
      max: [4, 2],
      used: [1, 0],
      manual: { max: [4, 2], pact: { max: 2, level: 3 } },
      calculated: { mode: 'manual', warnings: ['review'] },
      pact: { max: 2, used: 1, level: 3, classKey: 'row-a', origin: 'manual' },
      pactPools: [{ max: 2, used: 1, level: 3, classKey: 'row-a', origin: 'manual' }],
    },
    notes: {
      general: 'kept',
      entries: [{
        id: 'note-1',
        type: 'npc',
        name: 'Alias',
        aliases: ['Al', 'Ali'],
        detail: 'detail',
        tags: ['tag'],
        fields: {
          role: 'ally',
          secret: 'campaign secret',
          password: 'nested password',
          token: 'nested token',
        },
        links: [{ targetId: 'note-2', kind: 'ally' }],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      }],
    },
  });
  (character.spells[0].custom as unknown as Record<string, unknown>).tokenName = 'homebrew-token';
  assert.equal(
    writeDraft(scope, character, { savedId: 'char-1', revision: 1, baseCharacter: null }, storages).ok,
    true,
  );
  const read = readDraft(scope, storages);
  assert.equal(read.status, 'valid');
  if (read.status !== 'valid') return;
  const restored = read.draft.character;
  assert.deepEqual(restored.classes, character.classes);
  assert.deepEqual(restored.spells, character.spells);
  assert.deepEqual(restored.spellSlots, character.spellSlots);
  assert.deepEqual(restored.notes, character.notes);
  assert.equal('passphraseHash' in restored, false);
  assert.equal((storages.local?.getItem(draftKey(scope)) ?? '').includes('deadbeef'), false);
});

await test('network payload whitelist omits PB system fields but keeps additive data', () => {
  const character = makeCharacter({
    id: 'char-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    classes: [{ classId: 'c', className: 'Fighter', level: 1, rowId: 'row', overrides: { hitDie: 10 } }],
    notes: { general: 'x', entries: [] },
  });
  const payload = serializeCharacter(character);
  assert.equal('id' in payload, false);
  assert.equal('createdAt' in payload, false);
  assert.equal('updatedAt' in payload, false);
  assert.deepEqual(payload.classes, character.classes);
  assert.equal(payload.notes, JSON.stringify(character.notes));
});

await test('captured preview read ETag never changes the write base until adopted', () => {
  resetPreviewWriteBases();
  storePreviewReadEtag('read-1', '"remote"');
  assert.equal(getPreviewWriteBase('char-1'), undefined);
  assert.equal(takePreviewReadEtag('read-1'), '"remote"');
  assert.equal(takePreviewReadEtag('read-1'), null);
  adoptPreviewWriteBase('char-1', '"adopted"');
  assert.equal(getPreviewWriteBase('char-1'), '"adopted"');
  resetPreviewWriteBases();
  assert.equal(getPreviewWriteBase('char-1'), undefined);
});

await test('older write completion cannot replace a newer adopted base', () => {
  resetPreviewWriteBases();
  adoptPreviewWriteBase('char-1', '"first"');
  const staleVersion = getPreviewWriteBaseVersion('char-1');
  adoptPreviewWriteBase('char-1', '"reviewed"');
  assert.equal(completePreviewWrite('char-1', '"old-write"', staleVersion), false);
  assert.equal(getPreviewWriteBase('char-1'), '"reviewed"');
  assert.equal(
    completePreviewWrite('char-1', '"new-write"', getPreviewWriteBaseVersion('char-1')),
    true,
  );
  assert.equal(getPreviewWriteBase('char-1'), '"new-write"');
  resetPreviewWriteBases();
});

await test('safe storage resolver never throws in a non-browser runtime', () => {
  const storages = resolveDraftStorages();
  assert.equal(typeof storages.local, 'object');
  assert.equal(typeof storages.session, 'object');
});

await test('explicit discard clears only the current draft scope', () => {
  const storages = memoryStorages();
  const scope = characterDraftScope('char-1', 'writer-a');
  writeDraft(scope, makeCharacter({ name: 'keep?' }), {
    savedId: 'char-1',
    revision: 1,
    baseCharacter: null,
  }, storages);
  assert.equal(clearDraft(scope, undefined, storages).cleared, true);
  assert.equal(readDraft(scope, storages).status, 'none');
});

console.log('='.repeat(60));
console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
