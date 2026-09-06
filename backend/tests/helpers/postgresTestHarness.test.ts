import { describe, expect, it, vi } from 'vitest';
import { createPostgresTestHarness } from './postgresTestHarness.js';

function fakeDocker() {
  const containers = new Map<string, string>();
  const volumes = new Map<string, string>();
  let failCreate = false;
  let failAfterCreate = false;
  let ready = true;
  let volumeInUse = false;
  let volumeReadsFail = false;
  let failAfterVolumeCreate = false;
  let port = '127.0.0.1:54321';
  const docker = vi.fn((args: string[]) => {
    const [kind, command] = args;
    const resources = kind === 'container' ? containers : volumes;
    if (command === 'ls') {
      if (kind === 'volume' && volumeReadsFail) throw new Error('Volume listing unavailable.');
      return [...resources.keys()].join('\n');
    }
    if (command === 'inspect') return resources.get(args.at(-1)!) ?? '';
    if (command === 'create') {
      if (kind === 'container' && failCreate) throw new Error('Container creation failed.');
      const label = args.find(value => value.startsWith('com.cogentia.test-owner='))!;
      const name = kind === 'container' ? args[args.indexOf('--name') + 1] : args.at(-1)!;
      resources.set(name, label.slice(label.indexOf('=') + 1));
      if (kind === 'volume' && failAfterVolumeCreate) {
        volumeReadsFail = true;
        throw new Error('Volume creation response lost.');
      }
      if (kind === 'container' && failAfterCreate) throw new Error('Response lost after creation.');
      return name;
    }
    if (command === 'rm') {
      if (kind === 'volume' && volumeInUse) throw new Error('Volume is still referenced.');
      resources.delete(args.at(-1)!);
      return '';
    }
    if (kind === 'exec' && !ready) throw new Error('PostgreSQL not ready.');
    if (kind === 'port') return port;
    return '';
  });
  const harness = createPostgresTestHarness({ docker, wait: vi.fn() });
  return {
    harness, docker, containers, volumes,
    failCreate: () => { failCreate = true; },
    failAfterCreate: () => { failAfterCreate = true; },
    neverReady: () => { ready = false; },
    changePort: (value: string) => { port = value; },
    failVolumeReads: () => { volumeReadsFail = true; },
    failAfterVolumeCreate: () => { failAfterVolumeCreate = true; },
    setVolumeInUse: (value: boolean) => { volumeInUse = value; }
  };
}

describe('disposable PostgreSQL test resources', () => {
  it('uses daemon-managed storage and removes only the owned container and volume', () => {
    const fixture = fakeDocker();
    fixture.containers.set('another-task', 'another-owner');
    fixture.volumes.set('business-data', 'another-owner');
    expect(fixture.harness.start()).toMatch(/^postgresql:\/\/postgres:vitest-\w+@127\.0\.0\.1:54321\/postgres$/);
    const creation = fixture.docker.mock.calls.find(([args]) => args[0] === 'container' && args[1] === 'create')![0];
    expect(creation[creation.indexOf('--mount') + 1]).toMatch(/^type=volume,source=cogentia-vitest-postgres-\w+-data,target=\/var\/lib\/postgresql\/data$/);
    expect(creation).toContain('max-size=10m');
    expect(creation).toContain('max-file=2');
    fixture.harness.cleanup();
    expect([...fixture.containers.keys()]).toEqual(['another-task']);
    expect([...fixture.volumes.keys()]).toEqual(['business-data']);
    const removed = fixture.docker.mock.calls.filter(([args]) => args[1] === 'rm').map(([args]) => args[0]);
    expect(removed).toEqual(['container', 'volume']);
    const calls = fixture.docker.mock.calls.length;
    fixture.harness.cleanup();
    expect(fixture.docker).toHaveBeenCalledTimes(calls);
  });

  it.each(['before', 'after'] as const)('cleans partial resources when container creation fails %s the response', (timing) => {
    const fixture = fakeDocker();
    if (timing === 'before') fixture.failCreate(); else fixture.failAfterCreate();
    expect(() => fixture.harness.start()).toThrow();
    expect(fixture.containers.size).toBe(0);
    expect(fixture.volumes.size).toBe(0);
  });

  it('cleans both resources when readiness times out', () => {
    const fixture = fakeDocker();
    fixture.neverReady();
    expect(() => fixture.harness.start()).toThrow('did not become ready');
    expect(fixture.containers.size).toBe(0);
    expect(fixture.volumes.size).toBe(0);
  });

  it.each(['0.0.0.0:54321', '127.0.0.1:0', '127.0.0.1:70000', '127.0.0.1:54321\n[::]:54321'])('rejects an invalid published address and cleans up: %s', address => {
    const fixture = fakeDocker();
    fixture.changePort(address);
    expect(() => fixture.harness.start()).toThrow('loopback port');
    expect(fixture.containers.size).toBe(0);
    expect(fixture.volumes.size).toBe(0);
  });

  it.each(['container', 'volume'] as const)('preserves a %s whose ownership no longer matches', kind => {
    const fixture = fakeDocker();
    fixture.harness.start();
    const resources = kind === 'container' ? fixture.containers : fixture.volumes;
    const name = [...resources.keys()][0];
    resources.set(name, 'another-owner');
    expect(() => fixture.harness.cleanup()).toThrow('different owner');
    expect(resources.get(name)).toBe('another-owner');
    if (kind === 'container') expect(fixture.volumes.size).toBe(1);
  });

  it('reports a volume retained by another container and permits a later cleanup retry', () => {
    const fixture = fakeDocker();
    fixture.harness.start();
    fixture.setVolumeInUse(true);
    expect(() => fixture.harness.cleanup()).toThrow('still referenced');
    expect(() => fixture.harness.cleanup()).toThrow(`remaining resources: ${[...fixture.volumes.keys()][0]}`);
    expect(fixture.containers.size).toBe(0);
    expect(fixture.volumes.size).toBe(1);
    expect(fixture.docker.mock.calls.filter(([args]) => args[0] === 'volume' && args[1] === 'rm').every(([args]) => !args.includes('--force'))).toBe(true);
    fixture.setVolumeInUse(false);
    fixture.harness.cleanup();
    expect(fixture.volumes.size).toBe(0);
  });

  it('treats an already removed container as absent while still cleaning its owned volume', () => {
    const fixture = fakeDocker();
    fixture.harness.start();
    fixture.containers.clear();
    fixture.harness.cleanup();
    expect(fixture.volumes.size).toBe(0);
  });

  it('reports only the unknown volume when container removal has already been verified', () => {
    const fixture = fakeDocker();
    fixture.harness.start();
    fixture.failVolumeReads();
    expect(() => fixture.harness.cleanup()).toThrow(`resources requiring verification: ${[...fixture.volumes.keys()][0]}.`);
    expect(fixture.containers.size).toBe(0);
    expect(fixture.volumes.size).toBe(1);
  });

  it('does not report an unattempted container after a partial volume creation and failed readback', () => {
    const fixture = fakeDocker();
    fixture.failAfterVolumeCreate();
    let error: unknown;
    try { fixture.harness.start(); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as Error).message).toContain(`resources requiring verification: ${[...fixture.volumes.keys()][0]}.`);
    expect(fixture.containers.size).toBe(0);
    expect(fixture.docker.mock.calls.some(([args]) => args[0] === 'container' && args[1] === 'create')).toBe(false);
  });
});
