import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const script = join(dirname(fileURLToPath(import.meta.url)), 'npm-audit.mjs');

function runWithFakeNpm(body) {
  const dir = mkdtempSync(join(tmpdir(), 'cogentia-npm-audit-'));
  const fakeNpm = join(dir, process.platform === 'win32' ? 'npm.cmd' : 'npm');
  const countFile = join(dir, 'count');
  try {
    writeFileSync(fakeNpm, body);
    chmodSync(fakeNpm, 0o755);
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ''}`,
        COGENTIA_NPM_AUDIT_ATTEMPTS: '3',
        COGENTIA_NPM_AUDIT_TIMEOUT_MS: '30000',
        FAKE_NPM_COUNT_FILE: countFile
      }
    });
    const count = Number(readFileSync(countFile, 'utf8'));
    return { count, result };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('retries a transport failure and accepts only a valid zero-vulnerability report', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
if [ "$count" -eq 1 ]; then echo 'npm error code ECONNRESET' >&2; exit 1; fi
printf '%s\n' '{"auditReportVersion":2,"metadata":{"vulnerabilities":{"total":0}}}'
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(count, 2);
  assert.match(result.stderr, /retrying within the bounded gate/);
  assert.match(result.stdout, /found 0 vulnerabilities/);
});

test('retries an explicit network timeout failure and accepts a valid zero-vulnerability report', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
if [ "$count" -eq 1 ]; then echo 'npm warn audit network timeout at: https://registry.npmjs.org/-/npm/v1/security/advisories/bulk' >&2; exit 1; fi
printf '%s\n' '{"auditReportVersion":2,"metadata":{"vulnerabilities":{"total":0}}}'
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(count, 2);
  assert.match(result.stderr, /retrying within the bounded gate/);
  assert.match(result.stdout, /found 0 vulnerabilities/);
});

test('fails immediately when npm returns a valid vulnerability report', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
printf '%s\n' '{"auditReportVersion":2,"metadata":{"vulnerabilities":{"total":1}}}'
exit 1
`);
  assert.equal(result.status, 1);
  assert.equal(count, 1);
  assert.match(result.stdout, /"total":1/);
});

test('fails immediately when an invalid audit response has no explicitly retryable transport error', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
echo 'registry unavailable' >&2
exit 1
`);
  assert.equal(result.status, 1);
  assert.equal(count, 1);
  assert.match(result.stderr, /without a valid report or an explicitly retryable transport error/);
});

test('does not mistake a configuration value containing 503 for a retryable registry response', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
echo 'npm error configuration value 503 is invalid for this project' >&2
exit 1
`);
  assert.equal(result.status, 1);
  assert.equal(count, 1);
  assert.match(result.stderr, /without a valid report or an explicitly retryable transport error/);
});

test('retries an explicitly retryable registry response and fails closed when the budget is exhausted', () => {
  const { count, result } = runWithFakeNpm(`#!/usr/bin/env bash
set -euo pipefail
count=0
if [ -f "$FAKE_NPM_COUNT_FILE" ]; then count="$(cat "$FAKE_NPM_COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$FAKE_NPM_COUNT_FILE"
echo 'npm error 503 Service Unavailable - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick' >&2
exit 1
`);
  assert.equal(result.status, 1);
  assert.equal(count, 3);
  assert.match(result.stderr, /retryable registry status 503/);
  assert.match(result.stderr, /exhausted 3 attempts/);
});
