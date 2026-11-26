import { isAbilityKey, type AbilityKey, type CastingProgression } from '../../types';
import type { ResolvedClassRow } from './types';

interface KnownSubclassCaster {
  className: string;
  names: string[];
  progression: CastingProgression;
  castingAbility: AbilityKey;
}

/** Exact known third-caster subclasses; unknown subclasses require an explicit override. */
export const KNOWN_SUBCLASS_CASTERS: KnownSubclassCaster[] = [
  {
    className: 'Fighter',
    names: ['Eldritch Knight'],
    progression: '1/3',
    castingAbility: 'int',
  },
  {
    className: 'Rogue',
    names: ['Arcane Trickster'],
    progression: '1/3',
    castingAbility: 'int',
  },
];

const PROGRESSIONS: ReadonlySet<string> = new Set(['full', '1/2', '1/3', 'pact', 'artificer']);

function normalizeProgression(raw: unknown): CastingProgression | null {
  return typeof raw === 'string' && PROGRESSIONS.has(raw) ? (raw as CastingProgression) : null;
}

/** First valid manual/subclass/parent/known candidate; blank and invalid catalog text is skipped. */
export function firstValidAbilityKey(...candidates: unknown[]): AbilityKey | undefined {
  return candidates.find(isAbilityKey);
}

function knownSubclassCaster(resolved: ResolvedClassRow): KnownSubclassCaster | undefined {
  const subclass = resolved.subclass;
  if (!subclass) return undefined;
  return KNOWN_SUBCLASS_CASTERS.find((known) => {
    if (known.className !== resolved.className) return false;
    return known.names.includes(subclass.name) || known.names.includes(subclass.shortName);
  });
}

export interface CastingResolution {
  progression: CastingProgression | null;
  source: 'class' | 'subclass' | 'override' | 'none';
  castingAbility?: AbilityKey;
  warnings: string[];
}

export function resolveCasting(resolved: ResolvedClassRow): CastingResolution {
  const warnings: string[] = [];
  const override = resolved.row.overrides?.spellcasting;
  const classProgression = normalizeProgression(resolved.classDef?.casterProgression);
  if (resolved.classDef?.casterProgression && !classProgression) {
    warnings.push(
      `Unsupported casterProgression ${String(resolved.classDef.casterProgression)} on ${resolved.className}; treating it as a noncaster.`,
    );
  }

  const known = knownSubclassCaster(resolved);
  const inheritedAbility = firstValidAbilityKey(
    resolved.subclass?.spellcastingAbility,
    resolved.classDef?.spellcastingAbility,
    known?.castingAbility,
  );

  if (override) {
    const progression = normalizeProgression(override.casterProgression);
    if (!progression) {
      warnings.push(`Manual casting progression is invalid for ${resolved.className}.`);
    }
    return {
      progression,
      source: progression ? 'override' : 'none',
      castingAbility: firstValidAbilityKey(override.castingAbility, inheritedAbility),
      warnings,
    };
  }

  if (classProgression) {
    return {
      progression: classProgression,
      source: 'class',
      castingAbility: inheritedAbility,
      warnings,
    };
  }

  if (known) {
    return {
      progression: known.progression,
      source: 'subclass',
      castingAbility: inheritedAbility,
      warnings,
    };
  }

  if (resolved.subclass && isAbilityKey(resolved.subclass.spellcastingAbility)) {
    warnings.push(
      `${resolved.className} subclass ${resolved.subclass.name} has spellcasting metadata but no supported casting progression; supply a per-class override.`,
    );
  }
  return {
    progression: null,
    source: 'none',
    castingAbility: inheritedAbility,
    warnings,
  };
}


export function castingUnlockLevel(
  resolved: ResolvedClassRow,
  resolution: CastingResolution,
): number {
  if (resolution.progression === null) return 0;
  if (resolved.row.overrides?.spellcasting) return 1;
  if (resolution.source === 'subclass' && resolution.progression === '1/3') return 3;
  if (resolution.progression === '1/2') return 2;
  return 1;
}
