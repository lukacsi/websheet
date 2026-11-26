/**
 * Explicit entry point for the offline evaluation tooling. Defaults to a
 * read-only status dry run; migration and paid calls need their own flags.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWorktreeProviderKey } from '../server/preview/ai/config';
import { runEvalCli } from '../server/preview/ai/eval-cli';
import { fetchProviderTransport } from '../server/preview/ai/provider-transport';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

process.exitCode = await runEvalCli(process.argv.slice(2), {
  rootDir: ROOT,
  accountingDir: path.join(ROOT, '.preview-ai'),
  evidenceRoot: path.join(ROOT, '.preview', 'ai-eval'),
  readKey: readWorktreeProviderKey,
  transport: fetchProviderTransport,
  writeLine: (line) => console.log(line),
});
