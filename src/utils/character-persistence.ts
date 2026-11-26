import type { Character } from '@/types';
import { serializeCharacter } from './character-import';
import type { DraftMeta, DraftResult } from './character-draft';

export type SaveState = 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

export interface SaveStatus {
  state: SaveState;
  revision: number;
  savedRevision: number;
  savedId: string | null;
  draftWarning?: string;
  error?: string;
}

export type SaveOutcome = SaveStatus;

/** Merge only an explicit passphrase change; never replace the latest editor snapshot. */
export function mergeExplicitPassphrase(
  latest: Character,
  provided: Character | undefined,
): Character {
  if (
    !provided ||
    provided.passphraseHash === undefined ||
    provided.passphraseHash === latest.passphraseHash
  ) {
    return latest;
  }
  return { ...latest, passphraseHash: provided.passphraseHash };
}

export interface SaveRequest {
  recordId: string | null;
  character: Character;
  payload: Record<string, unknown>;
  revision: number;
}

export interface SavedSnapshot {
  id: string;
  character: Character;
  revision: number;
}

export interface TimerApi {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface PersistenceOptions {
  save: (request: SaveRequest) => Promise<{ id: string }>;
  onStatus?: (status: SaveStatus) => void;
  onSaved?: (snapshot: SavedSnapshot) => void;
  onCreated?: (id: string) => void;
  onFailure?: (kind: 'conflict' | 'error', error: unknown) => void;
  writeDraft?: (character: Character, meta: DraftMeta) => DraftResult;
  clearDraft?: (revision: number, savedId: string | null) => DraftResult;
  isConflict?: (error: unknown) => boolean;
  timers?: TimerApi;
  debounceMs?: number;
}

const defaultTimers: TimerApi = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Save failed';
}

export class CharacterPersistenceController {
  private readonly options: PersistenceOptions;
  private readonly timers: TimerApi;
  private readonly debounceMs: number;
  private current: Character;
  private revision = 0;
  private savedRevision = 0;
  private savedId: string | null = null;
  private savedCharacter: Character | null = null;
  private generation = 0;
  private state: SaveState = 'saved';
  private conflict = false;
  private error: string | undefined;
  private draftWarning: string | undefined;
  private createRequested = false;
  private forceSave = false;
  private timer: unknown = null;
  private running = false;
  private suspended = false;
  private waiters: Array<(outcome: SaveOutcome) => void> = [];
  private drain: Promise<SaveOutcome> | null = null;

  constructor(character: Character, options: PersistenceOptions) {
    this.current = character;
    this.options = options;
    this.timers = options.timers ?? defaultTimers;
    this.debounceMs = options.debounceMs ?? 1500;
  }

  getStatus(): SaveStatus {
    return this.outcome();
  }

  getLastSaved(): Character | null {
    return this.savedCharacter;
  }

  hasPending(): boolean {
    if (this.conflict || this.state === 'error') return true;
    return this.savedId === null
      ? this.createRequested || this.revision > 0
      : this.revision > this.savedRevision;
  }

  isSaving(): boolean {
    return this.running;
  }

  setDraftWarning(warning: string | undefined): void {
    this.draftWarning = warning;
    this.emit();
  }

  acceptServer(id: string, character: Character): void {
    this.resetGeneration();
    this.savedId = id;
    this.current = character;
    this.savedCharacter = character;
    this.revision = 0;
    this.savedRevision = 0;
    this.state = 'saved';
    this.createRequested = false;
    this.emit();
  }

  resetLocal(character: Character, revision = 0): void {
    this.resetGeneration();
    this.savedId = null;
    this.savedCharacter = null;
    this.current = character;
    this.revision = revision;
    this.savedRevision = 0;
    this.state = revision > 0 ? 'dirty' : 'saved';
    this.createRequested = false;
    this.emit();
  }

  change(character: Character): void {
    this.current = character;
    this.revision += 1;
    if (this.state !== 'saving') this.state = this.conflict ? 'conflict' : 'dirty';
    this.persistDraft();
    this.emit();
    if (this.savedId && !this.conflict) this.schedule();
  }

  restore(character: Character, holdAutosave = false): void {
    this.current = character;
    this.revision += 1;
    if (holdAutosave) {
      this.conflict = true;
      this.clearTimer();
    }
    this.state = this.conflict ? 'conflict' : 'dirty';
    this.persistDraft();
    this.emit();
    if (!holdAutosave && this.savedId && !this.conflict) this.schedule();
  }

