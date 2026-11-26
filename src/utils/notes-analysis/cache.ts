import { containsTerm, normalizeEntityTerm } from './entities';
import { canonicalJson, sha256Hex } from './hash';

export interface CacheScope {
  characterId: string;
  entryId: string | null;
}

export interface CacheEntity {
  id: string;
  name?: string;
  aliases?: readonly string[];
}

export interface AnalysisKeyInput {
  content: string;
  context?: string;
  entities?: readonly CacheEntity[];
  model: string;
  settings?: Readonly<Record<string, unknown>>;
  promptVersion: string;
  schemaVersion: string;
}

export interface AnalysisCacheOptions<T> {
  capacity: number;
  validate: (value: unknown) => value is T;
}

interface StoredValue<T> {
  value: T;
  scope: CacheScope;
}

function entityMaterial(entity: CacheEntity): { id: string; aliases: string[] } {
  const aliases = new Set<string>();
  for (const surface of [entity.name, ...(entity.aliases ?? [])]) {
    const normalized = normalizeEntityTerm(surface ?? '');
    if (normalized) aliases.add(normalized);
  }
  return { id: entity.id, aliases: Array.from(aliases).sort() };
}

export async function analysisCacheKey(input: AnalysisKeyInput): Promise<string> {
  const entities = (input.entities ?? [])
    .map(entityMaterial)
    .sort((a, b) => a.id.localeCompare(b.id));
  return sha256Hex(canonicalJson({
    content: input.content,
    context: input.context ?? '',
    entities,
    model: input.model,
    settings: input.settings ?? {},
    promptVersion: input.promptVersion,
    schemaVersion: input.schemaVersion,
  }));
}

export function selectRelevantEntities<T extends CacheEntity>(text: string, entities: readonly T[]): T[] {
  return entities.filter((entity) => {
    if (entity.name && containsTerm(text, entity.name)) return true;
    return (entity.aliases ?? []).some((alias) => containsTerm(text, alias));
  });
}

export class AnalysisCache<T> {
  private readonly entries = new Map<string, StoredValue<T>>();
  private readonly capacity: number;
  private readonly validate: (value: unknown) => value is T;

  constructor(options: AnalysisCacheOptions<T>) {
    if (!Number.isInteger(options.capacity) || options.capacity <= 0) {
      throw new RangeError('AnalysisCache capacity must be a positive integer');
    }
    this.capacity = options.capacity;
    this.validate = options.validate;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const stored = this.entries.get(key);
    if (!stored) return undefined;
    this.entries.delete(key);
    this.entries.set(key, stored);
    return stored.value;
  }

  set(key: string, value: unknown, scope: CacheScope): boolean {
    if (!this.validate(value)) return false;
    this.entries.delete(key);
    if (this.entries.size >= this.capacity) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, scope: { ...scope } });
    return true;
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  deleteScope(scope: Partial<CacheScope>): number {
    let removed = 0;
    for (const [key, stored] of this.entries) {
      if (scope.characterId !== undefined && stored.scope.characterId !== scope.characterId) continue;
      if (scope.entryId !== undefined && stored.scope.entryId !== scope.entryId) continue;
      this.entries.delete(key);
      removed += 1;
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }
}
