import { useEffect, useState } from 'react';
import { fetchAll } from '@/api/pocketbase';
import type { CharacterClass, Class, ClassFeature, Subclass } from '@/types';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';
import { isAdvisoryClassFeature } from '@/utils/multiclass-sheet';

// Static catalogue only. Never cache character reads, saves or AI accounting.
let catalogRequest: Promise<{ classes: Class[]; subclasses: Subclass[] }> | undefined;
const featureRequests = new Map<string, Promise<ClassFeature[]>>();
function catalog() {
  return catalogRequest ??= Promise.all([
    fetchAll<Class>('classes', undefined, 'name'),
    fetchAll<Subclass>('subclasses', undefined, 'name'),
  ]).then(([classes, subclasses]) => ({ classes, subclasses })).catch((error: unknown) => {
    catalogRequest = undefined;
    throw error;
  });
}
function classFeatures(name: string, source: string) {
  const key = `${name}|${source}`;
  let request = featureRequests.get(key);
  if (!request) {
    request = fetchAll<ClassFeature>('class_features',
      `className="${name.replace(/"/g, '\\"')}" && classSource="${source.replace(/"/g, '\\"')}"`, 'level,name');
    featureRequests.set(key, request);
    request.catch(() => featureRequests.delete(key));
  }
  return request;
}

export function useMulticlassCatalog(rows: CharacterClass[]) {
  const [data, setData] = useState<{ classes: Class[]; subclasses: Subclass[]; features: ClassFeature[] }>({ classes: [], subclasses: [], features: [] });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const sources = JSON.stringify(rows.map((row) => [row.classId, row.className, row.classSource]));
  useEffect(() => {
    let active = true;
    catalog().then(async (base) => {
      if (active) setLoading(true);
      const identities: string[][] = JSON.parse(sources);
      const requests = identities.map(([id, name, source]) => {
        const cls = base.classes.find((candidate) => candidate.id === id);
        return classFeatures(cls?.name ?? name, cls?.source ?? source ?? '');
      });
      const features = (await Promise.all(requests)).flat();
      if (active) { setData({ ...base, features }); setError(''); }
    }).catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Catalogue unavailable; manual editing remains available.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sources]);
  return { ...data, loading, error };
}

export function useOwnClassFeatures(rows: CharacterClass[], chosen: string[] = []) {
  const catalog = useMulticlassCatalog(rows);
  const result = analyzeMulticlassForSheet({ classes: rows }, catalog);
  const selected = result.status === 'valid' ? result.analysis.features.all : [];
  return {
    loading: catalog.loading, error: result.status === 'invalid' ? `Class features paused: ${result.error.message}. Repair class levels; custom features remain editable.` : catalog.error,
    features: selected.filter((feature) => !isAdvisoryClassFeature(feature) || chosen.includes(feature.id ?? '')),
    optional: selected.filter(isAdvisoryClassFeature),
  };
}
