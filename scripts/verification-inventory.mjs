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
