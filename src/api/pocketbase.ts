import PocketBase, { type RecordModel } from 'pocketbase';
import {
  ensurePreviewSession,
  previewFetch,
  readPreviewRuntimeConfig,
} from './preview';
import {
  adoptPreviewWriteBase,
  PREVIEW_READ_ID_HEADER,
  takePreviewReadEtag,
} from './preview-write-base';

const previewEnabled = import.meta.env.VITE_WEBSHEET_PREVIEW === '1';
const previewConfig = previewEnabled ? readPreviewRuntimeConfig() : null;
if (previewEnabled && !previewConfig) {
  throw new Error('Preview runtime is enabled but its capability meta tag is missing; refusing to start');
}

// In preview mode the SDK is same-origin (Vite proxies only to the preview BFF).
// Production keeps the existing VITE_PB_URL behavior untouched.
const pb = new PocketBase(
  previewEnabled ? '/' : (import.meta.env.VITE_PB_URL ?? 'http://127.0.0.1:8090'),
);

if (previewConfig) {
  const config = previewConfig;
  pb.beforeSend = async (url, options) => {
    await ensurePreviewSession(config);
    return {
      url,
      options: {
        ...options,
        fetch: previewFetch,
      },
    };
  };
}

export default pb;

/** Fetch all records from a collection, auto-paginating */
export async function fetchAll<T = RecordModel>(
  collection: string,
  filter?: string,
  sort?: string,
): Promise<T[]> {
  const records = await pb.collection(collection).getFullList({
    filter,
    sort,
    ...(collection !== 'characters' ? { requestKey: null } : {}),
  });
  return records as unknown as T[];
}

/** Fetch a single record by ID */
export async function fetchOne<T = RecordModel>(
  collection: string,
  id: string,
): Promise<T> {
  const record = await pb.collection(collection).getOne(id, collection !== 'characters' ? { requestKey: null } : undefined);
  return record as unknown as T;
}

let characterReadCounter = 0;

export interface CharacterRead<T> {
  record: T;
  etag: string | null;
}

/** Read a character without changing the preview CAS base. Adopt explicitly after accepting the record. */
export async function fetchCharacterRecord<T = RecordModel>(
  id: string,
): Promise<CharacterRead<T>> {
  characterReadCounter += 1;
  const readId = `read-${Date.now()}-${characterReadCounter}`;
  try {
    const record = await pb.collection('characters').getOne(
      id,
      previewEnabled ? { headers: { [PREVIEW_READ_ID_HEADER]: readId } } : undefined,
    );
    return {
      record: record as unknown as T,
      etag: previewEnabled ? takePreviewReadEtag(readId) : null,
    };
  } finally {
    if (previewEnabled) takePreviewReadEtag(readId);
  }
}

export function adoptCharacterWriteBase(characterId: string, etag: string | null): void {
  if (previewEnabled) adoptPreviewWriteBase(characterId, etag);
}

/** Create a record in a collection */
export async function createRecord<T = RecordModel>(
  collection: string,
  data: Record<string, unknown>,
): Promise<T> {
  const record = await pb.collection(collection).create(data);
  return record as unknown as T;
}

/** Update an existing record */
export async function updateRecord<T = RecordModel>(
  collection: string,
  id: string,
  data: Record<string, unknown>,
): Promise<T> {
  const record = await pb.collection(collection).update(id, data, { requestKey: null });
  return record as unknown as T;
}
