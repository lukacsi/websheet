/**
 * One isolated preview launcher: owned persistent store, pinned local
 * PocketBase image, loopback BFF, and loopback Vite dev server.
 *
 * Safety:
 *   - never reads/copies the original checkout, its databases, or `.env` files
 *   - never pulls an image; the store marker pins the image ID across restarts
 *   - one unique task-owned container and the three documented ports
 *   - an existing active preview is never stopped or rewritten by a new launch
 *   - `--reset-data` is explicit, test-store-only, and refused while active
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PREVIEW_BFF_ORIGIN,
  PREVIEW_PB_ORIGIN,
  PREVIEW_PORTS,
  PREVIEW_WEB_ORIGIN,
  stripProviderEnv,
} from '../server/preview/config';
import { buildPreviewFixtures, loadCatalogIds } from '../server/preview/fixtures';
import { seedFixtures, type SeededFixture } from '../server/preview/seed';
import {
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
  PREVIEW_CONTAINER_PREFIX,
  PreviewInstanceError,
  assertStateBelongsToRoot,
  listOwnedContainers,
  readPreviewState,
  readProcessStartTime,
  removePreviewState,
  stopOwnedContainer,
  writePreviewState,
  type PreviewState,
} from './preview-instance';

const ROOT = resolvePreviewWorktreeRoot(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const STORE = previewStorePaths(ROOT);
const IMAGE_REF = 'ghcr.io/muchobien/pocketbase:latest';
const CAP = randomBytes(32).toString('hex');
const KNOWN_ARGS = new Set(['--', '--reset-data']);

const unknownArgs = process.argv.slice(2).filter((arg) => !KNOWN_ARGS.has(arg));
if (unknownArgs.length > 0) {
  console.error(`[preview] unknown argument(s): ${unknownArgs.join(' ')}`);
  process.exit(2);
}
const resetRequested = process.argv.includes('--reset-data');

const children: ChildProcess[] = [];
let containerName = '';
let acquiredOwnership = false;
let shuttingDown = false;

function runDocker(args: string[]): string {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function resolveLocalImageId(): string {
  const imageId = runDocker(['image', 'inspect', IMAGE_REF, '--format', '{{.Id}}']).trim();
  if (!/^sha256:[0-9a-f]{64}$/.test(imageId)) {
    throw new Error(`Local PocketBase image is not pinned to a full image ID: ${imageId || '(empty)'}`);
  }
  return imageId;
}

function imageExists(imageId: string): boolean {
  try {
    const observed = runDocker(['image', 'inspect', imageId, '--format', '{{.Id}}']).trim();
    return observed === imageId;
  } catch {
    return false;
  }
}

function assertPreviewInactive(): void {
  const state = readPreviewState(STORE.statePath);
  if (state) {
    assertStateBelongsToRoot(state, ROOT);
    throw new Error(
      `Preview state already exists for ${state.containerName}; an active or unrecovered preview must be stopped with "pnpm preview:stop" first`,
    );
  }
  const owned = listOwnedContainers(ROOT);
  if (owned.length > 0) {
    throw new Error(
      `Owned preview container(s) already running (${owned.join(', ')}); run "pnpm preview:stop" before starting another`,
    );
  }
}

async function assertPortFree(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => {
      reject(new Error(`Port ${port} is already in use: ${error.message}`));
    });
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve());
    });
  });
}

async function waitForHttp(
  url: string,
  predicate: (response: Response) => Promise<boolean>,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(2000) });
      if (await predicate(response)) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError}`);
}

function writeOwnedState(marker: PreviewStoreMarker): void {
  const state: PreviewState = {
    containerName,
    imageId: marker.imageId,
    root: ROOT,
    storeVersion: marker.version,
    startedAt: new Date().toISOString(),
    pbPort: PREVIEW_PORTS.pb,
    bffPort: PREVIEW_PORTS.bff,
    webPort: PREVIEW_PORTS.web,
  };
  writePreviewState(STORE.statePath, state);
  acquiredOwnership = true;
}

function updateState(extra: Partial<PreviewState>): void {
  if (!acquiredOwnership) return;
  const state = readPreviewState(STORE.statePath);
  if (!state || state.containerName !== containerName) return;
  writePreviewState(STORE.statePath, { ...state, ...extra });
}

function registerChild(child: ChildProcess, label: string): void {
  children.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[preview] ${label} exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
    void shutdown(1);
  });
}

function spawnTsx(label: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'tsx'), args, {
    cwd: ROOT,
    env,
    detached: true,
    stdio: 'inherit',
  });
  registerChild(child, label);
  return child;
}

async function stopChild(child: ChildProcess, label: string): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    return;
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    return;
  }
  console.error(`[preview] ${label} did not stop in time; sent SIGKILL`);
}

async function shutdown(exitCode: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[preview] stopping this launcher only...');
  for (const child of [...children].reverse()) await stopChild(child, 'preview child');
  if (acquiredOwnership) {
    try {
      stopOwnedContainer(containerName, ROOT);
    } catch (error) {
      console.error(
        `[preview] did not stop container ${containerName}: ${error instanceof Error ? error.message : error}`,
      );
    }
    try {
      const state = readPreviewState(STORE.statePath);
      if (state?.containerName === containerName) removePreviewState(STORE.statePath);
    } catch {
      // Leave state for explicit inspection instead of deleting unknown state.
    }
  } else {
    console.log('[preview] ownership was not acquired; recorded state and store were left untouched.');
  }
  console.log('[preview] stopped. Owned test store remains under .preview/; .preview-ai/ and .env.ai are untouched.');
  process.exit(exitCode);
}

function reportSeededFixtures(seeded: SeededFixture[]): void {
  console.log('  Fixtures created in the fresh owned store:');
  for (const fixture of seeded) {
    console.log(
      `    - ${fixture.name}${fixture.passphrase ? ` (test passphrase: ${fixture.passphrase})` : ''}`,
    );
  }
}

async function main(): Promise<void> {
  assertPreviewInactive();
  await assertPortFree(PREVIEW_PORTS.pb);
  await assertPortFree(PREVIEW_PORTS.bff);
  await assertPortFree(PREVIEW_PORTS.web);

  const initial = inspectPreviewStore(STORE);
  if (initial.state === 'unmarked' && !resetRequested) {
    throw new Error(
      'Preview store exists but is unmarked; refusing to erase it. Run "pnpm preview:dev -- --reset-data" only if you accept deleting this test store.',
    );
  }

  let previousImageId: string | null = null;
  if (resetRequested) {
    if (initial.state === 'owned') {
      requirePinnedImage(initial.marker.imageId, imageExists);
    }
    console.log('[preview] explicit reset requested: removing only the task-owned .preview store');
    previousImageId = resetOwnedStore({ paths: STORE, assertInactive: assertPreviewInactive }).previousImageId;
  }

  const store = inspectPreviewStore(STORE);
  let marker: PreviewStoreMarker;
  let created = false;
  if (store.state === 'owned') {
    marker = store.marker;
    requirePinnedImage(marker.imageId, imageExists);
    console.log(
      `[preview] reusing owned store (version ${marker.version}, created ${marker.createdAt}); data, notes, and IDs are left untouched`,
    );
    console.log(`[preview] using marker-pinned local image ${marker.imageId} (no pull)`);
  } else if (store.state === 'absent') {
    const imageId = requirePinnedImage(
      chooseLaunchImage(null, () => previousImageId ?? resolveLocalImageId()),
      imageExists,
    );
    marker = createOwnedStore({ paths: STORE, imageId });
    created = true;
    console.log(
      `[preview] initialized owned store from worktree Git HEAD pb_data (marker version ${marker.version}, image ${marker.imageId})`,
    );
  } else {
    throw new Error(
      'Preview store is unmarked; refusing to erase it. Use an explicit reset only for this task-owned test store.',
    );
  }

  const notesCapacity = ensureNotesFieldCapacity(STORE);
  console.log(
    `[preview] characters.notes capacity ${notesCapacity.max} (${notesCapacity.changed ? 'adjusted for this owned store' : 'already adequate'})`,
  );

  containerName = `${PREVIEW_CONTAINER_PREFIX}${randomBytes(4).toString('hex')}`;
  writeOwnedState(marker);

  console.log(`[preview] starting PocketBase container ${containerName} on ${PREVIEW_PB_ORIGIN}`);
  runDocker([
    'run',
    '-d',
    '--rm',
    '--name',
    containerName,
    '--label',
    'websheet.preview=1',
    '--label',
    'websheet.preview.scope=task11',
    '--label',
    `websheet.preview.root=${ROOT}`,
    '--label',
    `websheet.preview.store=${marker.version}`,
    '-p',
    `127.0.0.1:${PREVIEW_PORTS.pb}:8090`,
    '-v',
    `${STORE.pbDataDir}:/pb_data`,
    marker.imageId,
  ]);
  await waitForHttp(`${PREVIEW_PB_ORIGIN}/api/health`, async (response) => response.ok, 30000);

  const catalog = loadCatalogIds(STORE.dbPath);
  if (created) {
    console.log('[preview] seeding fresh synthetic fixtures into the new owned store...');
    const seeded = await seedFixtures(PREVIEW_PB_ORIGIN, buildPreviewFixtures(catalog));
    reportSeededFixtures(seeded);
  }

  // The BFF allowlist is every character in the owned store, including
  // owner-created/imported records; it is never limited to the seed list.
  const characters = readFixtureMetadata(STORE.dbPath);
  writeFixtureMetadata(STORE, catalog, characters);

  const bffEnv: NodeJS.ProcessEnv = {
    ...stripProviderEnv(process.env),
    PREVIEW_BFF_HOST: '127.0.0.1',
    PREVIEW_BFF_PORT: String(PREVIEW_PORTS.bff),
    PREVIEW_WEB_ORIGIN,
    PREVIEW_PB_URL: PREVIEW_PB_ORIGIN,
    PREVIEW_CAP: CAP,
    PREVIEW_FIXTURE_IDS: characters.map((character) => character.id).join(','),
  };
  console.log(`[preview] starting BFF on ${PREVIEW_BFF_ORIGIN} with ${characters.length} authorized store character(s)`);
  const bffChild = spawnTsx('BFF', ['server/preview/main.ts'], bffEnv);
  updateState({
    bffPid: bffChild.pid,
    bffStartTime: bffChild.pid ? (readProcessStartTime(bffChild.pid) ?? undefined) : undefined,
  });
  await waitForHttp(
    `${PREVIEW_BFF_ORIGIN}/api/preview/health`,
    async (response) => response.ok,
    15000,
  );

  const viteEnv: NodeJS.ProcessEnv = {
    ...stripProviderEnv(process.env),
    WEBSHEET_PREVIEW_CAP: CAP,
    WEBSHEET_PREVIEW_BFF_ORIGIN: PREVIEW_BFF_ORIGIN,
  };
  console.log(`[preview] starting Vite on ${PREVIEW_WEB_ORIGIN}`);
  const vite = spawn(path.join(ROOT, 'node_modules', '.bin', 'vite'), ['--config', 'vite.preview.config.ts'], {
    cwd: ROOT,
    env: viteEnv,
    detached: true,
    stdio: 'inherit',
  });
  registerChild(vite, 'Vite');
  updateState({
    vitePid: vite.pid,
    viteStartTime: vite.pid ? (readProcessStartTime(vite.pid) ?? undefined) : undefined,
  });
  await waitForHttp(
    `${PREVIEW_WEB_ORIGIN}/`,
    async (response) => {
      if (!response.ok) return false;
      const html = await response.text();
      return html.includes('name="websheet-preview-cap"');
    },
    30000,
  );

  console.log('');
  console.log('[preview] ready — isolated loopback preview (owned test store persists across restarts)');
  console.log(`  UI:  ${PREVIEW_WEB_ORIGIN}`);
  console.log(`  BFF: ${PREVIEW_BFF_ORIGIN}/api/preview/health`);
  console.log(`  PB:  ${PREVIEW_PB_ORIGIN}/api/health (internal; no admin route is proxied)`);
  console.log(`  Store: ${STORE.pbDataDir} (${created ? 'initialized' : 'reused'}; marker-pinned image)`);
  console.log('  Characters:');
  for (const character of characters) console.log(`    - ${character.name}`);
  console.log('  Reset (destructive, test data only): pnpm preview:dev -- --reset-data');
  console.log('  AI: disabled unless the worktree .env.ai key is configured (check /api/preview/ai/status)');
  console.log('  Stop with Ctrl+C or: pnpm preview:stop');
  console.log('');
}

process.on('SIGINT', () => {
  void shutdown(0);
});
process.on('SIGTERM', () => {
  void shutdown(0);
});
process.on('uncaughtException', (error) => {
  console.error('[preview] uncaught exception:', error instanceof Error ? error.message : error);
  void shutdown(1);
});
process.on('unhandledRejection', (error) => {
  console.error('[preview] unhandled rejection:', error instanceof Error ? error.message : error);
  void shutdown(1);
});

void main().catch((error: unknown) => {
  console.error('[preview] failed:', error instanceof Error ? error.message : error);
  if (error instanceof PreviewInstanceError || (error as Error).name === 'PreviewStoreError') {
    console.error('[preview] no active preview was stopped or rewritten by this failed launch.');
  }
  void shutdown(1);
});
