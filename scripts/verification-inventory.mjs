import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';

export { filesUnder, testInventory } from './verification-files.mjs';
export { TASK_DEFINITION_VERSION, INPUT_GROUPS, IMPLICIT_CONTRACTS, classifyInputPath, taskDefinitions } from './verification-tasks.mjs';

// Compatibility seam for callers that still use the former inventory module.
// Task definitions are now canonical in verification-tasks.mjs.
export { taskDefinitions as taskInventory } from './verification-tasks.mjs';

export function machineProfile(runtime) {
  const processors = cpus();
  return {
    cpuModel: processors[0]?.model ?? 'unknown', logicalCpus: processors.length,
    totalMemoryBytes: totalmem(), node: runtime.node, npm: runtime.npm,
    platform: runtime.platform, architecture: runtime.arch
  };
}

export function dockerProfile() {
  try {
    const query = (args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const [serverVersion, architecture] = query(['info', '--format', '{{.ServerVersion}}|{{.Architecture}}']).split('|');
    return { serverVersion, architecture, postgresImage: 'postgres:17-alpine',
      postgresImageId: query(['image', 'inspect', 'postgres:17-alpine', '--format', '{{.Id}}']) };
  } catch { return { unavailable: true }; }
}

export function readTestPhases(directory) {
  // Diagnostic output must never change a gate's result or prevent teardown.
  try {
    if (!existsSync(directory)) return [];
    return readdirSync(directory).filter(name => name.endsWith('.jsonl')).sort().flatMap(name => {
      try {
        return readFileSync(join(directory, name), 'utf8').split('\n').filter(Boolean).flatMap(line => {
          try {
            const value = JSON.parse(line);
            if (!/^[a-z][a-z0-9._-]{0,79}$/.test(value.phase)
              || !Number.isFinite(value.durationMs) || value.durationMs < 0
              || !['passed', 'failed', 'success', 'failure'].includes(value.status)) return [];
            return [{ phase: value.phase, durationMs: value.durationMs, status: value.status }];
          } catch { return []; }
        });
      } catch { return []; }
    });
  } catch { return []; }
}

/** Overlapping task times are work, not elapsed release time; Nx parent time is not counted twice. */
export function summarizeStageTimings(stages) {
  const groups = {};
  for (const stage of stages) {
    if (stage.name === 'nx-execution' || !Number.isFinite(stage.durationMs) || stage.durationMs < 0) continue;
    const category = stage.name.endsWith('-install') ? 'install'
      : stage.name.endsWith('-audit') ? 'security'
        : stage.name.endsWith('-e2e') ? 'browser'
          : ['typecheck', 'build', 'lint'].find(kind => stage.name.endsWith(`-${kind}`))
            ?? (/-tests?$/.test(stage.name) ? 'test' : 'contracts');
    const group = groups[category] ??= { executed: 0, failed: 0, reused: 0, workMs: 0, activeWindowMs: 0, reusedHistoricalMs: 0, intervals: [] };
    if (stage.reused) {
      group.reused++;
      if (Number.isFinite(stage.actualDurationMs) && stage.actualDurationMs >= 0) group.reusedHistoricalMs += stage.actualDurationMs;
    } else {
      group.executed++;
      if (stage.status !== 'passed') group.failed++;
      group.workMs += stage.durationMs;
      if (Number.isFinite(stage.startedAt) && Number.isFinite(stage.finishedAt) && stage.finishedAt >= stage.startedAt) {
        group.intervals.push([stage.startedAt, stage.finishedAt]);
      }
    }
  }
  for (const group of Object.values(groups)) {
    let end = -Infinity;
    for (const [start, finish] of group.intervals.sort(([a], [b]) => a - b)) {
      group.activeWindowMs += Math.max(0, finish - Math.max(start, end));
      end = Math.max(end, finish);
    }
    delete group.intervals;
  }
  return { version: 1, note: 'Group work and active windows can overlap; do not sum them as wall-clock duration.', groups };
}
