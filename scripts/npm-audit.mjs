#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const totalTimeoutMs = Number(process.env.COGENTIA_NPM_AUDIT_TIMEOUT_MS ?? 120_000);
const attempts = Number(process.env.COGENTIA_NPM_AUDIT_ATTEMPTS ?? 3);
if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) {
  console.error('COGENTIA_NPM_AUDIT_ATTEMPTS must be an integer between 1 and 5.');
  process.exit(64);
}
if (!Number.isInteger(totalTimeoutMs) || totalTimeoutMs < attempts * 10_000 || totalTimeoutMs > 600_000) {
  console.error('COGENTIA_NPM_AUDIT_TIMEOUT_MS must be an integer that allows at least 10000ms per attempt and is at most 600000.');
  process.exit(64);
}

const attemptTimeoutMs = Math.floor(totalTimeoutMs / attempts);

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function parseAuditReport(value) {
  try {
    const report = JSON.parse(value);
    const total = report?.metadata?.vulnerabilities?.total;
    return Number.isInteger(total) && total >= 0 ? { report, total } : undefined;
  } catch {
    return undefined;
  }
}

const retryableNetworkCodes = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  'FETCH_ERROR',
  'ERR_SOCKET_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT'
]);

function retryableFailure(result) {
  if (result.error?.code === 'ETIMEDOUT') return 'timed out';

  const diagnostic = `${result.error?.code ?? ''}\n${result.stderr ?? ''}`.toUpperCase();
  const errorCode = diagnostic.match(/\b(?:EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETDOWN|ENETUNREACH|ENOTFOUND|EPIPE|ETIMEDOUT|FETCH_ERROR|ERR_SOCKET_TIMEOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT)\b/)?.[0];
  if (errorCode && retryableNetworkCodes.has(errorCode)) return `failed with retryable network error ${errorCode}`;
  if (diagnostic.includes('NETWORK TIMEOUT')) return 'failed with retryable network error NETWORK_TIMEOUT';

  const retryableStatus = diagnostic.match(/(?:\bE|HTTP(?:\/\d(?:\.\d)?)?\s+|STATUS(?:CODE)?\s*[:=]?\s*|REGISTRY(?: RESPONSE)?\s*[:=]?\s*)(408|425|429|500|502|503|504)\b/)?.[1]
    ?? diagnostic.match(/\b(408 REQUEST TIMEOUT|425 TOO EARLY|429 TOO MANY REQUESTS|500 INTERNAL SERVER ERROR|502 BAD GATEWAY|503 SERVICE UNAVAILABLE|504 GATEWAY TIMEOUT)\b/)?.[1]?.slice(0, 3);
  if (retryableStatus) return `failed with retryable registry status ${retryableStatus}`;

  return undefined;
}

for (let attempt = 1; attempt <= attempts; attempt += 1) {
  const result = spawnSync(npmCommand, [
    'audit',
    '--audit-level=low',
    '--fetch-timeout=30000',
    '--fetch-retries=1',
    '--json'
  ], {
    encoding: 'utf8',
    timeout: attemptTimeoutMs
  });
  const parsed = parseAuditReport(result.stdout ?? '');

  if (parsed?.total === 0 && result.status === 0 && !result.error && !result.signal) {
    console.log('found 0 vulnerabilities');
    process.exit(0);
  }

  // Any valid audit report is authoritative. Retrying it would risk turning
  // an actual finding or a contradictory npm exit into a later false pass.
  if (parsed) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr ?? '');
    process.exit(result.status || 1);
  }

  process.stderr.write(result.stderr ?? '');
  const retryReason = retryableFailure(result);
  if (retryReason && attempt < attempts) {
    console.error(`npm audit attempt ${attempt}/${attempts} ${retryReason}; retrying within the bounded gate.`);
    continue;
  }
  if (retryReason && attempt === attempts) {
    console.error(`npm audit exhausted ${attempts} attempts within ${totalTimeoutMs}ms; failing the security gate.`);
    process.exit(result.error?.code === 'ETIMEDOUT' ? 124 : (result.status || 1));
  }
  if (result.error) console.error(`npm audit could not start: ${result.error.name}.`);
  else if (result.signal) console.error(`npm audit ended from signal ${result.signal}; failing the security gate.`);
  else console.error('npm audit failed without a valid report or an explicitly retryable transport error; failing the security gate.');
  process.exit(result.status || 1);
}
