import type { CharacterClass, Class, Edition, Subclass } from '@/types';
import type { MulticlassCatalog, ResolvedClassRow } from './types';
import { classRowKey, uniqueWarnings, validateClassRows } from './validation';

function editionMatches(def: { edition?: Edition }, edition: Edition | undefined): boolean {
  return edition === undefined || def.edition === undefined || def.edition === edition;
}

export function findClassDef(
  row: CharacterClass,
  classes: Class[],
  edition: Edition | undefined,
): { classDef?: Class; warnings: string[] } {
  const byId = classes.find((candidate) => candidate.id === row.classId);
  if (byId) return { classDef: byId, warnings: [] };

  const bySource = classes.filter(
    (candidate) =>
      candidate.name === row.className &&
      (!row.classSource || candidate.source === row.classSource) &&
      editionMatches(candidate, edition),
  );
  if (bySource.length === 1) return { classDef: bySource[0], warnings: [] };
  if (bySource.length > 1) {
    return {
      classDef: bySource[0],
      warnings: [`Multiple catalog classes match ${row.className}; using ${bySource[0].source}.`],
    };
  }

  const byName = classes.filter(
    (candidate) => candidate.name === row.className && editionMatches(candidate, edition),
  );
  if (byName.length === 1) return { classDef: byName[0], warnings: [] };
  if (byName.length > 1) {
    return {
      classDef: byName[0],
      warnings: [`Multiple catalog classes match ${row.className}; using ${byName[0].source}.`],
    };
  }
  return {
    warnings: [`No catalog record found for class ${row.className || row.classId}.`],
  };
}

export function findSubclass(
  row: CharacterClass,
  subclasses: Subclass[],
  className: string,
  edition: Edition,
): { subclass?: Subclass; warnings: string[] } {
  const warnings: string[] = [];
  if (row.subclassId) {
    const byId = subclasses.find((candidate) => candidate.id === row.subclassId);
    if (byId) return { subclass: byId, warnings };
    warnings.push(`No subclass catalog record found for ${row.subclassName ?? row.subclassId}.`);
  }
  if (!row.subclassName) return { subclass: undefined, warnings };

  const named = subclasses.filter(
    (candidate) =>
      (candidate.name === row.subclassName || candidate.shortName === row.subclassName) &&
      candidate.className === className,
  );
  if (named.length === 0) return { subclass: undefined, warnings };
  const exactEdition = named.filter((candidate) => editionMatches(candidate, edition));
  return { subclass: exactEdition[0] ?? named[0], warnings };
}

/** Identity/edition resolution must also work while an imported level needs repair. */
export function resolveClassMetadata(
  row: CharacterClass,
  classes: Class[],
  defaultEdition: Edition,
): Pick<ResolvedClassRow, 'classDef' | 'edition' | 'warnings'> {
  const requestedEdition = row.overrides?.edition ?? row.edition ?? defaultEdition;
  const lookup = findClassDef(row, classes, requestedEdition);
  const edition = lookup.classDef?.edition ?? requestedEdition;
  const warnings = [...lookup.warnings];
  if (lookup.classDef && row.edition && row.edition !== edition) {
    warnings.push(`Saved edition flag ${row.edition === 'classic' ? '2014' : '2024'} conflicts with ${lookup.classDef.name} · ${lookup.classDef.source} · ${edition === 'classic' ? '2014' : '2024'}. Catalogue rules are effective; saved data is unchanged. To change rules, use the edition-labelled Class picker.`);
  }
  return { classDef: lookup.classDef, edition, warnings };
}

export function resolveClassRows(
  rows: CharacterClass[],
  catalog: MulticlassCatalog,
  defaultEdition: Edition,
): ResolvedClassRow[] {
  const warnings = validateClassRows(rows);
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const classLookup = resolveClassMetadata(row, catalog.classes, defaultEdition);
    const classDef = classLookup.classDef;
    const resolvedEdition = classLookup.edition;
    const className = row.className || classDef?.name || 'Unknown class';
    const subclassLookup = findSubclass(
      row,
      catalog.subclasses ?? [],
      className,
      resolvedEdition,
    );
    const subclass = subclassLookup.subclass;
    const baseId = classRowKey(row);
    const rowId = seen.has(baseId) ? `${baseId}#${index}` : baseId;
    if (seen.has(baseId)) warnings.push(`Duplicate class row identity ${baseId}; suffixed with #${index}.`);
    seen.add(rowId);

    const rowWarnings = [...classLookup.warnings, ...subclassLookup.warnings];
    if (!subclass && row.subclassId) {
      rowWarnings.push(
        `Subclass ${row.subclassName ?? row.subclassId} cannot be resolved; subclass features are unavailable.`,
      );
    }
    return {
      row,
      rowId,
      classDef,
      subclass,
      className,
      classId: row.classId,
      classSource: row.classSource ?? classDef?.source,
      edition: resolvedEdition,
      level: row.level,
      warnings: uniqueWarnings(rowWarnings),
    };
  });
}
