import {
  characterDraftKeyPrefix,
  legacyCharacterDraftKey,
  readDraftAtKey,
  resolveDraftStorages,
  type DraftEnvelope,
  type DraftStorages,
} from './character-draft';

export interface DraftCandidate {
  key: string;
  owner: string | null;
  draft: DraftEnvelope;
}

export interface DraftListing {
  drafts: DraftCandidate[];
  warning?: string;
}

export function listCharacterDrafts(
  characterId: string,
  storages: DraftStorages = resolveDraftStorages(),
): DraftListing {
  const storage = storages.local;
  if (!storage) {
    return { drafts: [], warning: 'Draft storage is unavailable; local recovery is unavailable.' };
  }
  const legacyKey = legacyCharacterDraftKey(characterId);
  const prefix = characterDraftKeyPrefix(characterId);
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && (key === legacyKey || key.startsWith(prefix))) keys.push(key);
    }
  } catch {
    return {
      drafts: [],
      warning: 'Draft storage could not be enumerated; local recovery is unavailable.',
    };
  }
  const drafts: DraftCandidate[] = [];
  let warning: string | undefined;
  for (const key of keys) {
    const read = readDraftAtKey(characterId, key, storages);
    if (read.status === 'valid') {
      drafts.push({ key, owner: read.draft.owner || null, draft: read.draft });
    } else if (read.status === 'invalid') {
      warning ??= read.warning;
    }
  }
  drafts.sort((left, right) => Date.parse(right.draft.savedAt) - Date.parse(left.draft.savedAt));
  return { drafts, ...(warning ? { warning } : {}) };
}
