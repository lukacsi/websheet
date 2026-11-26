import type { CharacterNotes } from '@/types/character';
import { canonicalJson, chunkAiDocument, entityAliases, selectRelevantEntities, type NoteChunk } from './notes-analysis';

export function sourceText(notes: CharacterNotes, entryId: string | null): string | null {
  return entryId === null ? notes.general : notes.entries.find((entry) => entry.id === entryId)?.detail ?? null;
}
export async function entryChunks(notes: CharacterNotes, characterId: string, entryId: string | null) {
  const text = sourceText(notes, entryId);
  return text === null ? [] : chunkAiDocument(text, { characterId, entryId, kind: entryId === null ? 'general' : 'entry' });
}
export function chunkIdentity(chunk: NoteChunk, notes: CharacterNotes): string {
  const context = canonicalJson([chunk.headingPath, chunk.contextBefore, chunk.contextAfter]);
  const entities = selectRelevantEntities(`${chunk.text}${context}`, notes.entries.map((entry) => ({ id: entry.id, name: entry.name, aliases: entityAliases(entry) })));
  return canonicalJson([chunk.id, chunk.fingerprint, context, entities]);
}
export function sourceIsSaved(current: CharacterNotes, saved: CharacterNotes, entryId: string | null): boolean {
  return sourceText(current, entryId) !== null && canonicalJson(current) === canonicalJson(saved);
}

export const aiSourceIdentity = (characterId: string, entryId: string | null) => JSON.stringify([characterId, entryId]);
export function shouldSubmitChunk(manual: boolean, previous: Set<string> | undefined, attempted: Set<string>, identity: string): boolean {
  return manual || (!!previous && !previous.has(identity) && !attempted.has(identity));
}

export interface AiPublication {
  signal: AbortSignal;
  current: () => boolean;
  finish: () => void;
}

/** An identity returning to A is still a new generation; abort alone is not a publication guard. */
export class AiPublicationScope {
  private identity = '';
  private generation = 0;
  private controllers = new Set<AbortController>();
  enter(characterId: string, entryId: string | null): void {
    const identity = aiSourceIdentity(characterId, entryId);
    if (identity === this.identity) return;
    this.invalidate();
    this.identity = identity;
  }
  invalidate(): void {
    this.generation++;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
  }
  begin(): AiPublication {
    const generation = this.generation;
    const controller = new AbortController();
    this.controllers.add(controller);
    return {
      signal: controller.signal,
      current: () => generation === this.generation && !controller.signal.aborted,
      finish: () => { controller.abort(); this.controllers.delete(controller); },
    };
  }
}
