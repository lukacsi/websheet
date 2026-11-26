import type { Character } from '@/types';
import { CHARACTER_PAYLOAD_FIELDS } from './character-import';
import { canonicalJson } from './notes-analysis/hash';

export const DRAFT_VERSION = 1;
const TAB_KEY = 'websheet:draft:v1:tab';
const KEY_PREFIX = 'websheet:draft:v1';
const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const REQUIRED_NUMBERS = ['level', 'hp', 'maxHp', 'ac'] as const;

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DraftStorages {
  local: StorageLike | null;
  session: StorageLike | null;
}

export type DraftScope =
  | { kind: 'new'; tabId: string }
  | { kind: 'character'; id: string; writerId: string };

export interface DraftMeta {
  savedId: string | null;
  revision: number;
  baseCharacter: Character | null;
  baseFingerprint?: string | null;
  savedAt?: string;
  requiresReview?: boolean;
}

export interface DraftResult {
  ok: boolean;
  warning?: string;
  cleared?: boolean;
}

export interface DraftEnvelope {
  version: number;
  scope: string;
  owner: string;
  savedId: string | null;
  savedAt: string;
  revision: number;
  baseFingerprint: string | null;
  character: Character;
  requiresReview?: boolean;
}

export interface DraftIdentity {
  owner: string | null;
  revision: number;
  savedAt: string;
  fingerprint: string;
}

export type DraftStorageKind = 'local' | 'session';

export type DraftRead =
  | { status: 'valid'; draft: DraftEnvelope }
  | { status: 'none' }
  | { status: 'invalid' | 'unavailable'; warning: string };

const draftFields = CHARACTER_PAYLOAD_FIELDS.filter((field) => field !== 'passphraseHash');
let fallbackTabId: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const clean = sanitizeValue(child);
      if (clean !== undefined) {
        Object.defineProperty(out, key, {
          value: clean,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    return out;
  }
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    return undefined;
  }
  return value;
}

