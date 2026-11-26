/**
 * Explicit entry point for the offline public benchmark. Defaults to a
 * read-only plan; pilot/run need `--confirm`, a review approval file and the
 * existing fixed key file. No endpoint/model/price selector exists here.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBenchmarkCli } from '../server/preview/ai/benchmark/cli';
import { readWorktreeProviderKey } from '../server/preview/ai/config';
import { fetchProviderTransport } from '../server/preview/ai/provider-transport';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BENCHMARK_DIR = path.join(ROOT, '.preview', 'ai-benchmark', 'web-v1');

process.exitCode = await runBenchmarkCli(process.argv.slice(2), {
  rootDir: ROOT,
  benchmarkDir: BENCHMARK_DIR,
  accountingDir: path.join(ROOT, '.preview-ai'),
  evidenceDir: path.join(BENCHMARK_DIR, 'evidence'),
  casesPath: path.join(ROOT, 'server', 'preview', 'ai', 'benchmark', 'cases.v1.json'),
  sourcesPath: path.join(ROOT, 'server', 'preview', 'ai', 'benchmark', 'sources.v1.json'),
  readKey: readWorktreeProviderKey,
  transport: fetchProviderTransport,
  writeLine: (line) => console.log(line),
});