  saveNow(force = true): Promise<SaveOutcome> {
    if (this.suspended) return Promise.resolve(this.outcome());
    if (force) {
      this.conflict = false;
      this.error = undefined;
      this.forceSave = true;
      if (this.state === 'conflict' || this.state === 'error') this.state = 'dirty';
    }
    if (!this.savedId) this.createRequested = true;
    if (this.conflict || (this.state === 'error' && !force)) {
      return Promise.resolve(this.outcome());
    }
    this.clearTimer();
    return this.start();
  }

  retry(): Promise<SaveOutcome> {
    return this.saveNow(true);
  }

  flush(): Promise<SaveOutcome> {
    if (this.suspended || !this.savedId || this.conflict || this.state === 'error' || !this.needsWork()) {
      return Promise.resolve(this.outcome());
    }
    this.clearTimer();
    return this.start();
  }

  suspend(): void {
    this.suspended = true;
    this.generation += 1;
    this.clearTimer();
  }

  private resetGeneration(): void {
    this.generation += 1;
    this.suspended = false;
    this.conflict = false;
    this.error = undefined;
    this.draftWarning = undefined;
    this.forceSave = false;
    this.clearTimer();
  }

  private outcome(): SaveOutcome {
    return {
      state: this.state,
      revision: this.revision,
      savedRevision: this.savedRevision,
      savedId: this.savedId,
      ...(this.draftWarning ? { draftWarning: this.draftWarning } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  }

  private emit(): void {
    this.options.onStatus?.(this.outcome());
  }

  private persistDraft(): void {
    const result = this.options.writeDraft?.(this.current, {
      savedId: this.savedId,
      revision: this.revision,
      baseCharacter: this.savedCharacter,
      requiresReview: this.conflict,
    });
    if (result) this.draftWarning = result.ok ? undefined : result.warning;
  }

  private clearSavedDraft(revision: number): void {
    const result = this.options.clearDraft?.(revision, this.savedId);
    if (result) this.draftWarning = result.ok ? undefined : result.warning;
  }

  private needsWork(): boolean {
    if (this.forceSave) return true;
    if (!this.savedId) return this.createRequested || this.revision > this.savedRevision;
    return this.revision > this.savedRevision;
  }

  private schedule(): void {
    if (this.running || this.suspended) return;
    this.clearTimer();
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.start();
    }, this.debounceMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private start(): Promise<SaveOutcome> {
    if (this.suspended) return Promise.resolve(this.outcome());
    if (!this.drain) {
      this.drain = new Promise((resolve) => {
        this.waiters.push(resolve);
      });
    }
    if (!this.running) {
      this.running = true;
      void this.pump();
    }
    return this.drain;
  }

  private async pump(): Promise<void> {
    try {
      while (!this.conflict && this.state !== 'error' && this.needsWork()) {
        this.clearTimer();
        const generation = this.generation;
        const request: SaveRequest = {
          recordId: this.savedId,
          character: this.current,
          payload: serializeCharacter(this.current),
          revision: this.revision,
        };
        this.forceSave = false;
        this.state = 'saving';
        this.emit();

        let result: { id: string };
        try {
          result = await this.options.save(request);
        } catch (error) {
          if (generation !== this.generation) break;
          if (this.options.isConflict?.(error)) {
            this.conflict = true;
            this.state = 'conflict';
            this.options.onFailure?.('conflict', error);
          } else {
            this.state = 'error';
            this.options.onFailure?.('error', error);
          }
          this.error = errorMessage(error);
          this.emit();
          break;
        }

        if (generation !== this.generation) break;

        const created = request.recordId === null;
        this.savedId = created ? result.id : request.recordId;
        this.savedRevision = request.revision;
        this.savedCharacter = request.character;
        if (created) {
          this.createRequested = false;
          try {
            this.options.onCreated?.(result.id);
          } catch (error) {
            this.draftWarning = errorMessage(error);
          }
        }
        this.options.onSaved?.({
          id: result.id,
          character: request.character,
          revision: request.revision,
        });

        if (this.revision > request.revision) {
          this.state = 'dirty';
          this.persistDraft();
          this.emit();
          continue;
        }

        this.clearSavedDraft(request.revision);
        this.state = 'saved';
        this.emit();
      }
    } finally {
      this.running = false;
      const waiters = this.waiters;
      this.waiters = [];
      this.drain = null;
      const outcome = this.outcome();
      for (const resolve of waiters) resolve(outcome);
      if (!this.suspended && !this.conflict && this.state !== 'error' && this.needsWork()) {
        this.schedule();
      }
    }
  }
}
