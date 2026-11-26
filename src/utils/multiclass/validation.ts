import type { CharacterClass } from '@/types';

export type MulticlassValidationField = 'level' | 'classId' | 'rowId';

export class MulticlassValidationError extends RangeError {
  readonly field: MulticlassValidationField;
  readonly rowIndex: number;

  constructor(field: MulticlassValidationField, rowIndex: number, message: string) {
    super(message);
    this.name = 'MulticlassValidationError';
    this.field = field;
    this.rowIndex = rowIndex;
  }
}

/** Stable identity for spell origins and per-class hit-dice pools. */
export function classRowKey(row: CharacterClass, index?: number): string {
  const explicit = row.rowId?.trim();
  if (explicit) return explicit;
  const subclass = row.subclassId?.trim() || row.subclassName?.trim() || '';
  const base = `${row.classId}::${subclass}`;
  return index === undefined ? base : `${base}#${index}`;
}

/** Validate every class level; >20 is a supported manual case, not an error. */
export function validateClassRows(rows: CharacterClass[]): string[] {
  const warnings: string[] = [];
  rows.forEach((row, index) => {
    if (!Number.isSafeInteger(row.level) || row.level < 1) {
      throw new MulticlassValidationError(
        'level',
        index,
        `classes[${index}].level must be a positive safe integer, got ${String(row.level)}`,
      );
    }
    if (row.level > 20) {
      warnings.push(
        `${row.className || row.classId || `Class ${index + 1}`} level ${row.level} exceeds 20; manual support required.`,
      );
    }
    if (typeof row.classId !== 'string' || row.classId.trim() === '') {
      warnings.push(`classes[${index}] has no classId; catalog lookup and spell origins may be unavailable.`);
    }
  });
  return warnings;
}

export function sumClassLevels(rows: CharacterClass[]): number {
  return rows.reduce((sum, row) => sum + row.level, 0);
}

export function uniqueWarnings(warnings: string[]): string[] {
  return [...new Set(warnings.filter((warning) => warning.trim() !== ''))];
}
