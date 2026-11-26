import { z } from 'zod';
import type { Class } from '@/types';
import type { ClassSpellProfile, PactPoolResult, ResolvedClassRow } from './types';
import { uniqueWarnings } from './validation';

export interface PactTable {
  cantripsByLevel: Array<number | undefined>;
  knownOrPreparedByLevel: Array<number | undefined>;
  slotsByLevel: number[];
  slotLevelByLevel: number[];
  invocationsByLevel: Array<number | undefined>;
  warnings: string[];
}

const tableGroupSchema = z.object({
  colLabels: z.array(z.unknown()).optional(),
  rows: z.array(z.unknown()).optional(),
});

function labelText(raw: string): string {
  const filtered = raw.match(/^\{@filter\s+([^|}]+)/);
  const base = filtered?.[1] ?? raw;
  return base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseSlotLevelCell(cell: unknown): number | null {
  if (typeof cell === 'number') {
    return Number.isSafeInteger(cell) && cell >= 1 && cell <= 9 ? cell : null;
  }
  if (typeof cell !== 'string') return null;
  const ordinal = cell.match(/([1-9])(?:st|nd|rd|th)\b/i);
  if (ordinal) return Number(ordinal[1]);
  const numeric = cell.match(/\b([1-9])\b/);
  return numeric ? Number(numeric[1]) : null;
}

function nonNegativeInteger(cell: unknown): number | undefined {
  return typeof cell === 'number' && Number.isSafeInteger(cell) && cell >= 0
    ? cell
    : undefined;
}

/**
 * Parse Pact Magic from `classTableGroups` by column label. Classic and 2024
 * column orders differ; nothing here depends on a fixed index.
 */
export function parsePactTable(classDef: Class): PactTable | null {
  const warnings: string[] = [];
  const groups = z.array(z.unknown()).safeParse(classDef.classTableGroups);
  if (!groups.success) return null;

  for (const rawGroup of groups.data) {
    const group = tableGroupSchema.safeParse(rawGroup);
    if (!group.success || !group.data.colLabels || !group.data.rows) {
      warnings.push(`Ignored malformed class table group for ${classDef.name}.`);
      continue;
    }
    const labels = group.data.colLabels.map((label) =>
      typeof label === 'string' ? labelText(label) : '',
    );
    const slotCol = labels.findIndex((label) => label.includes('spell slot'));
    const levelCol = labels.findIndex((label) => label.includes('slot level'));
    if (slotCol < 0 || levelCol < 0) continue;

    const cantripCol = labels.findIndex((label) => label.includes('cantrip'));
    const knownCol = labels.findIndex(
      (label) => label.includes('spells known') || label.includes('prepared'),
    );
    const invocationCol = labels.findIndex((label) => label.includes('invocation'));

    const result: PactTable = {
      cantripsByLevel: [],
      knownOrPreparedByLevel: [],
      slotsByLevel: [],
      slotLevelByLevel: [],
      invocationsByLevel: [],
      warnings,
    };

    for (const rawRow of group.data.rows) {
      const row = z.array(z.unknown()).safeParse(rawRow);
      if (!row.success) {
        warnings.push(`Ignored malformed Pact row for ${classDef.name}.`);
        continue;
      }
      const slotCount = nonNegativeInteger(row.data[slotCol]);
      const slotLevel = parseSlotLevelCell(row.data[levelCol]);
      if (slotCount === undefined || slotLevel === null) {
        warnings.push(`Ignored Pact row with invalid slot cells for ${classDef.name}.`);
        continue;
      }
      result.slotsByLevel.push(slotCount);
      result.slotLevelByLevel.push(slotLevel);
      result.cantripsByLevel.push(
        cantripCol >= 0 ? nonNegativeInteger(row.data[cantripCol]) : undefined,
      );
      result.knownOrPreparedByLevel.push(
        knownCol >= 0 ? nonNegativeInteger(row.data[knownCol]) : undefined,
      );
      result.invocationsByLevel.push(
        invocationCol >= 0 ? nonNegativeInteger(row.data[invocationCol]) : undefined,
      );
    }

    if (result.slotsByLevel.length > 0) {
      result.warnings.push(...uniqueWarnings(warnings));
      return result;
    }
    warnings.push(`Pact table for ${classDef.name} had no usable rows.`);
  }
  return null;
}

function manualPactPool(resolved: ResolvedClassRow): PactPoolResult | null {
  const override = resolved.row.overrides?.pact;
  if (!override) return null;
  const warnings = [...resolved.warnings];
  if (!Number.isSafeInteger(override.slots) || override.slots < 0) {
    warnings.push(`Manual Pact slot count is invalid for ${resolved.className}.`);
  }
  if (!Number.isSafeInteger(override.slotLevel) || override.slotLevel < 1 || override.slotLevel > 5) {
    warnings.push(`Manual Pact slot level must be 1-5 for ${resolved.className}.`);
  }
  const valid =
    Number.isSafeInteger(override.slots) &&
    override.slots >= 0 &&
    Number.isSafeInteger(override.slotLevel) &&
    override.slotLevel >= 1 &&
    override.slotLevel <= 5;
  return {
    rowId: resolved.rowId,
    classKey: resolved.rowId,
    classId: resolved.classId,
    className: resolved.className,
    classLevel: resolved.level,
    source: valid ? 'manual' : 'unavailable',
    slotCount: valid ? override.slots : 0,
    slotLevel: valid ? override.slotLevel : 0,
    warnings: uniqueWarnings(warnings),
  };
}

export function computePactPools(
  rows: ResolvedClassRow[],
  profiles: ClassSpellProfile[],
): PactPoolResult[] {
  const byRow = new Map(profiles.map((profile) => [profile.rowId, profile]));
  const pools: PactPoolResult[] = [];

  for (const resolved of rows) {
    const profile = byRow.get(resolved.rowId);
    if (!profile || profile.progression !== 'pact') continue;
    const manual = manualPactPool(resolved);
    if (manual) {
      pools.push(manual);
      continue;
    }

    const warnings = [...resolved.warnings, ...profile.warnings];
    const table = resolved.classDef ? parsePactTable(resolved.classDef) : null;
    if (!table) {
      warnings.push(`No Pact table is available for ${resolved.className}; manual support required.`);
      pools.push({
        rowId: resolved.rowId,
        classKey: resolved.rowId,
        classId: resolved.classId,
        className: resolved.className,
        classLevel: resolved.level,
        source: 'unavailable',
        slotCount: 0,
        slotLevel: 0,
        warnings: uniqueWarnings(warnings),
      });
      continue;
    }
    warnings.push(...table.warnings);
    const index = resolved.level - 1;
    const slotCount = table.slotsByLevel[index];
    const tableLevel = table.slotLevelByLevel[index];
    if (slotCount === undefined || tableLevel === undefined) {
      warnings.push(`Pact table has no row for ${resolved.className} level ${resolved.level}.`);
    }
    if (tableLevel !== undefined && (tableLevel < 1 || tableLevel > 5)) {
      warnings.push(
        `Pact slot level ${tableLevel} for ${resolved.className} is outside 1-5; Mystic Arcanum is not a Pact slot.`,
      );
    }
    const valid =
      slotCount !== undefined &&
      tableLevel !== undefined &&
      tableLevel >= 1 &&
      tableLevel <= 5;
    pools.push({
      rowId: resolved.rowId,
      classKey: resolved.rowId,
      classId: resolved.classId,
      className: resolved.className,
      classLevel: resolved.level,
      source: valid ? 'class-table' : 'unavailable',
      slotCount: valid ? slotCount : 0,
      slotLevel: valid ? tableLevel : 0,
      cantripsKnown: table.cantripsByLevel[index],
      knownOrPrepared: table.knownOrPreparedByLevel[index],
      invocationsKnown: table.invocationsByLevel[index],
      warnings: uniqueWarnings(warnings),
    });
  }
  return pools;
}