export function sanitizeDraftCharacter(character: Character): Character {
  const out: Record<string, unknown> = {};
  for (const field of draftFields) {
    const value = character[field];
    if (value === undefined) continue;
    const clean = sanitizeValue(value);
    if (clean !== undefined) {
      Object.defineProperty(out, field, {
        value: clean,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return out as unknown as Character;
}

export function characterFingerprint(character: Character): string {
  return canonicalJson(sanitizeDraftCharacter(character));
}

export function isRecoverableCharacter(value: unknown): value is Character {
  if (!isRecord(value)) return false;
  if (typeof value.name !== 'string') return false;
  if (!REQUIRED_NUMBERS.every((field) => isFiniteNumber(value[field]))) return false;
  const abilities = value.abilities;
  if (!isRecord(abilities) || !ABILITY_KEYS.every((key) => isFiniteNumber(abilities[key]))) {
    return false;
  }
  if (!Array.isArray(value.classes) || !Array.isArray(value.spells) || !Array.isArray(value.items)) {
    return false;
  }
  const notes = value.notes;
  return isRecord(notes) && Array.isArray(notes.entries) && typeof notes.general === 'string';
}

function storageFor(scope: DraftScope, storages: DraftStorages): StorageLike | null {
  return scope.kind === 'new' ? storages.session : storages.local;
}

function storageByKind(kind: DraftStorageKind, storages: DraftStorages): StorageLike | null {
  return kind === 'session' ? storages.session : storages.local;
}

function isQuotaError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  );
}

function storageWarning(error: unknown, action: 'read' | 'write' | 'clear'): string {
  if (isQuotaError(error)) {
    return 'Draft storage is full; save to the server or clear browser storage to keep recent changes.';
  }
  return `Draft ${action} failed; recent changes remain only in this tab until a server save succeeds.`;
}

export function resolveDraftStorages(): DraftStorages {
  if (typeof window === 'undefined') return { local: null, session: null };
  const read = (kind: 'local' | 'session'): StorageLike | null => {
    try {
      return window[kind === 'local' ? 'localStorage' : 'sessionStorage'] ?? null;
    } catch {
      return null;
    }
  };
  return { local: read('local'), session: read('session') };
}

function ensureTabId(storages: DraftStorages): { tabId: string; warning?: string } {
  let warning: string | undefined;
  let tabId: string | null = null;
  if (storages.session) {
    try {
      tabId = storages.session.getItem(TAB_KEY);
    } catch (error) {
      warning = storageWarning(error, 'read');
    }
  }
  if (!tabId) {
    tabId = fallbackTabId;
    if (!tabId) {
      fallbackTabId = crypto.randomUUID();
      tabId = fallbackTabId;
    }
    if (storages.session) {
      try {
        storages.session.setItem(TAB_KEY, tabId);
      } catch (error) {
        warning = storageWarning(error, 'write');
      }
    } else {
      warning = 'Draft recovery is unavailable in this tab because session storage is blocked.';
    }
  }
  return { tabId, ...(warning ? { warning } : {}) };
}

export function getDraftWriterId(storages: DraftStorages): {
  writerId: string;
  warning?: string;
} {
  const { tabId, warning } = ensureTabId(storages);
  return { writerId: tabId, ...(warning ? { warning } : {}) };
}

export function createNewDraftScope(storages: DraftStorages): {
  scope: DraftScope;
  warning?: string;
} {
  const { tabId, warning } = ensureTabId(storages);
  return { scope: { kind: 'new', tabId }, ...(warning ? { warning } : {}) };
}

export function characterDraftScope(
  id: string,
  writerId: string,
): { kind: 'character'; id: string; writerId: string } {
  return { kind: 'character', id, writerId };
}

export function draftOwner(scope: DraftScope): string {
  return scope.kind === 'new' ? scope.tabId : scope.writerId;
}

export function draftScopeLabel(scope: DraftScope): string {
  return scope.kind === 'new' ? `new:${scope.tabId}` : `character:${scope.id}`;
}

export function draftKey(scope: DraftScope): string {
  if (scope.kind === 'new') return `${KEY_PREFIX}:new:${scope.tabId}`;
  return `${KEY_PREFIX}:character:${scope.id}:${scope.writerId}`;
}

export function legacyCharacterDraftKey(id: string): string {
  return `${KEY_PREFIX}:character:${id}`;
}

export function characterDraftKeyPrefix(id: string): string {
  return `${KEY_PREFIX}:character:${id}:`;
}

export function characterDraftKeyWriter(
  id: string,
  key: string,
): { legacy: true } | { legacy: false; writerId: string } | null {
  if (key === legacyCharacterDraftKey(id)) return { legacy: true };
  const prefix = characterDraftKeyPrefix(id);
  if (!key.startsWith(prefix)) return null;
  const writerId = key.slice(prefix.length);
  return writerId ? { legacy: false, writerId } : null;
}

function parseEnvelope(value: unknown): DraftEnvelope | null {
  if (!isRecord(value)) return null;
  if (value.version !== DRAFT_VERSION) return null;
  if (typeof value.scope !== 'string') return null;
  if (value.owner !== undefined && typeof value.owner !== 'string') return null;
  if (value.savedId !== null && typeof value.savedId !== 'string') return null;
  if (typeof value.savedAt !== 'string' || Number.isNaN(Date.parse(value.savedAt))) return null;
  if (!Number.isInteger(value.revision) || (value.revision as number) < 0) return null;
  if (value.baseFingerprint !== null && typeof value.baseFingerprint !== 'string') return null;
  if (value.requiresReview !== undefined && typeof value.requiresReview !== 'boolean') return null;
  if (!isRecoverableCharacter(value.character)) return null;
  return {
    version: DRAFT_VERSION,
    scope: value.scope,
    owner: typeof value.owner === 'string' ? value.owner : '',
    savedId: value.savedId,
    savedAt: value.savedAt,
    revision: value.revision as number,
    baseFingerprint: value.baseFingerprint,
    character: value.character,
    ...(value.requiresReview === true ? { requiresReview: true } : {}),
  };
}

function parseStoredDraft(raw: string, label: string): {
  draft: DraftEnvelope | null;
  jsonInvalid: boolean;
} {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { draft: null, jsonInvalid: true };
  }
  const parsed = parseEnvelope(value);
  return { draft: parsed?.scope === label ? parsed : null, jsonInvalid: false };
}

export function readDraft(
  scope: DraftScope,
  storages: DraftStorages = resolveDraftStorages(),
): DraftRead {
  const storage = storageFor(scope, storages);
  if (!storage) {
    return {
      status: 'unavailable',
      warning: 'Draft storage is unavailable; this tab cannot recover local changes.',
    };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(draftKey(scope));
  } catch (error) {
    return { status: 'unavailable', warning: storageWarning(error, 'read') };
  }
  if (raw === null) return { status: 'none' };
  const parsedRead = parseStoredDraft(raw, draftScopeLabel(scope));
  const parsed = parsedRead.draft;
  if (!parsed) {
    return {
      status: 'invalid',
      warning: parsedRead.jsonInvalid
        ? 'A local draft exists but is not valid JSON and was not restored.'
        : 'A local draft exists but its version or core payload is invalid and was not restored.',
    };
  }
  const owner = draftOwner(scope);
  if (parsed.owner && parsed.owner !== owner) {
    return {
      status: 'invalid',
      warning: 'A local draft exists under a different writer identity and was not restored.',
    };
  }
  return { status: 'valid', draft: { ...parsed, owner: parsed.owner || owner } };
}

export function readDraftAtKey(
  characterId: string,
  key: string,
  storages: DraftStorages = resolveDraftStorages(),
): DraftRead {
  const storage = storages.local;
  if (!storage) {
    return {
      status: 'unavailable',
      warning: 'Draft storage is unavailable; this tab cannot recover local changes.',
    };
  }
  const writer = characterDraftKeyWriter(characterId, key);
  if (!writer) return { status: 'none' };
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    return { status: 'unavailable', warning: storageWarning(error, 'read') };
  }
  if (raw === null) return { status: 'none' };
  const parsedRead = parseStoredDraft(raw, `character:${characterId}`);
  const parsed = parsedRead.draft;
  if (!parsed) {
    return {
      status: 'invalid',
      warning: parsedRead.jsonInvalid
        ? 'A local draft exists but is not valid JSON and was not restored.'
        : 'A local draft exists but its version or core payload is invalid and was not restored.',
    };
  }
  if (writer.legacy) {
    return { status: 'valid', draft: parsed };
  }
  if (parsed.owner && parsed.owner !== writer.writerId) {
    return {
      status: 'invalid',
      warning: 'A local draft key and writer identity do not match and was not restored.',
    };
  }
  return { status: 'valid', draft: { ...parsed, owner: parsed.owner || writer.writerId } };
}

