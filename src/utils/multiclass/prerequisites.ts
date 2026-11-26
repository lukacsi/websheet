import type {
  AbilityKey,
  AbilityRequirementGroup,
  AbilityScores,
  CharacterClass,
  Class,
  Edition,
} from '@/types';
import type {
  AbilityRequirementNode,
  MulticlassCatalog,
  PrerequisiteAdvisory,
  RequirementParseResult,
} from './types';
import { resolveClassRows } from './catalog';
import { uniqueWarnings } from './validation';

const ABILITY_ORDER: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABILITY_SET = new Set<string>(ABILITY_ORDER);

function leaf(ability: AbilityKey, minimum: number): AbilityRequirementNode {
  return { kind: 'ability', ability, minimum };
}

function all(children: AbilityRequirementNode[]): AbilityRequirementNode {
  return { kind: 'all', children };
}

function any(children: AbilityRequirementNode[]): AbilityRequirementNode {
  return { kind: 'any', children };
}

function sortNodes(nodes: AbilityRequirementNode[]): AbilityRequirementNode[] {
  return [...nodes].sort((left, right) => {
    const leftKey = left.kind === 'ability' ? left.ability : 'zz';
    const rightKey = right.kind === 'ability' ? right.ability : 'zz';
    return ABILITY_ORDER.indexOf(leftKey as AbilityKey) - ABILITY_ORDER.indexOf(rightKey as AbilityKey);
  });
}

function parseGroup(raw: unknown, warnings: string[], label: string): AbilityRequirementNode[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    warnings.push(`Ignored malformed ${label} requirement group.`);
    return [];
  }
  const nodes: AbilityRequirementNode[] = [];
  for (const [key, value] of Object.entries(raw as AbilityRequirementGroup)) {
    if (!ABILITY_SET.has(key)) {
      warnings.push(`Ignored unknown prerequisite key "${key}".`);
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      warnings.push(`Ignored non-numeric prerequisite for ${key}.`);
      continue;
    }
    nodes.push(leaf(key as AbilityKey, value));
  }
  return sortNodes(nodes);
}

export function parseMulticlassRequirement(raw: unknown): RequirementParseResult {
  const warnings: string[] = [];
  if (raw === null || raw === undefined) return { requirement: null, warnings };

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    if (Array.isArray(record.or)) {
      const leaves = record.or.flatMap((group) => parseGroup(group, warnings, 'OR'));
      if (leaves.length === 0) return { requirement: null, warnings };
      return { requirement: any(leaves), warnings };
    }
    if (Array.isArray(record.and)) {
      const leaves = record.and.flatMap((group) => parseGroup(group, warnings, 'AND'));
      if (leaves.length === 0) return { requirement: null, warnings };
      return { requirement: all(leaves), warnings: uniqueWarnings(warnings) };
    }
    const leaves = parseGroup(raw, warnings, 'flat');
    return {
      requirement: leaves.length === 0 ? null : all(leaves),
      warnings: uniqueWarnings(warnings),
    };
  }

  warnings.push('Ignored unsupported prerequisite shape.');
  return { requirement: null, warnings };
}

function formatNode(node: AbilityRequirementNode): string {
  if (node.kind === 'ability') {
    return `${node.ability.toUpperCase()} ${node.minimum}`;
  }
  const separator = node.kind === 'all' ? ' and ' : ' or ';
  return node.children.map(formatNode).join(separator);
}

interface Evaluation {
  satisfied: boolean;
  missing: Set<AbilityKey>;
}

function evaluate(node: AbilityRequirementNode, abilities: AbilityScores): Evaluation {
  if (node.kind === 'ability') {
    const satisfied = abilities[node.ability] >= node.minimum;
    return { satisfied, missing: satisfied ? new Set() : new Set([node.ability]) };
  }
  const results = node.children.map((child) => evaluate(child, abilities));
  if (node.kind === 'all') {
    const missing = new Set<AbilityKey>();
    for (const result of results) result.missing.forEach((ability) => missing.add(ability));
    return { satisfied: results.every((result) => result.satisfied), missing };
  }
  if (results.some((result) => result.satisfied)) {
    return { satisfied: true, missing: new Set() };
  }
  const missing = new Set<AbilityKey>();
  for (const result of results) result.missing.forEach((ability) => missing.add(ability));
  return { satisfied: false, missing };
}

