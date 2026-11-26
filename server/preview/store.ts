/**
 * Owned preview store lifecycle.
 *
 * The preview store is initialized once from the worktree's Git HEAD catalogue
 * database, then reused across restarts. A marker records the real worktree
 * root and the locally pinned PocketBase image ID. Nothing here reads or writes
 * `.env.ai`, `.preview-ai/`, the original checkout, or its databases.
 *
 * An unmarked, foreign, or symlink-escaped store is rejected without deletion.
 * Only an explicit reset (caller-authorized) removes the task-owned store.
 */

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

export const PREVIEW_STORE_VERSION = 1 as const;
export const PREVIEW_STORE_KIND = 'websheet-preview-store' as const;
export const PREVIEW_NOTES_FIELD_CAP = 1_000_000 as const;
export const PREVIEW_MARKER_FILE = 'store.json' as const;
export const PREVIEW_FIXTURES_FILE = 'fixtures.json' as const;

const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
const GIT_HEAD_RE = /^[0-9a-f]{40,64}$/;
const PB_ID_RE = /^[A-Za-z0-9]{15}$/;
const MAX_MARKER_BYTES = 64 * 1024;
const MAX_DB_BYTES = 64 * 1024 * 1024;

export type PreviewStoreErrorCode =
  | 'not_linked_worktree'
  | 'original_checkout'
  | 'symlink_escape'
  | 'invalid_marker'
  | 'foreign_store'
  | 'missing_store_data'
  | 'unmarked_store'
  | 'store_already_exists'
  | 'invalid_image'
  | 'invalid_source'
  | 'invalid_metadata';

export class PreviewStoreError extends Error {
  readonly code: PreviewStoreErrorCode;

  constructor(code: PreviewStoreErrorCode, message: string) {
    super(message);
    this.name = 'PreviewStoreError';
    this.code = code;
  }
}

export interface PreviewStorePaths {
  root: string;
  previewDir: string;
  pbDataDir: string;
  dbPath: string;
  markerPath: string;
  fixturesPath: string;
  statePath: string;
  aiDir: string;
  keyPath: string;
}

export interface PreviewStoreMarker {
  kind: typeof PREVIEW_STORE_KIND;
  version: typeof PREVIEW_STORE_VERSION;
  root: string;
  imageId: string;
  gitHead: string;
  createdAt: string;
}

export interface FixtureMetadata {
  id: string;
  name: string;
}

export type PreviewStoreInspection =
  | { state: 'absent' }
  | { state: 'owned'; marker: PreviewStoreMarker }
  | { state: 'unmarked' };