export function writeDraft(
  scope: DraftScope,
  character: Character,
  meta: DraftMeta,
  storages: DraftStorages = resolveDraftStorages(),
): DraftResult {
  const storage = storageFor(scope, storages);
  if (!storage) {
    return {
      ok: false,
      warning: 'Draft storage is unavailable; changes remain only in this tab until saved.',
    };
  }
  try {
    const baseFingerprint =
      meta.baseFingerprint !== undefined
        ? meta.baseFingerprint
        : meta.baseCharacter
          ? characterFingerprint(meta.baseCharacter)
          : null;
    const envelope: DraftEnvelope = {
      version: DRAFT_VERSION,
      scope: draftScopeLabel(scope),
      owner: draftOwner(scope),
      savedId: meta.savedId,
      savedAt: meta.savedAt ?? new Date().toISOString(),
      revision: meta.revision,
      baseFingerprint,
      character: sanitizeDraftCharacter(character),
      ...(meta.requiresReview ? { requiresReview: true } : {}),
    };
    storage.setItem(draftKey(scope), JSON.stringify(envelope));
    return { ok: true };
  } catch (error) {
    return { ok: false, warning: storageWarning(error, 'write') };
  }
}

export function clearDraft(
  scope: DraftScope,
  revision?: number,
  storages: DraftStorages = resolveDraftStorages(),
): DraftResult {
  const storage = storageFor(scope, storages);
  if (!storage) return { ok: true, cleared: false };
  if (revision !== undefined) {
    const read = readDraft(scope, storages);
    if (read.status === 'valid' && read.draft.revision > revision) {
      return { ok: true, cleared: false };
    }
  }
  try {
    storage.removeItem(draftKey(scope));
    return { ok: true, cleared: true };
  } catch (error) {
    return { ok: false, warning: storageWarning(error, 'clear') };
  }
}

export function clearDraftAtKey(
  key: string,
  expected: DraftIdentity,
  kind: DraftStorageKind,
  storages: DraftStorages = resolveDraftStorages(),
): DraftResult {
  const storage = storageByKind(kind, storages);
  if (!storage) return { ok: true, cleared: false };
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    return { ok: false, warning: storageWarning(error, 'read') };
  }
  if (raw === null) return { ok: true, cleared: false };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: true, cleared: false, warning: 'Draft changed since review; left in place.' };
  }
  const draft = parseEnvelope(value);
  if (!draft) {
    return { ok: true, cleared: false, warning: 'Draft changed since review; left in place.' };
  }
  const owner = draft.owner || null;
  if (
    owner !== expected.owner ||
    draft.revision !== expected.revision ||
    draft.savedAt !== expected.savedAt ||
    draftFingerprint(draft) !== expected.fingerprint
  ) {
    return { ok: true, cleared: false, warning: 'Draft changed since review; left in place.' };
  }
  try {
    storage.removeItem(key);
    return { ok: true, cleared: true };
  } catch (error) {
    return { ok: false, warning: storageWarning(error, 'clear') };
  }
}

export function migrateDraft(
  from: DraftScope,
  characterId: string,
  storages: DraftStorages = resolveDraftStorages(),
): DraftResult & { migrated: boolean } {
  if (from.kind !== 'new') return { ok: true, migrated: false };
  const read = readDraft(from, storages);
  if (read.status !== 'valid') {
    return {
      ok: read.status === 'none',
      migrated: false,
      ...(read.status === 'invalid' || read.status === 'unavailable' ? { warning: read.warning } : {}),
    };
  }
  const target = characterDraftScope(characterId, from.tabId);
  const written = writeDraft(
    target,
    read.draft.character,
    {
      savedId: characterId,
      revision: read.draft.revision,
      baseCharacter: null,
      baseFingerprint: read.draft.baseFingerprint,
      savedAt: read.draft.savedAt,
      requiresReview: read.draft.requiresReview,
    },
    storages,
  );
  if (!written.ok) return { ...written, migrated: false };
  const removed = clearDraft(from, undefined, storages);
  return {
    ok: removed.ok,
    migrated: true,
    ...(removed.warning ? { warning: removed.warning } : {}),
  };
}

export function draftFingerprint(draft: DraftEnvelope): string {
  return canonicalJson(draft);
}

export function isDraftBaseChanged(
  draft: DraftEnvelope,
  serverCharacter: Character,
): boolean {
  return draft.requiresReview === true || (draft.baseFingerprint !== null && draft.baseFingerprint !== characterFingerprint(serverCharacter));
}