const CORE_2024_FALLBACKS: Record<string, AbilityRequirementNode> = {
  Barbarian: all([leaf('str', 13)]),
  Bard: all([leaf('cha', 13)]),
  Cleric: all([leaf('wis', 13)]),
  Druid: all([leaf('wis', 13)]),
  Fighter: any([leaf('str', 13), leaf('dex', 13)]),
  Monk: all([leaf('dex', 13), leaf('wis', 13)]),
  Paladin: all([leaf('str', 13), leaf('cha', 13)]),
  Ranger: all([leaf('dex', 13), leaf('wis', 13)]),
  Rogue: all([leaf('dex', 13)]),
  Sorcerer: all([leaf('cha', 13)]),
  Warlock: all([leaf('cha', 13)]),
  Wizard: all([leaf('int', 13)]),
  Artificer: all([leaf('int', 13)]),
};

function toCatalog(catalog: MulticlassCatalog | Class[]): MulticlassCatalog {
  return Array.isArray(catalog) ? { classes: catalog } : catalog;
}

function firstEdition(rows: CharacterClass[], catalog: MulticlassCatalog): Edition {
  const row = rows[0];
  if (row?.overrides?.edition ?? row?.edition) return (row.overrides?.edition ?? row.edition)!;
  const byId = row ? catalog.classes.find((candidate) => candidate.id === row.classId) : undefined;
  return byId?.edition ?? 'one';
}

export function advisoryPrerequisites(
  rows: CharacterClass[],
  catalogInput: MulticlassCatalog | Class[],
  abilities?: AbilityScores,
  defaultEdition?: Edition,
): PrerequisiteAdvisory[] {
  const catalog = toCatalog(catalogInput);
  const edition = defaultEdition ?? firstEdition(rows, catalog);
  return resolveClassRows(rows, catalog, edition).map((resolved) => {
    const warnings = [...resolved.warnings];
    let requirements: AbilityRequirementNode | null = null;
    let source: PrerequisiteAdvisory['source'] = 'unknown';

    const overrideRaw = resolved.row.overrides?.requirements;
    if (overrideRaw !== undefined) {
      const parsed = parseMulticlassRequirement(overrideRaw);
      requirements = parsed.requirement;
      warnings.push(...parsed.warnings);
      source = 'manual';
    } else if (resolved.classDef?.multiclassing?.requirements !== undefined) {
      const parsed = parseMulticlassRequirement(resolved.classDef.multiclassing.requirements);
      if (parsed.requirement) {
        requirements = parsed.requirement;
        source = 'catalog';
      }
      warnings.push(...parsed.warnings);
    }

    if (!requirements) {
      const fallback = CORE_2024_FALLBACKS[resolved.className];
      if (fallback) {
        requirements = fallback;
        source = 'advisory-fallback';
      } else {
        warnings.push(`No prerequisite metadata or advisory fallback for ${resolved.className}.`);
      }
    }

    const evaluation = requirements && abilities ? evaluate(requirements, abilities) : null;
    if (requirements && !abilities) {
      warnings.push('Ability scores were not supplied; prerequisite satisfaction is unknown.');
    }
    const missing = evaluation
      ? ABILITY_ORDER.filter((ability) => evaluation.missing.has(ability))
      : [];

    return {
      rowId: resolved.rowId,
      className: resolved.className,
      edition: resolved.edition,
      requirements,
      source,
      satisfied: evaluation?.satisfied ?? null,
      summary: requirements ? formatNode(requirements) : '',
      missing,
      warnings: uniqueWarnings(warnings),
    };
  });
}
