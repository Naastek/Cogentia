import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('Nx TOML parser rejects an unterminated comment without hanging (GHSA-7w5x-hrqm-74c2)', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const nxRequire = createRequire(require.resolve('nx/package.json'));
    const { parse } = nxRequire('smol-toml');
    assert.deepEqual({ ...parse('answer = 42') }, { answer: 42 });
    for (const input of ['a=[1 #', 'a={b=1 #']) {
      assert.throws(() => parse(input));
    }
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.error, undefined, `Parser subprocess failed: ${result.error}`);
  assert.equal(result.status, 0, result.stderr);
});

test('Nx rejects escaping migration paths before extraction (GHSA-hrvq-x7jp-36xv)', () => {
  const { readNxMigrateConfig } = require('nx/src/utils/package-json.js');
  const manifest = { name: 'local-security-fixture', version: '1.0.0' };
  const escaping = ['../escape.json', 'nested/../../escape.json', '/escape.json'];
  // Backslashes and drive prefixes are path syntax only on Windows; on POSIX
  // they are literal filename characters and cannot escape the extraction root.
  if (process.platform === 'win32') escaping.push('..\\escape.json', 'C:\\escape.json');
  for (const migrations of escaping) {
    for (const config of [
      { 'nx-migrations': migrations }, { 'nx-migrations': { migrations } },
      { 'ng-update': migrations }, { 'ng-update': { migrations } }, { migrations }
    ]) assert.throws(() => readNxMigrateConfig({ ...manifest, ...config }), /Invalid migrations path/);
  }
  for (const migrations of ['./migrations.json', 'nested/../migrations.json']) {
    assert.equal(readNxMigrateConfig({ ...manifest, 'nx-migrations': migrations }).migrations, migrations);
    assert.deepEqual(readNxMigrateConfig({ ...manifest, 'nx-migrations': {
      migrations, packageGroup: ['local-peer'], supportsOptionalMigrations: true
    } }), { migrations, packageGroup: [{ package: 'local-peer', version: '*' }], supportsOptionalMigrations: true });
  }
});

test('Nx parses a large flat TOML document within a bounded subprocess (GHSA-r4xh-jqrq-34v2)', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const { parse } = createRequire(require.resolve('nx/package.json'))('smol-toml');
    const count = 512000;
    const parsed = parse(Array.from({ length: count }, (_, i) => 'key' + i + ' = 1').join('\\n'));
    assert.equal(Object.keys(parsed).length, count);
    assert.equal(parsed.key511999, 1);
    assert.deepEqual({ ...parse('[settings]\\nname = "local"\\nvalues = [1, 2]').settings },
      { name: 'local', values: [1, 2] });
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10000 });
  assert.equal(result.error, undefined, `Parser subprocess failed: ${result.error}`);
  assert.equal(result.status, 0, result.stderr);
});

for (const side of ['frontend', 'backend']) {
  test(`${side} rejects excessive indexed source-map offsets (GHSA-68fv-2mgg-jv7q)`, () => {
    const sideRequire = createRequire(new URL(`../${side}/package.json`, import.meta.url));
    const { SourceMapConsumer, SourceNode } = sideRequire('source-map-js');
    const original = { version: 3, sources: ['local.ts'], sourcesContent: ['second'], names: [], mappings: 'AAAA' };
    const indexed = (map, line, column = 0) => ({ version: 3, sections: [{ offset: { line, column }, map }] });
    for (const line of [1e9, Infinity, 1.5, '1']) {
      assert.throws(() => new SourceMapConsumer(indexed(original, line)));
    }
    assert.throws(() => new SourceMapConsumer(indexed(indexed(original, 6e6), 6e6)));
    const consumer = new SourceMapConsumer(indexed(original, 1));
    assert.deepEqual(consumer.originalPositionFor({ line: 2, column: 1 }),
      { source: 'local.ts', line: 1, column: 0, name: null });
    assert.equal(SourceNode.fromStringWithSourceMap('first\\nsecond', consumer).toString(), 'first\\nsecond');
  });
}
