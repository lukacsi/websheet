/**
 * Owned preview instance state and stop primitives.
 *
 * A recorded stop only touches this worktree's unique `websheet-preview-*`
 * container (verified by its labels) and the exact process identities the
 * launcher started (cmdline marker + recorded Linux process start time).
 * Stale PID/state never authorizes killing an unrelated process.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

export const PREVIEW_CONTAINER_PREFIX = 'websheet-preview-';
export const PREVIEW_CONTAINER_RE = /^websheet-preview-[a-z0-9]+$/;
const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;

export type PreviewInstanceErrorCode =
  | 'invalid_state'
  | 'foreign_state'
  | 'not_owned_container';

export class PreviewInstanceError extends Error {
  readonly code: PreviewInstanceErrorCode;

  constructor(code: PreviewInstanceErrorCode, message: string) {
    super(message);
    this.name = 'PreviewInstanceError';
    this.code = code;
  }
}

export interface PreviewState {
  containerName: string;
  imageId: string;
  root: string;
  storeVersion: number;
  startedAt: string;
  pbPort: number;
  bffPort: number;
  webPort: number;
  bffPid?: number;
  bffStartTime?: string;
  vitePid?: number;
  viteStartTime?: string;
}

export interface ProcessIdentity {
  pid: number;
  root: string;
  marker: string;
  startTime?: string;
}

type DockerExec = (args: string[]) => string;

export const defaultDockerExec: DockerExec = (args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function optionalPositiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

export function readPreviewState(statePath: string): PreviewState | null {
  let raw: string;
  try {
    raw = readFileSync(statePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new PreviewInstanceError('invalid_state', 'Preview state file could not be read');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PreviewInstanceError('invalid_state', 'Preview state file is not valid JSON');
  }
  if (!isRecord(parsed)) {
    throw new PreviewInstanceError('invalid_state', 'Preview state file is not an object');
  }
  if (
    typeof parsed.containerName !== 'string' ||
    !PREVIEW_CONTAINER_RE.test(parsed.containerName) ||
    typeof parsed.imageId !== 'string' ||
    !IMAGE_ID_RE.test(parsed.imageId) ||
    typeof parsed.root !== 'string' ||
    typeof parsed.startedAt !== 'string' ||
    Number.isNaN(Date.parse(parsed.startedAt)) ||
    typeof parsed.storeVersion !== 'number' ||
    typeof parsed.pbPort !== 'number' ||
    typeof parsed.bffPort !== 'number' ||
    typeof parsed.webPort !== 'number'
  ) {
    throw new PreviewInstanceError('invalid_state', 'Preview state file is incomplete');
  }
  return {
    containerName: parsed.containerName,
    imageId: parsed.imageId,
    root: parsed.root,
    storeVersion: parsed.storeVersion,
    startedAt: parsed.startedAt,
    pbPort: parsed.pbPort,
    bffPort: parsed.bffPort,
    webPort: parsed.webPort,
    bffPid: optionalPositiveInteger(parsed.bffPid),
    bffStartTime: typeof parsed.bffStartTime === 'string' ? parsed.bffStartTime : undefined,
    vitePid: optionalPositiveInteger(parsed.vitePid),
    viteStartTime: typeof parsed.viteStartTime === 'string' ? parsed.viteStartTime : undefined,
  };
}

export function writePreviewState(statePath: string, state: PreviewState): void {
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

export function removePreviewState(statePath: string): void {
  rmSync(statePath, { force: true });
}

export function assertStateBelongsToRoot(state: PreviewState, root: string): void {
  if (state.root !== root) {
    throw new PreviewInstanceError(
      'foreign_state',
      'Preview state belongs to a different worktree root; refusing to stop it',
    );
  }
}

/** Linux `/proc/<pid>/stat` field 22 (starttime in clock ticks since boot). */
export function readProcessStartTime(pid: number): string | null {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return null;
  }
  const closing = stat.lastIndexOf(')');
  if (closing < 0) return null;
  const fields = stat.slice(closing + 2).trim().split(/\s+/);
  return fields[19] ?? null;
}