export function previewStorePaths(root: string): PreviewStorePaths {
  const resolved = path.resolve(root);
  const previewDir = path.join(resolved, '.preview');
  return {
    root: resolved,
    previewDir,
    pbDataDir: path.join(previewDir, 'pb_data'),
    dbPath: path.join(previewDir, 'pb_data', 'data.db'),
    markerPath: path.join(previewDir, PREVIEW_MARKER_FILE),
    fixturesPath: path.join(previewDir, PREVIEW_FIXTURES_FILE),
    statePath: path.join(previewDir, 'state.json'),
    aiDir: path.join(resolved, '.preview-ai'),
    keyPath: path.join(resolved, '.env.ai'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function lstatOrNull(file: string) {
  try {
    return lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The launcher must run from the linked implementation worktree, never from
 * the original checkout. A linked worktree has a `.git` file; the original
 * checkout has a `.git` directory.
 */
export function assertLinkedWorktreeRoot(realRoot: string): void {
  const dotGit = path.join(realRoot, '.git');
  const stats = lstatOrNull(dotGit);
  if (!stats || !stats.isFile()) {
    throw new PreviewStoreError(
      'not_linked_worktree',
      'Preview launcher must run from the linked implementation worktree (.git file), not the original checkout',
    );
  }
}

export function assertNotOriginalCheckout(realRoot: string, gitCommonDir: string): void {
  const common = path.resolve(realRoot, gitCommonDir);
  if (path.resolve(realRoot) === path.dirname(common)) {
    throw new PreviewStoreError(
      'original_checkout',
      'Preview launcher refuses to target the original checkout',
    );
  }
}

export function resolvePreviewWorktreeRoot(root: string): string {
  const realRoot = realpathSync(root);
  assertLinkedWorktreeRoot(realRoot);
  const common = execFileSync('git', ['-C', realRoot, 'rev-parse', '--git-common-dir'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  assertNotOriginalCheckout(realRoot, common);
  return realRoot;
}

function assertSafeStorePaths(paths: PreviewStorePaths): void {
  const preview = lstatOrNull(paths.previewDir);
  if (preview?.isSymbolicLink()) {
    throw new PreviewStoreError('symlink_escape', 'Preview store directory must not be a symlink');
  }
  if (preview && !preview.isDirectory()) {
    throw new PreviewStoreError('symlink_escape', 'Preview store path is not a directory');
  }
  if (preview) {
    if (realpathSync(paths.previewDir) !== path.resolve(paths.previewDir)) {
      throw new PreviewStoreError('symlink_escape', 'Preview store resolves outside its worktree root');
    }
    const pbData = lstatOrNull(paths.pbDataDir);
    if (pbData?.isSymbolicLink()) {
      throw new PreviewStoreError('symlink_escape', 'Preview PocketBase store must not be a symlink');
    }
    if (pbData && (!pbData.isDirectory() || realpathSync(paths.pbDataDir) !== path.resolve(paths.pbDataDir))) {
      throw new PreviewStoreError('symlink_escape', 'Preview PocketBase store escapes its worktree root');
    }
    for (const [file, label] of [
      [paths.dbPath, 'Preview database'],
      [paths.markerPath, 'Preview store marker'],
      [paths.fixturesPath, 'Preview fixture metadata'],
    ] as const) {
      const stats = lstatOrNull(file);
      if (stats?.isSymbolicLink()) {
        throw new PreviewStoreError('symlink_escape', `${label} must not be a symlink`);
      }
      if (stats && !stats.isFile()) {
        throw new PreviewStoreError('symlink_escape', `${label} is not a regular file`);
      }
    }
  }
}

function validateMarker(value: unknown, paths: PreviewStorePaths): PreviewStoreMarker {
  if (!isRecord(value)) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker is not a JSON object');
  }
  if (value.kind !== PREVIEW_STORE_KIND || value.version !== PREVIEW_STORE_VERSION) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker version/kind is unsupported');
  }
  if (typeof value.root !== 'string' || path.resolve(value.root) !== paths.root) {
    throw new PreviewStoreError('foreign_store', 'Preview store belongs to a different worktree root');
  }
  if (typeof value.imageId !== 'string' || !IMAGE_ID_RE.test(value.imageId)) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker image id is invalid');
  }
  if (typeof value.gitHead !== 'string' || !GIT_HEAD_RE.test(value.gitHead)) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker Git head is invalid');
  }
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker creation time is invalid');
  }
  return {
    kind: PREVIEW_STORE_KIND,
    version: PREVIEW_STORE_VERSION,
    root: paths.root,
    imageId: value.imageId,
    gitHead: value.gitHead,
    createdAt: value.createdAt,
  };
}

function readMarker(paths: PreviewStorePaths): PreviewStoreMarker | null {
  const stats = lstatOrNull(paths.markerPath);
  if (!stats) return null;
  if (!stats.isFile() || stats.size > MAX_MARKER_BYTES) {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker is not a small regular file');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(paths.markerPath, 'utf8'));
  } catch {
    throw new PreviewStoreError('invalid_marker', 'Preview store marker is not valid JSON');
  }
  return validateMarker(parsed, paths);
}

function storeDataEntries(paths: PreviewStorePaths): string[] {
  try {
    return readdirSync(paths.pbDataDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function inspectPreviewStore(paths: PreviewStorePaths): PreviewStoreInspection {
  assertSafeStorePaths(paths);
  const marker = readMarker(paths);
  if (marker) {
    const dbStats = lstatOrNull(paths.dbPath);
    if (!dbStats?.isFile()) {
      throw new PreviewStoreError(
        'missing_store_data',
        'Preview store marker exists but data.db is missing; run an explicit reset instead of reinitializing',
      );
    }
    return { state: 'owned', marker };
  }
  if (storeDataEntries(paths).length === 0) return { state: 'absent' };
  return { state: 'unmarked' };
}

function readHeadDatabase(root: string): Buffer {
  const output = execFileSync('git', ['-C', root, 'show', 'HEAD:pb_data/data.db'], {
    encoding: 'buffer',
    maxBuffer: MAX_DB_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!Buffer.isBuffer(output) || output.length === 0) {
    throw new PreviewStoreError('invalid_source', 'Git HEAD pb_data/data.db is missing or empty');
  }
  return output;
}

function readGitHead(root: string): string {
  const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (!GIT_HEAD_RE.test(head)) {
    throw new PreviewStoreError('invalid_source', 'Worktree Git HEAD is not a full commit id');
  }
  return head;
}

function scrubDatabase(dbPath: string): void {
  const scrub = [
    'PRAGMA journal_mode=DELETE;',
    'DELETE FROM characters;',
    'DELETE FROM users;',
    'DELETE FROM _superusers;',
    'DELETE FROM _externalAuths;',
    'DELETE FROM _authOrigins;',
    'DELETE FROM _mfas;',
    'DELETE FROM _otps;',
    'VACUUM;',
  ].join('\n');
  execFileSync('sqlite3', [dbPath, scrub], { stdio: 'ignore' });
  const remaining = execFileSync(
    'sqlite3',
    [
      dbPath,
      "select (select count(*) from characters) || ':' || (select count(*) from users) || ':' || (select count(*) from _superusers);",
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();
  if (remaining !== '0:0:0') {
    throw new PreviewStoreError(
      'invalid_source',
      `Preview store scrub verification failed (characters:users:superusers=${remaining})`,
    );
  }
}

function writePrivateJson(file: string, value: unknown): void {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

export interface CreateOwnedStoreOptions {
  paths: PreviewStorePaths;
  imageId: string;
  /** Test-only injection; production reads the worktree Git HEAD database. */
  sourceDb?: Buffer;
  gitHead?: string;
  now?: Date;
}

export function createOwnedStore(options: CreateOwnedStoreOptions): PreviewStoreMarker {
  const { paths } = options;
  if (!IMAGE_ID_RE.test(options.imageId)) {
    throw new PreviewStoreError('invalid_image', 'Preview image must be a full sha256 image id');
  }
  assertSafeStorePaths(paths);
  if (inspectPreviewStore(paths).state !== 'absent') {
    throw new PreviewStoreError('store_already_exists', 'Preview store already exists; reuse or reset it explicitly');
  }

  const sourceDb = options.sourceDb ?? readHeadDatabase(paths.root);
  if (sourceDb.length === 0 || sourceDb.length > MAX_DB_BYTES) {
    throw new PreviewStoreError('invalid_source', 'Preview catalogue source database size is invalid');
  }
  const gitHead = options.gitHead ?? readGitHead(paths.root);
  const marker: PreviewStoreMarker = {
    kind: PREVIEW_STORE_KIND,
    version: PREVIEW_STORE_VERSION,
    root: paths.root,
    imageId: options.imageId,
    gitHead,
    createdAt: (options.now ?? new Date()).toISOString(),
  };

  try {
    mkdirSync(paths.previewDir, { recursive: true, mode: 0o700 });
    mkdirSync(paths.pbDataDir, { recursive: true, mode: 0o700 });
    const temporary = `${paths.dbPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(temporary, sourceDb, { mode: 0o600 });
    renameSync(temporary, paths.dbPath);
    scrubDatabase(paths.dbPath);
    writePrivateJson(paths.markerPath, marker);
  } catch (error) {
    rmSync(paths.pbDataDir, { recursive: true, force: true });
    rmSync(paths.markerPath, { force: true });
    throw error;
  }
  return marker;
}

export interface ResetOwnedStoreOptions {
  paths: PreviewStorePaths;
  /** Must throw while any preview instance is active. */
  assertInactive: () => void;
}

export function resetOwnedStore(options: ResetOwnedStoreOptions): { previousImageId: string | null } {
  const { paths } = options;
  assertSafeStorePaths(paths);
  const marker = readMarker(paths);
  options.assertInactive();
  rmSync(paths.pbDataDir, { recursive: true, force: true });
  rmSync(paths.markerPath, { force: true });
  rmSync(paths.fixturesPath, { force: true });
  return { previousImageId: marker?.imageId ?? null };
}

export function chooseLaunchImage(
  marker: PreviewStoreMarker | null,
  resolveCurrentTagImage: () => string,
): string {
  return marker ? marker.imageId : resolveCurrentTagImage();
}

export function requirePinnedImage(
  imageId: string,
  imageExists: (id: string) => boolean,
): string {
  if (!IMAGE_ID_RE.test(imageId)) {
    throw new PreviewStoreError('invalid_image', 'Preview image id is not a full sha256 id');
  }
  if (!imageExists(imageId)) {
    throw new PreviewStoreError(
      'invalid_image',
      `Pinned preview image ${imageId} is missing locally; refusing to pull or fall back`,
    );
  }
  return imageId;
}

interface NotesFieldState {
  collections: number;
  fields: number;
  type: string | null;
  max: number | null;
  records: number;
}

const NOTES_FIELD_STATE_SQL = `
select
  (select count(*) from _collections where name='characters') as collections,
  (select count(*) from _collections c, json_each(c.fields) f
    where c.name='characters' and json_extract(f.value,'$.name')='notes') as fields,
  (select json_extract(f.value,'$.type') from _collections c, json_each(c.fields) f
    where c.name='characters' and json_extract(f.value,'$.name')='notes') as notes_type,
  (select json_extract(f.value,'$.max') from _collections c, json_each(c.fields) f
    where c.name='characters' and json_extract(f.value,'$.name')='notes') as notes_max,
  (select count(*) from characters) as records;
`;

function readNotesFieldState(dbPath: string): NotesFieldState {
  let rows: Array<Record<string, unknown>>;
  try {
    const raw = execFileSync('sqlite3', ['-json', dbPath, NOTES_FIELD_STATE_SQL], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    rows = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
  } catch {
    throw new PreviewStoreError('invalid_metadata', 'Preview store metadata is not a readable PocketBase schema');
  }
  if (rows.length !== 1) {
    throw new PreviewStoreError('invalid_metadata', 'Preview store metadata did not return one schema row');
  }
  const row = rows[0];
  const collections = row.collections;
  const fields = row.fields;
  const type = row.notes_type;
  const max = row.notes_max;
  const records = row.records;
  if (typeof collections !== 'number' || typeof fields !== 'number' || typeof records !== 'number') {
    throw new PreviewStoreError('invalid_metadata', 'Preview store metadata counts are invalid');
  }
  return {
    collections,
    fields,
    type: typeof type === 'string' ? type : null,
    max: typeof max === 'number' ? max : null,
    records,
  };
}

function writeNotesFieldCap(dbPath: string, currentMax: number, capacity: number): void {
  const sql = `
update _collections
set fields = json_set(fields,
  (select '$[' || f.key || '].max' from json_each(fields) f
    where json_extract(f.value,'$.name')='notes' and json_extract(f.value,'$.type')='text'),
  ${capacity})
where name='characters'
  and (select json_extract(f.value,'$.max') from json_each(fields) f
    where json_extract(f.value,'$.name')='notes' and json_extract(f.value,'$.type')='text') = ${currentMax};`;
  try {
    execFileSync('sqlite3', [dbPath, sql], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new PreviewStoreError('invalid_metadata', 'Preview store notes capacity could not be updated');
  }
}

export function ensureNotesFieldCapacity(
  paths: PreviewStorePaths,
  capacity: number = PREVIEW_NOTES_FIELD_CAP,
): { changed: boolean; max: number } {
  if (!Number.isInteger(capacity) || capacity <= 0) {
    throw new PreviewStoreError('invalid_metadata', 'Notes field capacity must be a positive integer');
  }
  const inspection = inspectPreviewStore(paths);
  if (inspection.state === 'unmarked') {
    throw new PreviewStoreError('unmarked_store', 'Preview store is unmarked; refusing to adjust its metadata');
  }
  if (inspection.state !== 'owned') {
    throw new PreviewStoreError('missing_store_data', 'Preview store is absent; cannot adjust notes capacity');
  }
  const stats = statSync(paths.dbPath);
  if (!stats.isFile() || stats.size === 0 || stats.size > MAX_DB_BYTES) {
    throw new PreviewStoreError('invalid_metadata', 'Preview store data.db size is invalid');
  }
  const before = readNotesFieldState(paths.dbPath);
  if (before.collections !== 1 || before.fields !== 1 || before.type !== 'text') {
    throw new PreviewStoreError(
      'invalid_metadata',
      'Preview store characters.notes is not a single text field; refusing to adjust it',
    );
  }
  if (before.max === null || !Number.isInteger(before.max) || before.max < 0) {
    throw new PreviewStoreError(
      'invalid_metadata',
      'Preview store characters.notes max is not a non-negative integer',
    );
  }
  if (before.max >= capacity) return { changed: false, max: before.max };

  writeNotesFieldCap(paths.dbPath, before.max, capacity);
  const after = readNotesFieldState(paths.dbPath);
  if (
    after.collections !== 1 ||
    after.fields !== 1 ||
    after.type !== 'text' ||
    after.max !== capacity ||
    after.records !== before.records
  ) {
    throw new PreviewStoreError(
      'invalid_metadata',
      'Preview store notes capacity adjustment could not be verified',
    );
  }
  return { changed: true, max: capacity };
}

export function readFixtureMetadata(dbPath: string): FixtureMetadata[] {
  const stats = statSync(dbPath);
  if (!stats.isFile() || stats.size === 0) {
    throw new PreviewStoreError('invalid_metadata', 'Preview store data.db is missing');
  }
  const raw = execFileSync(
    'sqlite3',
    ['-json', dbPath, 'select id, name from characters order by rowid;'],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PreviewStoreError('invalid_metadata', 'Preview fixture metadata is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new PreviewStoreError('invalid_metadata', 'Preview fixture metadata is not an array');
  }
  return parsed.map((row) => {
    if (!isRecord(row) || typeof row.id !== 'string' || !PB_ID_RE.test(row.id)) {
      throw new PreviewStoreError('invalid_metadata', 'Preview fixture metadata contains an invalid id');
    }
    return { id: row.id, name: typeof row.name === 'string' ? row.name : '' };
  });
}

export function writeFixtureMetadata(
  paths: PreviewStorePaths,
  catalog: unknown,
  characters: FixtureMetadata[],
): void {
  assertSafeStorePaths(paths);
  mkdirSync(paths.previewDir, { recursive: true, mode: 0o700 });
  writePrivateJson(paths.fixturesPath, {
    catalog,
    characters: characters.map(({ id, name }) => ({ id, name })),
  });
}

