/**
 * Metadata-only CLI for the frozen public benchmark.
 *
 * `plan` is the default and never looks up a key. `pilot` and `run` require
 * `--confirm` and both a matching parent review approval and a valid key file.
 * `score` is read-only (aside from writing the private audit score file) and
 * never dispatches. Only identifiers, digests, counts and costs reach stdout.
 */

import { readFileSync } from 'node:fs';
import { BenchmarkDatasetError, loadBenchmarkDataset, type BenchmarkDataset } from './schema';
import {
  BenchmarkStateError,
} from './store';
import {
  buildPlan,
  runPilot,
  runRemaining,
  scoreBenchmark,
  type BenchmarkRunDeps,
  type BenchmarkRunReport,
} from './runner';

export interface BenchmarkCliDeps extends BenchmarkRunDeps {
  casesPath: string;
  sourcesPath: string;
  writeLine: (line: string) => void;
}

const USAGE = 'usage: benchmark [plan] | pilot --confirm | run --confirm | score';

export function loadCliDataset(deps: BenchmarkCliDeps): BenchmarkDataset {
  const casesText = readFileSync(deps.casesPath, 'utf8');
  const sourcesText = readFileSync(deps.sourcesPath, 'utf8');
  return loadBenchmarkDataset(casesText, sourcesText);
}

function emit(deps: BenchmarkCliDeps, value: unknown): void {
  deps.writeLine(JSON.stringify(value));
}

function failure(deps: BenchmarkCliDeps, command: string, code: string, message: string): number {
  emit(deps, { command, status: 'refused', code, message });
  return 1;
}

export async function runBenchmarkCli(argv: readonly string[], deps: BenchmarkCliDeps): Promise<number> {
  const [command = 'plan', ...rest] = argv;
  const confirm = rest.includes('--confirm');
  if (rest.some((argument) => argument !== '--confirm')) {
    return failure(deps, command, 'benchmark_usage', USAGE);
  }

  try {
    if (command === '--help' || command === 'help') {
      emit(deps, { command: 'help', usage: USAGE, paidCalls: 'none' });
      return 0;
    }
    if (!['plan', 'pilot', 'run', 'score'].includes(command)) {
      return failure(deps, command, 'benchmark_usage', USAGE);
    }

    const dataset = loadCliDataset(deps);

    switch (command) {
      case 'plan': {
        emit(deps, buildPlan(deps, dataset));
        return 0;
      }
      case 'pilot': {
        const report = await runPilot(deps, dataset, confirm);
        emit(deps, report);
        return report.status === 'halted' ? 1 : 0;
      }
      case 'run': {
        const report: BenchmarkRunReport = await runRemaining(deps, dataset, confirm);
        emit(deps, report);
        return report.status === 'halted' ? 1 : 0;
      }
      case 'score': {
        emit(deps, scoreBenchmark(deps, dataset, true));
        return 0;
      }
      default:
        return failure(deps, command, 'benchmark_usage', USAGE);
    }
  } catch (error) {
    if (error instanceof BenchmarkDatasetError) {
      return failure(deps, command, error.code, error.message);
    }
    if (error instanceof BenchmarkStateError) {
      return failure(deps, command, error.code, error.message);
    }
    return failure(deps, command, 'benchmark_failed', 'Benchmark command stopped before completing');
  }
}
