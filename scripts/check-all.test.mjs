import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const invoke = args => spawnSync(process.execPath, ['scripts/check-all.mjs', ...args], { encoding: 'utf8' });
test('显式受影响检查不附加其他端、审计或浏览器检查', () => {
  const result = invoke(['--check', 'frontend:typecheck', '--plan']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '计划：frontend:typecheck');
});
test('旧签名和收据参数不再提供发布资格，未知检查明确失败', () => {
  for (const args of [['--emit-attestation', '/tmp/proof'], ['--verify-sha', 'a'.repeat(40)], ['--check', 'unknown']]) {
    assert.notEqual(invoke(args).status, 0);
  }
});
