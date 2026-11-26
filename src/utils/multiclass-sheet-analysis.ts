import {
  analyzeMulticlass,
  MulticlassValidationError,
  type MulticlassAnalysis,
  type MulticlassCatalog,
  type MulticlassCharacterInput,
} from './multiclass';

export type SheetMulticlassAnalysis =
  | { status: 'valid'; analysis: MulticlassAnalysis }
  | { status: 'invalid'; error: MulticlassValidationError };

export function analyzeMulticlassForSheet(
  character: MulticlassCharacterInput,
  catalog: MulticlassCatalog,
): SheetMulticlassAnalysis {
  try {
    return { status: 'valid', analysis: analyzeMulticlass(character, catalog) };
  } catch (error: unknown) {
    if (error instanceof MulticlassValidationError) return { status: 'invalid', error };
    throw error;
  }
}

export function classLevelText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export function parseClassLevelInput(text: string): number | null {
  if (!/^[1-9]\d*$/.test(text)) return null;
  const level = Number(text);
  return Number.isSafeInteger(level) ? level : null;
}
