import {
  SKILL_ABILITY,
  type CharacterClass,
  type Class,
  type Edition,
  type Skill,
} from '../../types';
import type {
  GainedProficiencySet,
  MulticlassCatalog,
  MulticlassProficiencyResult,
} from './types';
import { resolveClassRows } from './catalog';
import { uniqueWarnings } from './validation';

const SKILLS = new Set<string>(Object.keys(SKILL_ABILITY));

function stringArray(raw: unknown, warnings: string[], label: string): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push(`Ignored non-array ${label} proficiencies.`);
    return [];
  }
  return raw.filter((entry): entry is string => {
    if (typeof entry === 'string') return true;
    warnings.push(`Ignored non-string ${label} proficiency.`);
    return false;
  });
}

function toolKeys(raw: unknown, warnings: string[]): string[] {
  if (raw === undefined) return [];
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw)) return raw.flatMap((entry) => toolKeys(entry, warnings));
  if (typeof raw !== 'object' || raw === null) {
    warnings.push('Ignored malformed tool proficiency metadata.');
    return [];
  }
  return Object.entries(raw)
    .filter(([, value]) => Boolean(value))
    .map(([key]) => key);
}

function skillChoices(raw: unknown, warnings: string[]): Array<{ from: Skill[]; count: number }> {
  if (raw === undefined) return [];
  const entries = Array.isArray(raw) ? raw : [raw];
  const choices: Array<{ from: Skill[]; count: number }> = [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) {
      warnings.push('Ignored malformed skill proficiency choice.');
      continue;
    }
    const record = entry as Record<string, unknown>;
    const choose =
      typeof record.choose === 'object' && record.choose !== null
        ? (record.choose as Record<string, unknown>)
        : record;
    const fromRaw = choose.from;
    const count = choose.count;
    if (!Array.isArray(fromRaw) || typeof count !== 'number' || !Number.isSafeInteger(count)) {
      warnings.push('Ignored skill proficiency choice without a valid from/count pair.');
      continue;
    }
    const from = fromRaw.filter((skill): skill is Skill => {
      if (typeof skill === 'string' && SKILLS.has(skill)) return true;
      warnings.push(`Ignored unknown skill proficiency "${String(skill)}".`);
      return false;
    });
    if (from.length > 0 && count > 0) choices.push({ from, count });
  }
  return choices;
}

export function multiclassGainedProficiencies(
  rows: CharacterClass[],
  catalogInput: MulticlassCatalog | Class[],
  options: { includeFirst?: boolean; edition?: Edition } = {},
): MulticlassProficiencyResult {
  const catalog = Array.isArray(catalogInput) ? { classes: catalogInput } : catalogInput;
  const resolvedRows = resolveClassRows(rows, catalog, options.edition ?? 'one');
  const gained: GainedProficiencySet[] = [];
  const warnings: string[] = [];

  resolvedRows.forEach((resolved, index) => {
    warnings.push(...resolved.warnings);
    if (index === 0 && !options.includeFirst) return;
    const granted = resolved.classDef?.multiclassing?.proficienciesGained;
    if (!granted) return;
    const rowWarnings: string[] = [];
    const tools = [
      ...stringArray(granted.tools, rowWarnings, 'tool'),
      ...toolKeys(granted.toolProficiencies, rowWarnings),
    ];
    gained.push({
      rowId: resolved.rowId,
      className: resolved.className,
      armor: stringArray(granted.armor, rowWarnings, 'armor'),
      weapons: stringArray(granted.weapons, rowWarnings, 'weapon'),
      tools: [...new Set(tools)],
      skills: skillChoices(granted.skills, rowWarnings),
      warnings: uniqueWarnings(rowWarnings),
    });
    warnings.push(...rowWarnings);
  });

  return {
    gained,
    startingSavingThrowsPreserved: true,
    warnings: uniqueWarnings(warnings),
  };
}
