import type { CharacterClass, Class, ClassFeature, Subclass } from '@/types';
import type { ClassFeatureSelection, FeatureSelection } from './types';
import { classRowKey, uniqueWarnings } from './validation';

const NON_STACKING = [/^extra attack(?:\s|\(|$)/i, /^unarmored defense(?:\s|\(|$)/i];

function isNonStacking(name: string): boolean {
  return NON_STACKING.some((pattern) => pattern.test(name.trim()));
}

/** Display-only non-stacking summary; never use `kept` as the full feature list. */
export function dedupeNonStackingFeatures(features: ClassFeature[]): {
  kept: ClassFeature[];
  suppressed: ClassFeature[];
} {
  const seen = new Set<string>();
  const kept: ClassFeature[] = [];
  const suppressed: ClassFeature[] = [];
  for (const feature of features) {
    if (!isNonStacking(feature.name)) {
      kept.push(feature);
      continue;
    }
    const key = feature.name.trim().toLowerCase().replace(/\s*\(.*\)$/, '');
    if (seen.has(key)) {
      suppressed.push(feature);
    } else {
      seen.add(key);
      kept.push(feature);
    }
  }
  return { kept, suppressed };
}

function featureIdentity(feature: ClassFeature): string {
  return feature.id
    ? `id:${feature.id}`
    : [
        feature.className,
        feature.classSource,
        feature.level,
        feature.isSubclassFeature ? 'subclass' : 'base',
        feature.subclassName ?? '',
        feature.name,
      ].join('|');
}

function dedupeIdenticalFeatures(features: ClassFeature[]): ClassFeature[] {
  const seen = new Set<string>();
  return features.filter((feature) => {
    const key = featureIdentity(feature);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function groupFeaturesByLevel(features: ClassFeature[]): Record<number, ClassFeature[]> {
  const grouped: Record<number, ClassFeature[]> = {};
  for (const feature of features) {
    (grouped[feature.level] ??= []).push(feature);
  }
  for (const level of Object.keys(grouped)) {
    grouped[Number(level)].sort((left, right) => left.name.localeCompare(right.name));
  }
  return grouped;
}

function findSubclass(row: CharacterClass, subclasses: Subclass[]): Subclass | undefined {
  if (row.subclassId) {
    const byId = subclasses.find((candidate) => candidate.id === row.subclassId);
    if (byId) return byId;
  }
  if (!row.subclassName) return undefined;
  return subclasses.find(
    (candidate) =>
      candidate.className === row.className &&
      (candidate.name === row.subclassName || candidate.shortName === row.subclassName),
  );
}

function featureMatchesClass(
  feature: ClassFeature,
  className: string,
  classSource: string | undefined,
): boolean {
  if (feature.className !== className) return false;
  return !classSource || feature.classSource === classSource;
}

export function selectClassFeatures(
  rows: CharacterClass[],
  features: ClassFeature[],
  subclasses: Subclass[] = [],
  classes: Class[] = [],
): FeatureSelection {
  const warnings: string[] = [];
  const byClass: ClassFeatureSelection[] = rows.map((row) => {
    const className = row.className;
    const subclass = findSubclass(row, subclasses);
    const subclassShortName = subclass?.shortName ?? row.subclassName;
    const classSource =
      row.classSource ??
      classes.find((candidate) => candidate.id === row.classId)?.source ??
      subclass?.classSource;
    const rowWarnings: string[] = [];
    if (row.subclassId && !subclass) {
      rowWarnings.push(
        `Subclass ${row.subclassName ?? row.subclassId} cannot be resolved for ${className}.`,
      );
    }
    if (!classSource && (subclassShortName || row.subclassId)) {
      rowWarnings.push(`No classSource is available to fetch ${className} subclass features.`);
    }

    const baseFeatures = features
      .filter(
        (feature) =>
          !feature.isSubclassFeature &&
          featureMatchesClass(feature, className, classSource) &&
          feature.level <= row.level,
      )
      .sort((left, right) => left.level - right.level || left.name.localeCompare(right.name));
    const subclassFeatures = subclassShortName
      ? features
          .filter(
            (feature) =>
              feature.isSubclassFeature &&
              featureMatchesClass(feature, className, classSource) &&
              feature.subclassName === subclassShortName &&
              feature.level <= row.level,
          )
          .sort((left, right) => left.level - right.level || left.name.localeCompare(right.name))
      : [];

    const subclassFetch =
      subclassShortName && classSource
        ? { className, classSource, subclassShortName }
        : null;
    warnings.push(...rowWarnings);
    return {
      rowId: classRowKey(row),
      className,
      classLevel: row.level,
      subclassShortName,
      subclassFetch,
      baseFeatures,
      subclassFeatures,
      warnings: uniqueWarnings(rowWarnings),
    };
  });

  const selected = byClass.flatMap((entry) => [
    ...entry.baseFeatures,
    ...entry.subclassFeatures,
  ]);
  const all = dedupeIdenticalFeatures(selected);
  const { suppressed } = dedupeNonStackingFeatures(all);
  return {
    byClass,
    all,
    suppressed,
    groupByLevel: groupFeaturesByLevel(all),
    warnings: uniqueWarnings(warnings),
  };
}
