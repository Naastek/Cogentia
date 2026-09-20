import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('Nx TOML parser rejects an unterminated comment without hanging (GHSA-7w5x-hrqm-74c2)', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const nxRequire = createRequire(require.resolve('nx/package.json'));
    const { parse } = nxRequire('smol-toml');
    assert.deepEqual(parse('answer = 42'), { answer: 42 });
    for (const input of ['a=[1 #', 'a={b=1 #']) {
      assert.throws(() => parse(input));
    }
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.error, undefined, `Parser subprocess failed: ${result.error}`);
  assert.equal(result.status, 0, result.stderr);
});
