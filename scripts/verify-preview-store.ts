/**
 * Owned preview store checks.
 *
 * Uses temporary roots, the worktree's read-only Git HEAD catalogue, sqlite3,
 * and a spawned harmless child process. It never reads/copies `.env.ai`,
 * `.preview-ai/`, the original checkout, or any live database. The only Docker
 * calls are none: image pinning is tested through the pure selection helpers.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePreviewBffConfig } from '../server/preview/config';
import {
  PREVIEW_NOTES_FIELD_CAP,
  PreviewStoreError,
  assertNotOriginalCheckout,
  chooseLaunchImage,
  createOwnedStore,
  ensureNotesFieldCapacity,
  inspectPreviewStore,
  previewStorePaths,
  readFixtureMetadata,
  requirePinnedImage,
  resetOwnedStore,
  resolvePreviewWorktreeRoot,
  writeFixtureMetadata,
  type PreviewStoreMarker,
} from '../server/preview/store';
import {
  assertStateBelongsToRoot,
  containerOwnershipMatches,
  processMatchesRecorded,
  readPreviewState,
  readProcessStartTime,
  writePreviewState,
  type PreviewState,
} from './preview-instance';

const WORKTREE = resolvePreviewWorktreeRoot(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
);
const IMAGE_A = `sha256:${'a'.repeat(64)}`;
const IMAGE_B = `sha256:${'b'.repeat(64)}`;
const GIT_HEAD = 'c'.repeat(40);
const tempRoots: string[] = [];

function freshRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'websheet-preview-store-'));
  tempRoots.push(root);
  return root;
}

function hashFile(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function makeStore(root: string): PreviewStoreMarker {
  return createOwnedStore({
    paths: previewStorePaths(root),
    imageId: IMAGE_A,
    sourceDb,
    gitHead: GIT_HEAD,
    now: new Date('2026-01-01T00:00:00.000Z'),
  });
}

function sqlite(db: string, sql: string): void {
  execFileSync('sqlite3', [db, sql], { stdio: ['ignore', 'pipe', 'pipe'] });
}

function sqliteJson(db: string, sql: string): Array<Record<string, unknown>> {
  const raw = execFileSync('sqlite3', ['-json', db, sql], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
}

const NOTES_MAX_SQL = `select json_extract(f.value,'$.max') as max from _collections c, json_each(c.fields) f where c.name='characters' and json_extract(f.value,'$.name')='notes';`;

function notesMax(db: string): number | null {
  const rows = sqliteJson(db, NOTES_MAX_SQL);
  return rows.length === 1 && typeof rows[0].max === 'number' ? rows[0].max : null;
}

function setNotesField(db: string, property: 'max' | 'type', value: number | string): void {
  const literal = typeof value === 'number' ? String(value) : `'${value}'`;
  sqlite(
    db,
    `update _collections set fields = json_set(fields, (select '$[' || f.key || '].${property}' from json_each(fields) f where json_extract(f.value,'$.name')='notes'), ${literal}) where name='characters';`,
  );
}

function insertCharacter(db: string, id: string): void {
  sqlite(
    db,
    `insert into characters (id, name, edition, abilities, notes) values ('${id}', 'Synthetic ${id}', 'classic', '{}', 'record-${id}');`,
  );
}

function characterRecords(db: string): Array<Record<string, unknown>> {
  return sqliteJson(db, 'select * from characters order by id;');
}

function collectionMetadata(db: string): Array<Record<string, unknown>> {
  const rows = sqliteJson(db, 'select * from _collections order by id;');
  for (const row of rows) {
    if (row.name !== 'characters' || typeof row.fields !== 'string') continue;
    const fields = JSON.parse(row.fields) as Array<Record<string, unknown>>;
    for (const field of fields) {
      if (field.name === 'notes') field.max = 'normalised';
    }
    row.fields = JSON.stringify(fields);
  }
  return rows;
}

function expectStoreError(task: () => unknown, code: string): void {
  assert.throws(task, (error: unknown) => {
    assert.ok(error instanceof PreviewStoreError, `expected PreviewStoreError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}

let failed = 0;
let total = 0;
async function check(label: string, task: () => Promise<void> | void): Promise<void> {
  total += 1;
  try {
    await task();
    console.log(`  ok   ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const sourceDb = execFileSync('git', ['-C', WORKTREE, 'show', 'HEAD:pb_data/data.db'], {
  encoding: 'buffer',
  maxBuffer: 64 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
});
if (!Buffer.isBuffer(sourceDb) || sourceDb.length === 0) {
  throw new Error('Could not read the worktree Git HEAD catalogue database');
}

console.log('='.repeat(64));
console.log('owned preview store checks (temp roots, Git HEAD catalogue, no Docker)');
console.log('='.repeat(64));

await check('worktree root guard resolves the linked implementation worktree', () => {
  assert.equal(WORKTREE, realpathSync(WORKTREE));
  assert.equal(resolvePreviewWorktreeRoot(WORKTREE), WORKTREE);
  assertNotOriginalCheckout(
    '/tmp/worktrees/websheet-session-workspace',
    '/tmp/worktrees/websheet/.git',
  );
  assert.throws(
    () => assertNotOriginalCheckout('/tmp/worktrees/websheet', '/tmp/worktrees/websheet/.git'),
    (error: unknown) => error instanceof PreviewStoreError && error.code === 'original_checkout',
  );
});

await check('initialize once from Git HEAD and reuse without touching data', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  const marker = makeStore(root);
  assert.equal(marker.kind, 'websheet-preview-store');
  assert.equal(marker.version, 1);
  assert.equal(marker.root, realpathSync(root));
  assert.equal(marker.imageId, IMAGE_A);
  assert.equal(marker.gitHead, GIT_HEAD);

  const inspection = inspectPreviewStore(paths);
  assert.equal(inspection.state, 'owned');
  assert.equal(readFixtureMetadata(paths.dbPath).length, 0);
  const hashBefore = hashFile(paths.dbPath);
  assert.equal(inspectPreviewStore(paths).state, 'owned');
  assert.equal(readFixtureMetadata(paths.dbPath).length, 0);
  assert.equal(hashFile(paths.dbPath), hashBefore);
  expectStoreError(() => makeStore(root), 'store_already_exists');
});

await check('unmarked nonempty store is rejected and not erased', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  mkdirSync(paths.pbDataDir, { recursive: true });
  writeFileSync(paths.dbPath, 'not-a-real-database');
  assert.equal(inspectPreviewStore(paths).state, 'unmarked');
  expectStoreError(
    () => createOwnedStore({ paths, imageId: IMAGE_A, sourceDb, gitHead: GIT_HEAD }),
    'store_already_exists',
  );
  assert.equal(existsSync(paths.dbPath), true);
  assert.equal(readFileSync(paths.dbPath, 'utf8'), 'not-a-real-database');
});

await check('foreign marker is rejected and not erased', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  const marker = JSON.parse(readFileSync(paths.markerPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(paths.markerPath, JSON.stringify({ ...marker, root: '/tmp/foreign-preview-root' }));
  expectStoreError(() => inspectPreviewStore(paths), 'foreign_store');
  expectStoreError(() => resetOwnedStore({ paths, assertInactive: () => undefined }), 'foreign_store');
  assert.equal(existsSync(paths.dbPath), true);
});

await check('symlink-escaped store is rejected and the outside target is untouched', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  const outside = freshRoot();
  const outsidePb = path.join(outside, 'pb_data');
  mkdirSync(outsidePb);
  writeFileSync(path.join(outsidePb, 'data.db'), 'outside');
  mkdirSync(paths.previewDir);
  symlinkSync(outsidePb, paths.pbDataDir, 'dir');
  expectStoreError(() => inspectPreviewStore(paths), 'symlink_escape');
  expectStoreError(() => ensureNotesFieldCapacity(paths), 'symlink_escape');
  assert.equal(readFileSync(path.join(outsidePb, 'data.db'), 'utf8'), 'outside');
});

await check('explicit reset removes only the owned store and keeps fake key/ledger', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  writeFileSync(paths.keyPath, 'WEBSHEET_DEEPINFRA_API_KEY=fake-test-value\n');
  mkdirSync(paths.aiDir);
  writeFileSync(path.join(paths.aiDir, 'ledger.json'), '{"fake":"ledger"}\n');
  const result = resetOwnedStore({ paths, assertInactive: () => undefined });
  assert.equal(result.previousImageId, IMAGE_A);
  assert.equal(inspectPreviewStore(paths).state, 'absent');
  assert.equal(existsSync(paths.dbPath), false);
  assert.equal(existsSync(paths.markerPath), false);
  assert.equal(readFileSync(paths.keyPath, 'utf8'), 'WEBSHEET_DEEPINFRA_API_KEY=fake-test-value\n');
  assert.equal(readFileSync(path.join(paths.aiDir, 'ledger.json'), 'utf8'), '{"fake":"ledger"}\n');
});

await check('reset is refused while active and leaves the store intact', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  const hashBefore = hashFile(paths.dbPath);
  expectStoreError(
    () =>
      resetOwnedStore({
        paths,
        assertInactive: () => {
          throw new PreviewStoreError('store_already_exists', 'active');
        },
      }),
    'store_already_exists',
  );
  assert.equal(hashFile(paths.dbPath), hashBefore);
  assert.equal(inspectPreviewStore(paths).state, 'owned');
});

await check('notes capacity raises default and small limits without touching records or metadata', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  insertCharacter(paths.dbPath, 'notescap0000001');
  insertCharacter(paths.dbPath, 'notescap0000002');
  assert.equal(notesMax(paths.dbPath), 0);
  const metadataBefore = collectionMetadata(paths.dbPath);
  const recordsBefore = characterRecords(paths.dbPath);

  const first = ensureNotesFieldCapacity(paths);
  assert.deepEqual(first, { changed: true, max: PREVIEW_NOTES_FIELD_CAP });
  assert.equal(notesMax(paths.dbPath), PREVIEW_NOTES_FIELD_CAP);
  assert.deepEqual(collectionMetadata(paths.dbPath), metadataBefore);
  assert.deepEqual(characterRecords(paths.dbPath), recordsBefore);

  setNotesField(paths.dbPath, 'max', 5000);
  const second = ensureNotesFieldCapacity(paths);
  assert.deepEqual(second, { changed: true, max: PREVIEW_NOTES_FIELD_CAP });
  assert.equal(notesMax(paths.dbPath), PREVIEW_NOTES_FIELD_CAP);
  assert.deepEqual(characterRecords(paths.dbPath), recordsBefore);
});

await check('notes capacity repeat is a no-op with a stable store hash', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  insertCharacter(paths.dbPath, 'notescap0000003');
  ensureNotesFieldCapacity(paths);
  const hashBefore = hashFile(paths.dbPath);
  const recordsBefore = characterRecords(paths.dbPath);
  const metadataBefore = collectionMetadata(paths.dbPath);

  assert.deepEqual(ensureNotesFieldCapacity(paths), {
    changed: false,
    max: PREVIEW_NOTES_FIELD_CAP,
  });
  assert.equal(hashFile(paths.dbPath), hashBefore);
  assert.deepEqual(characterRecords(paths.dbPath), recordsBefore);
  assert.deepEqual(collectionMetadata(paths.dbPath), metadataBefore);
});

await check('notes capacity never reduces a larger explicit cap', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  setNotesField(paths.dbPath, 'max', PREVIEW_NOTES_FIELD_CAP * 2);
  const hashBefore = hashFile(paths.dbPath);

  assert.deepEqual(ensureNotesFieldCapacity(paths), {
    changed: false,
    max: PREVIEW_NOTES_FIELD_CAP * 2,
  });
  assert.equal(notesMax(paths.dbPath), PREVIEW_NOTES_FIELD_CAP * 2);
  assert.equal(hashFile(paths.dbPath), hashBefore);
});

await check('foreign, unmarked, and unsupported stores are refused unchanged', () => {
  const unmarkedRoot = freshRoot();
  const unmarkedPaths = previewStorePaths(unmarkedRoot);
  mkdirSync(unmarkedPaths.pbDataDir, { recursive: true });
  writeFileSync(unmarkedPaths.dbPath, sourceDb);
  const unmarkedHash = hashFile(unmarkedPaths.dbPath);
  expectStoreError(() => ensureNotesFieldCapacity(unmarkedPaths), 'unmarked_store');
  assert.equal(hashFile(unmarkedPaths.dbPath), unmarkedHash);

  const foreignRoot = freshRoot();
  const foreignPaths = previewStorePaths(foreignRoot);
  makeStore(foreignRoot);
  const foreignMarker = JSON.parse(readFileSync(foreignPaths.markerPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    foreignPaths.markerPath,
    JSON.stringify({ ...foreignMarker, root: '/tmp/foreign-preview-root' }),
  );
  const foreignHash = hashFile(foreignPaths.dbPath);
  expectStoreError(() => ensureNotesFieldCapacity(foreignPaths), 'foreign_store');
  assert.equal(hashFile(foreignPaths.dbPath), foreignHash);

  const unsupportedRoot = freshRoot();
  const unsupportedPaths = previewStorePaths(unsupportedRoot);
  makeStore(unsupportedRoot);
  sqlite(
    unsupportedPaths.dbPath,
    "update _collections set fields = (select json_group_array(value) from json_each(fields) where json_extract(value,'$.name') <> 'notes') where name='characters';",
  );
  const unsupportedHash = hashFile(unsupportedPaths.dbPath);
  expectStoreError(() => ensureNotesFieldCapacity(unsupportedPaths), 'invalid_metadata');
  assert.equal(hashFile(unsupportedPaths.dbPath), unsupportedHash);

  const invalidRoot = freshRoot();
  const invalidPaths = previewStorePaths(invalidRoot);
  makeStore(invalidRoot);
  sqlite(invalidPaths.dbPath, "update _collections set fields = 'not-json' where name='characters';");
  const invalidHash = hashFile(invalidPaths.dbPath);
  expectStoreError(() => ensureNotesFieldCapacity(invalidPaths), 'invalid_metadata');
  assert.equal(hashFile(invalidPaths.dbPath), invalidHash);
});

await check('marker image pin wins over a changed current tag and missing image fails closed', () => {
  const marker: PreviewStoreMarker = {
    kind: 'websheet-preview-store',
    version: 1,
    root: '/tmp/preview-root',
    imageId: IMAGE_A,
    gitHead: GIT_HEAD,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(chooseLaunchImage(marker, () => IMAGE_B), IMAGE_A);
  assert.equal(chooseLaunchImage(null, () => IMAGE_B), IMAGE_B);
  assert.equal(requirePinnedImage(IMAGE_A, () => true), IMAGE_A);
  expectStoreError(() => requirePinnedImage(IMAGE_A, () => false), 'invalid_image');
  expectStoreError(() => requirePinnedImage('latest', () => true), 'invalid_image');
});

await check('empty owned store metadata is allowed and blank creation config remains strict', () => {
  const root = freshRoot();
  const paths = previewStorePaths(root);
  makeStore(root);
  assert.deepEqual(readFixtureMetadata(paths.dbPath), []);
  writeFixtureMetadata(paths, { monkClassId: 'classid000000001' }, []);
  const fixtures = JSON.parse(readFileSync(paths.fixturesPath, 'utf8')) as { characters: unknown[] };
  assert.deepEqual(fixtures.characters, []);
  const config = parsePreviewBffConfig({ PREVIEW_CAP: 'a'.repeat(16) });
  assert.deepEqual(config.fixtureCharacterIds, []);
  assert.throws(() =>
    parsePreviewBffConfig({
      PREVIEW_CAP: 'a'.repeat(16),
      PREVIEW_FIXTURE_IDS: 'not a valid id',
    }),
  );
});

await check('recorded process identity requires marker, root, and Linux birth time', async () => {
  const root = freshRoot();
  const marker = 'server/preview/main.ts';
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', root, marker], {
    stdio: 'ignore',
  });
  const pid = child.pid;
  assert.ok(pid);
  try {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const startTime = readProcessStartTime(pid) ?? undefined;
    assert.ok(startTime);
    assert.equal(processMatchesRecorded({ pid, root, marker, startTime }), true);
    assert.equal(
      processMatchesRecorded({ pid, root, marker, startTime: `${startTime}0` }),
      false,
    );
    assert.equal(processMatchesRecorded({ pid, root, marker: 'other.ts', startTime }), false);
    assert.equal(processMatchesRecorded({ pid, root: '/tmp/other', marker, startTime }), false);
  } finally {
    child.kill('SIGKILL');
  }
});

await check('container ownership requires the preview label and exact worktree root', () => {
  const root = '/tmp/worktrees/websheet-session-workspace';
  assert.equal(
    containerOwnershipMatches(root, { 'websheet.preview': '1', 'websheet.preview.root': root }),
    true,
  );
  assert.equal(
    containerOwnershipMatches(root, { 'websheet.preview': '1', 'websheet.preview.root': '/tmp/other' }),
    false,
  );
  assert.equal(containerOwnershipMatches(root, { 'websheet.preview': '1' }), false);
});

await check('state read/write keeps identities and refuses another root', () => {
  const statePath = path.join(freshRoot(), 'state.json');
  const state: PreviewState = {
    containerName: 'websheet-preview-abcd1234',
    imageId: IMAGE_A,
    root: '/tmp/worktrees/websheet-session-workspace',
    storeVersion: 1,
    startedAt: '2026-01-01T00:00:00.000Z',
    pbPort: 8098,
    bffPort: 4179,
    webPort: 4178,
    bffPid: process.pid,
    bffStartTime: readProcessStartTime(process.pid) ?? undefined,
  };
  writePreviewState(statePath, state);
  const observed = readPreviewState(statePath);
  assert.ok(observed);
  assert.equal(observed.containerName, state.containerName);
  assert.equal(observed.root, state.root);
  assert.equal(observed.bffStartTime, state.bffStartTime);
  assertStateBelongsToRoot(observed, state.root);
  assert.throws(
    () => assertStateBelongsToRoot(observed, '/tmp/other-root'),
    (error: unknown) => error instanceof Error && error.name === 'PreviewInstanceError',
  );
});

for (const root of tempRoots) rmSync(root, { recursive: true, force: true });

console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
