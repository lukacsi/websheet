import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePreviewBffConfig } from './config';
import { createPreviewBff } from './bff';
import { AI_LEDGER_DIR, PROVIDER_ENV_FILE, readWorktreeProviderKey } from './ai/config';
import { createPreviewAiService } from './ai/service';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const providerKey = readWorktreeProviderKey(ROOT);
if (providerKey.problem) {
  console.warn(
    `[preview-ai] ${PROVIDER_ENV_FILE} is ${providerKey.problem}; AI stays disabled (preview notes continue)`,
  );
}

const config = parsePreviewBffConfig(process.env);
const bff = createPreviewBff(config, {
  createAi: (deps) =>
    createPreviewAiService({
      key: providerKey.key,
      dataDir: path.join(ROOT, AI_LEDGER_DIR),
      loadCharacter: deps.loadCharacter,
    }),
});

await bff.start();
console.log(
  `[preview-bff] listening on ${bff.origin()} (isolated loopback; AI ${
    providerKey.key ? 'configured server-side' : 'not_configured'
  })`,
);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await bff.stop();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
