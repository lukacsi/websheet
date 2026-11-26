/**
 * Isolated preview runtime configuration.
 *
 * Every value here is loopback-only and deliberately fail-closed: a preview
 * process must not be able to point at a non-loopback backend or another web
 * origin. This is a test harness boundary, not production authorization.
 */

export const PREVIEW_PORTS = {
  web: 4178,
  bff: 4179,
  pb: 8098,
} as const;

export const PREVIEW_WEB_ORIGIN = `http://127.0.0.1:${PREVIEW_PORTS.web}`;
export const PREVIEW_BFF_ORIGIN = `http://127.0.0.1:${PREVIEW_PORTS.bff}`;
export const PREVIEW_PB_ORIGIN = `http://127.0.0.1:${PREVIEW_PORTS.pb}`;

/** Collections the frontend may read. Characters have their own CRUD path. */
export const PREVIEW_CATALOG_COLLECTIONS = [
  'spells',
  'items',
  'classes',
  'subclasses',
  'class_features',
  'races',
  'backgrounds',
  'feats',
  'conditions',
  'skills',
  'variantrules',
  'actions',
  'creatures',
  'optionalfeatures',
  'deities',
  'languages',
  'senses',
  'rewards',
  'tables_data',
  'cards',
  'decks',
  'vehicles',
  'vehicle_upgrades',
  'trapshazards',
  'objects',
  'bastions',
  'charcreationoptions',
  'cultsboons',
  'psionics',
  'recipes',
  'item_properties',
  'item_masteries',
  'item_groups',
] as const;

export type PreviewCatalogCollection = (typeof PREVIEW_CATALOG_COLLECTIONS)[number];

export interface PreviewBffConfig {
  host: '127.0.0.1';
  port: number;
  webOrigin: string;
  pbBaseUrl: string;
  cap: string;
  fixtureCharacterIds: string[];
  sessionTtlSeconds: number;
}

const CAP_RE = /^[A-Za-z0-9_-]{16,128}$/;
const PB_ID_RE = /^[A-Za-z0-9]{15}$/;

function parseInteger(name: string, raw: string | undefined, min: number, max: number): number {
  const value = Number(raw ?? '');
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function assertLoopbackHttpUrl(label: string, raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid URL`);
  }
  if (parsed.protocol !== 'http:') throw new Error(`${label} must use http:`);
  if (parsed.hostname !== '127.0.0.1') throw new Error(`${label} must target 127.0.0.1`);
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${label} must be an origin without a path, query, or fragment`);
  }
  if (!parsed.port) throw new Error(`${label} must include an explicit port`);
  return parsed.origin;
}

export function parsePreviewBffConfig(env: NodeJS.ProcessEnv): PreviewBffConfig {
  const host = env.PREVIEW_BFF_HOST ?? '127.0.0.1';
  if (host !== '127.0.0.1') throw new Error('PREVIEW_BFF_HOST must be 127.0.0.1');

  // Normal runtime environment parsing is deliberately narrower than the
  // programmatic test factory: it may only select the exact documented preview
  // ports. It must never point at an original PocketBase or a production
  // port-forward that happens to be loopback.
  const port = parseInteger(
    'PREVIEW_BFF_PORT',
    env.PREVIEW_BFF_PORT ?? String(PREVIEW_PORTS.bff),
    PREVIEW_PORTS.bff,
    PREVIEW_PORTS.bff,
  );
  const rawWebOrigin = env.PREVIEW_WEB_ORIGIN ?? PREVIEW_WEB_ORIGIN;
  const webOrigin = assertLoopbackHttpUrl('PREVIEW_WEB_ORIGIN', rawWebOrigin);
  if (webOrigin !== PREVIEW_WEB_ORIGIN) {
    throw new Error(`PREVIEW_WEB_ORIGIN must be exactly ${PREVIEW_WEB_ORIGIN}`);
  }
  const rawPbBaseUrl = env.PREVIEW_PB_URL ?? PREVIEW_PB_ORIGIN;
  const pbBaseUrl = assertLoopbackHttpUrl('PREVIEW_PB_URL', rawPbBaseUrl);
  if (pbBaseUrl !== PREVIEW_PB_ORIGIN) {
    throw new Error(`PREVIEW_PB_URL must be exactly ${PREVIEW_PB_ORIGIN}`);
  }

  const cap = env.PREVIEW_CAP ?? '';
  if (!CAP_RE.test(cap)) {
    throw new Error('PREVIEW_CAP must be 16-128 characters of [A-Za-z0-9_-]');
  }

  const rawIds = (env.PREVIEW_FIXTURE_IDS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  for (const id of rawIds) {
    if (!PB_ID_RE.test(id)) throw new Error('PREVIEW_FIXTURE_IDS contains an invalid PocketBase id');
  }
  const fixtureCharacterIds = [...new Set(rawIds)];

  const sessionTtlSeconds = parseInteger(
    'PREVIEW_SESSION_TTL_SECONDS',
    env.PREVIEW_SESSION_TTL_SECONDS ?? '43200',
    60,
    86400,
  );

  return {
    host,
    port,
    webOrigin,
    pbBaseUrl,
    cap,
    fixtureCharacterIds,
    sessionTtlSeconds,
  };
}

export function isCatalogCollection(value: string): value is PreviewCatalogCollection {
  return (PREVIEW_CATALOG_COLLECTIONS as readonly string[]).includes(value);
}

export function isPbId(value: string): boolean {
  return PB_ID_RE.test(value);
}


/** Provider credentials never enter a child process environment (especially Vite). */
export const PROVIDER_ENV_KEYS = [
  'WEBSHEET_DEEPINFRA_API_KEY',
  'DEEPINFRA_API_KEY',
] as const;

export function stripProviderEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const key of PROVIDER_ENV_KEYS) delete copy[key];
  return copy;
}
