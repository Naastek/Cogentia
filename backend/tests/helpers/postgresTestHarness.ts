import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const ownerLabel = 'com.cogentia.test-owner';
const purposeLabel = 'com.cogentia.test-purpose=vitest-postgres';
type DockerRunner = (args: string[]) => string;

function runDocker(args: string[]) {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      timeout: args[0] === 'container' && args[1] === 'create' ? 180_000 : 30_000
    }).trim();
  } catch {
    // Docker errors can include the full command, including the test password.
    throw new Error(`Test PostgreSQL Docker command failed: ${args[0]} ${args[1] ?? ''}`);
  }
}

export function createPostgresTestHarness(options: {
  docker?: DockerRunner;
  wait?: () => void;
} = {}) {
  const docker = options.docker ?? runDocker;
  const wait = options.wait ?? (() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250));
  const owner = randomUUID();
  const suffix = owner.replaceAll('-', '');
  const containerName = `cogentia-vitest-postgres-${suffix}`;
  const volumeName = `${containerName}-data`;
  const password = `vitest-${suffix}`;
  let volumeAttempted = false;
  let containerAttempted = false;
  let cleaned = false;

  function exists(kind: 'container' | 'volume', name: string) {
    const args = kind === 'container'
      ? ['container', 'ls', '-a', '--format', '{{.Names}}']
      : ['volume', 'ls', '--format', '{{.Name}}'];
    return docker(args).split(/\r?\n/).includes(name);
  }

  function requireOwner(kind: 'container' | 'volume', name: string) {
    const labels = kind === 'container' ? '.Config.Labels' : '.Labels';
    if (docker([kind, 'inspect', '--format', `{{index ${labels} "${ownerLabel}"}}`, name]) !== owner) {
      throw new Error(`Refusing to remove test resource with a different owner: ${name}`);
    }
  }

  function cleanup() {
    if (cleaned) return;
    try {
      if (containerAttempted && exists('container', containerName)) {
        requireOwner('container', containerName);
        docker(['container', 'rm', '--force', containerName]);
      }
      if (volumeAttempted && exists('volume', volumeName)) {
        requireOwner('volume', volumeName);
        // No force: Docker must refuse if another container references this volume.
        docker(['volume', 'rm', volumeName]);
      }
      if ((containerAttempted && exists('container', containerName)) || (volumeAttempted && exists('volume', volumeName))) {
        throw new Error('Test resources remain after removal.');
      }
    } catch (error) {
      const remaining: string[] = [];
      const requiringVerification: string[] = [];
      const resources = [
        { kind: 'container' as const, name: containerName, attempted: containerAttempted },
        { kind: 'volume' as const, name: volumeName, attempted: volumeAttempted }
      ];
      for (const resource of resources) {
        if (!resource.attempted) continue;
        try {
          if (exists(resource.kind, resource.name)) remaining.push(resource.name);
        } catch {
          requiringVerification.push(resource.name);
        }
      }
      // A lost Docker response is harmless only after both absences are verified.
      if (requiringVerification.length > 0 || remaining.length > 0) {
        const details = [
          remaining.length > 0 ? `remaining resources: ${remaining.join(', ')}` : '',
          requiringVerification.length > 0 ? `resources requiring verification: ${requiringVerification.join(', ')}` : ''
        ].filter(Boolean).join('; ');
        throw new Error(`Test PostgreSQL cleanup incomplete; ${details}. ${error instanceof Error ? error.message : 'Cleanup command failed.'}`, { cause: error });
      }
    }
    cleaned = true;
  }

  function start() {
    if (cleaned || volumeAttempted || containerAttempted) throw new Error('Test PostgreSQL harness can only start once.');
    if (exists('container', containerName) || exists('volume', volumeName)) {
      throw new Error('Test PostgreSQL resource name collision; existing resources were preserved.');
    }
    try {
      volumeAttempted = true;
      docker(['volume', 'create', '--label', `${ownerLabel}=${owner}`, '--label', purposeLabel, volumeName]);
      requireOwner('volume', volumeName);
      containerAttempted = true;
      docker([
        'container', 'create', '--name', containerName,
        '--label', `${ownerLabel}=${owner}`, '--label', purposeLabel,
        '--shm-size', '256m',
        '--log-opt', 'max-size=10m', '--log-opt', 'max-file=2',
        '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_DB=postgres',
        '-p', '127.0.0.1::5432',
        '--mount', `type=volume,source=${volumeName},target=/var/lib/postgresql/data`,
        'postgres:17-alpine'
      ]);
      requireOwner('container', containerName);
      docker(['container', 'start', containerName]);
      let ready = false;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        try {
          // The image's bootstrap server accepts Unix sockets before restarting;
          // TCP readiness waits for the final server used by the tests.
          docker(['exec', containerName, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'postgres']);
          ready = true;
          break;
        } catch {
          wait();
        }
      }
      if (!ready) throw new Error('Test PostgreSQL container did not become ready.');
      const address = docker(['port', containerName, '5432/tcp']);
      const match = /^127\.0\.0\.1:(\d+)$/.exec(address);
      const port = Number(match?.[1]);
      if (!match || port < 1 || port > 65535) throw new Error('Test PostgreSQL did not expose one loopback port.');
      return `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
    } catch (error) {
      try {
        cleanup();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], cleanupError instanceof Error ? cleanupError.message : 'Test PostgreSQL cleanup incomplete.');
      }
      throw error;
    }
  }

  return { start, cleanup };
}
