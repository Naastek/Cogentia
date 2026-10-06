import { appendFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';

/**
 * Opt-in, process-isolated timing for test infrastructure phases.
 *
 * The output directory is intentionally supplied by the caller's environment:
 * it is not inferred from a database URL, test path, or other potentially
 * sensitive input. Each record contains only the phase, elapsed milliseconds,
 * and result status.
 */
export const testTimingOutputDirectoryEnvironmentVariable = 'COGENTIA_TEST_TIMINGS_DIRECTORY';

type TestTimingStatus = 'success' | 'failure';

type TestTimingRecord = {
  phase: string;
  durationMs: number;
  status: TestTimingStatus;
};

// Evaluated independently in each worker/module instance, including workers sharing a PID.
const outputFilename = `test-timing-${process.pid}-${randomUUID()}.jsonl`;

const phasePattern = /^[a-z][a-z0-9._-]{0,79}$/;

function outputDirectory() {
  if (process.env.NODE_ENV !== 'test') return undefined;
  const directory = process.env[testTimingOutputDirectoryEnvironmentVariable];
  return directory && isAbsolute(directory) ? directory : undefined;
}

function writeRecord(record: TestTimingRecord) {
  const directory = outputDirectory();
  if (!directory || !phasePattern.test(record.phase)) return;

  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    appendFileSync(join(directory, outputFilename), `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      flag: 'a',
      mode: 0o600
    });
  } catch {
    // Instrumentation must never change a test result or reveal an environment path.
  }
}

function finish(phase: string, startedAt: number, status: TestTimingStatus) {
  writeRecord({
    phase,
    durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    status
  });
}

/** Records a synchronous infrastructure phase when timing output is explicitly enabled. */
export function measureTestPhaseSync<T>(phase: string, action: () => T): T {
  const startedAt = performance.now();
  try {
    const result = action();
    finish(phase, startedAt, 'success');
    return result;
  } catch (error) {
    finish(phase, startedAt, 'failure');
    throw error;
  }
}

/** Records an asynchronous infrastructure phase when timing output is explicitly enabled. */
export async function measureTestPhase<T>(phase: string, action: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    const result = await action();
    finish(phase, startedAt, 'success');
    return result;
  } catch (error) {
    finish(phase, startedAt, 'failure');
    throw error;
  }
}