export function processMatchesRecorded(identity: ProcessIdentity): boolean {
  if (!Number.isInteger(identity.pid) || identity.pid <= 1) return false;
  let command: string;
  try {
    command = readFileSync(`/proc/${identity.pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
  } catch {
    return false;
  }
  if (!command.includes(identity.marker) || !command.includes(identity.root)) return false;
  if (identity.startTime) {
    return readProcessStartTime(identity.pid) === identity.startTime;
  }
  return true;
}

export function containerOwnershipMatches(root: string, labels: Record<string, string>): boolean {
  return labels['websheet.preview'] === '1' && labels['websheet.preview.root'] === root;
}

export function readContainerLabels(
  name: string,
  docker: DockerExec = defaultDockerExec,
): Record<string, string> | null {
  if (!PREVIEW_CONTAINER_RE.test(name)) return null;
  let raw: string;
  try {
    raw = docker(['inspect', '--format', '{{json .Config.Labels}}', name]).trim();
  } catch {
    return null;
  }
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
  } catch {
    return {};
  }
}

export function listOwnedContainers(root: string, docker: DockerExec = defaultDockerExec): string[] {
  const output = docker([
    'ps',
    '--filter',
    'label=websheet.preview=1',
    '--filter',
    `label=websheet.preview.root=${root}`,
    '--format',
    '{{.Names}}',
  ]).trim();
  return output ? output.split('\n').filter((name) => PREVIEW_CONTAINER_RE.test(name)) : [];
}

export function stopOwnedContainer(
  name: string,
  root: string,
  docker: DockerExec = defaultDockerExec,
): boolean {
  if (!PREVIEW_CONTAINER_RE.test(name)) {
    throw new PreviewInstanceError('not_owned_container', 'Container name is not an owned preview name');
  }
  const labels = readContainerLabels(name, docker);
  if (!labels) return false;
  if (!containerOwnershipMatches(root, labels)) {
    throw new PreviewInstanceError(
      'not_owned_container',
      'Container labels do not belong to this worktree; refusing to stop it',
    );
  }
  try {
    docker(['stop', '-t', '5', name]);
  } catch {
    // Already stopped.
  }
  try {
    docker(['rm', '-f', name]);
  } catch {
    // Already removed.
  }
  return true;
}

async function stopRecordedProcess(identity: ProcessIdentity): Promise<boolean> {
  if (!processMatchesRecorded(identity)) return false;
  try {
    process.kill(-identity.pid, 'SIGTERM');
  } catch {
    try {
      process.kill(identity.pid, 'SIGTERM');
    } catch {
      return false;
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (!processMatchesRecorded(identity)) return true;
  try {
    process.kill(-identity.pid, 'SIGKILL');
  } catch {
    try {
      process.kill(identity.pid, 'SIGKILL');
    } catch {
      return false;
    }
  }
  return true;
}

export interface StopRecordedPreviewResult {
  stopped: boolean;
  containerStopped: boolean;
  processesStopped: number;
}

export async function stopRecordedPreview(options: {
  statePath: string;
  root: string;
  docker?: DockerExec;
}): Promise<StopRecordedPreviewResult> {
  const state = readPreviewState(options.statePath);
  if (!state) return { stopped: false, containerStopped: false, processesStopped: 0 };
  assertStateBelongsToRoot(state, options.root);
  let processesStopped = 0;
  if (state.vitePid) {
    if (
      await stopRecordedProcess({
        pid: state.vitePid,
        root: options.root,
        marker: 'vite.preview.config.ts',
        startTime: state.viteStartTime,
      })
    ) {
      processesStopped += 1;
    }
  }
  if (state.bffPid) {
    if (
      await stopRecordedProcess({
        pid: state.bffPid,
        root: options.root,
        marker: 'server/preview/main.ts',
        startTime: state.bffStartTime,
      })
    ) {
      processesStopped += 1;
    }
  }
  const containerStopped = stopOwnedContainer(
    state.containerName,
    options.root,
    options.docker ?? defaultDockerExec,
  );
  removePreviewState(options.statePath);
  return { stopped: true, containerStopped, processesStopped };
}
