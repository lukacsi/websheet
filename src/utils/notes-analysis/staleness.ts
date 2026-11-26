import type { NoteEntry } from '@/types/character';
import { sha256Hex } from './hash';

export interface AnalysisJobSnapshot {
  characterId: string;
  entryId: string | null;
  content: string;
  context: string;
  promptVersion: string;
  schemaVersion: string;
}

export interface AnalysisJobScope {
  characterId: string;
  entryId: string | null;
  contentFingerprint: string;
  contextFingerprint: string;
  promptVersion: string;
  schemaVersion: string;
}

export interface AnalysisVersions {
  promptVersion: string;
  schemaVersion: string;
}

export function snapshotFromEntry(
  characterId: string,
  entry: Pick<NoteEntry, 'id' | 'detail'>,
  context: string,
  versions: AnalysisVersions,
): AnalysisJobSnapshot {
  return {
    characterId,
    entryId: entry.id,
    content: entry.detail ?? '',
    context,
    ...versions,
  };
}

export async function createJobScope(snapshot: AnalysisJobSnapshot): Promise<AnalysisJobScope> {
  const [contentFingerprint, contextFingerprint] = await Promise.all([
    sha256Hex(snapshot.content),
    sha256Hex(snapshot.context),
  ]);
  return {
    characterId: snapshot.characterId,
    entryId: snapshot.entryId,
    contentFingerprint,
    contextFingerprint,
    promptVersion: snapshot.promptVersion,
    schemaVersion: snapshot.schemaVersion,
  };
}

export async function isJobStale(
  scope: AnalysisJobScope,
  current: AnalysisJobSnapshot | null,
): Promise<boolean> {
  if (!current) return true;
  if (current.characterId !== scope.characterId) return true;
  if (current.entryId !== scope.entryId) return true;
  if (current.promptVersion !== scope.promptVersion) return true;
  if (current.schemaVersion !== scope.schemaVersion) return true;
  const [contentFingerprint, contextFingerprint] = await Promise.all([
    sha256Hex(current.content),
    sha256Hex(current.context),
  ]);
  return contentFingerprint !== scope.contentFingerprint
    || contextFingerprint !== scope.contextFingerprint;
}

export async function acceptJobResult(
  scope: AnalysisJobScope,
  current: AnalysisJobSnapshot | null,
): Promise<boolean> {
  return !(await isJobStale(scope, current));
}
