export const PREVIEW_READ_ID_HEADER = 'X-Websheet-Read-Id';

interface PreviewWriteBase {
  etag: string;
  version: number;
}

const characterWriteBases = new Map<string, PreviewWriteBase>();
const characterReadEtags = new Map<string, string>();

/** Bind the CAS base to a remote record only after the caller adopts that record. */
export function adoptPreviewWriteBase(characterId: string, etag: string | null): void {
  if (!etag) return;
  const version = (characterWriteBases.get(characterId)?.version ?? 0) + 1;
  characterWriteBases.set(characterId, { etag, version });
}

export function getPreviewWriteBase(characterId: string): string | undefined {
  return characterWriteBases.get(characterId)?.etag;
}

export function getPreviewWriteBaseVersion(characterId: string): number {
  return characterWriteBases.get(characterId)?.version ?? 0;
}

export function completePreviewWrite(
  characterId: string,
  etag: string,
  expectedVersion: number,
): boolean {
  if (getPreviewWriteBaseVersion(characterId) !== expectedVersion) return false;
  adoptPreviewWriteBase(characterId, etag);
  return true;
}

export function resetPreviewWriteBases(): void {
  characterWriteBases.clear();
  characterReadEtags.clear();
}

export function storePreviewReadEtag(readId: string, etag: string): void {
  characterReadEtags.set(readId, etag);
}

export function takePreviewReadEtag(readId: string): string | null {
  const etag = characterReadEtags.get(readId) ?? null;
  characterReadEtags.delete(readId);
  return etag;
}
