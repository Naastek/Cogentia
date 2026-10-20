#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createReleaseTimer } from './release-timing.mjs';
import { assertReleaseState, parseContainerState, readReleaseRecord, services } from './release-plan.mjs';

const timing = createReleaseTimer();
const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = dirname(scriptsDirectory);
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 60_000;
const LOCAL_TIMEOUT_MS = 300_000;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 64 * 1024 * 1024;
const MAX_ASSETS = 64;

class VerificationError extends Error {}

function usage() {
  return [
    'Usage:',
    '  node scripts/release-verify.mjs local <full-40-character-commit-sha> [--timeout-ms <ms>]',
    '  node scripts/release-verify.mjs preflight <full-40-character-commit-sha> --env-file <path> [--compose-file <path>] [--timeout-ms <ms>]',
    '  node scripts/release-verify.mjs postflight <full-40-character-commit-sha> --env-file <path> --base-url <http(s)://host> --health-path </path> --page-path </path> --protected-path </path> --public-asset-prefix </path/> [--live-path </path> (default /live)] [--release-record <path>] [--service-prefix <prefix>] [--compose-file <path>] [--timeout-ms <ms>]',
    '',
    'All commands are read-only. They do not deploy, restart services, create backups, or change data.'
  ].join('\n');
}

function parseArguments(argv) {
  const [command, sha, ...rest] = argv;
  if (!['local', 'preflight', 'postflight'].includes(command) || !/^[0-9a-f]{40}$/.test(sha ?? '')) {
    throw new VerificationError(usage());
  }
  if (command === 'local') {
    if (rest.length && (rest.length !== 2 || rest[0] !== '--timeout-ms')) throw new VerificationError('local accepts only the full commit SHA and optional --timeout-ms.');
    const timeoutMs = Number(rest[1] ?? LOCAL_TIMEOUT_MS);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > LOCAL_TIMEOUT_MS) throw new VerificationError(`local --timeout-ms must be an integer from 100 to ${LOCAL_TIMEOUT_MS}.`);
    return { command, sha, timeoutMs };
  }

  const options = {};
  const allowed = new Set([
    '--env-file',
    '--compose-file',
    '--timeout-ms',
    '--base-url',
    '--health-path',
    '--live-path',
    '--page-path',
    '--protected-path',
    '--public-asset-prefix',
    '--service-prefix',
    '--release-record'
  ]);
  for (let index = 0; index < rest.length; index += 2) {
    const name = rest[index];
    const value = rest[index + 1];
    if (!allowed.has(name) || value === undefined || value.startsWith('--')) {
      throw new VerificationError(usage());
    }
    if (options[name] !== undefined) {
      throw new VerificationError(`Option ${name} may be supplied only once.`);
    }
    options[name] = value;
  }

  if (!options['--env-file']) {
    throw new VerificationError('--env-file is required.');
  }
  if (command === 'preflight') {
    for (const postflightOnly of ['--base-url', '--health-path', '--live-path', '--page-path', '--protected-path', '--public-asset-prefix', '--service-prefix', '--release-record']) {
      if (options[postflightOnly] !== undefined) {
        throw new VerificationError(`${postflightOnly} is valid only for postflight.`);
      }
    }
  } else {
    for (const required of ['--base-url', '--health-path', '--page-path', '--protected-path', '--public-asset-prefix']) {
      if (!options[required]) {
        throw new VerificationError(`${required} is required for postflight.`);
      }
    }
  }
  const servicePrefix = options['--service-prefix'] ?? '';
  if (servicePrefix && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(servicePrefix)) {
    throw new VerificationError('--service-prefix must contain only lowercase letters, digits, underscores and hyphens.');
  }

  const timeoutMs = Number(options['--timeout-ms'] ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new VerificationError(`--timeout-ms must be an integer from 100 to ${MAX_TIMEOUT_MS}.`);
  }

  const envFile = resolveFromRepository(options['--env-file']);
  const composeFile = resolveFromRepository(options['--compose-file'] ?? 'docker-compose.staging.yml');
  const releaseRecordPath = options['--release-record'] ? resolveFromRepository(options['--release-record']) : undefined;
  let releaseRecord;
  if (releaseRecordPath) {
    try {
      releaseRecord = readReleaseRecord(releaseRecordPath, sha);
    } catch (error) {
      throw new VerificationError(error?.message || 'Cannot read the release record.');
    }
  }
  return { command, sha, options, timeoutMs, envFile, composeFile, servicePrefix, releaseRecord };
}

function resolveFromRepository(path) {
  return isAbsolute(path) ? path : resolve(repositoryRoot, path);
}

function sanitizeDiagnostic(value) {
  return String(value ?? '')
    .replace(/\b(AUTH_SECRET|RELEASE_ATTESTATION_KEY|POSTGRES_PASSWORD|PGPASSWORD|DATABASE_URL|INTEGRATION_CREDENTIALS_KEY|AI_API_KEY)\s*[:=]\s*[^\s]+/gi, '$1=[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/[A-Za-z0-9_-]{80,}/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
}

function runStep(name, command, args, { timeoutMs, env, capture = false } = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, ...env },
    maxBuffer: 4 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    const reason = result.error?.code === 'ETIMEDOUT'
      ? `timed out after ${timeoutMs}ms`
      : sanitizeDiagnostic(result.stderr || result.error?.message || `exit status ${result.status}`);
    throw new VerificationError(`${name} failed${reason ? `: ${reason}` : ''}`);
  }
  process.stdout.write(`[ok] ${name}\n`);
  return capture ? result.stdout : undefined;
}

function verificationEnvironment(config) {
  const environment = {
    COGENTIA_DEPLOY_ENV: config.envFile,
    COGENTIA_RELEASE_SHA: config.sha
  };
  if (config.releaseRecord) {
    environment.COGENTIA_BACKEND_SHA = config.releaseRecord.expected.backend.sha;
    environment.COGENTIA_FRONTEND_SHA = config.releaseRecord.expected.frontend.sha;
  }
  return environment;
}

function verifyCheckout(config) {
  runStep(
    'immutable checkout SHA',
    'bash',
    [join(scriptsDirectory, 'require-release-sha.sh'), config.sha],
    { timeoutMs: config.timeoutMs }
  );
}

function verifyEnvironmentAndCompose(config) {
  if (config.releaseRecord && createHash('sha256').update(readFileSync(config.envFile)).digest('hex') !== config.releaseRecord.environmentHash) {
    throw new VerificationError('Deployment environment does not match the release record.');
  }
  const env = verificationEnvironment(config);
  runStep(
    'deployment environment preflight',
    'bash',
    [join(scriptsDirectory, 'require-staging-env.sh')],
    { timeoutMs: config.timeoutMs, env }
  );
  runStep(
    'resolved Compose configuration',
    join(scriptsDirectory, 'compose.sh'),
    ['--env-file', config.envFile, '-f', config.composeFile, 'config', '--quiet'],
    { timeoutMs: config.timeoutMs, env }
  );
}

let dockerCommand;
function readServiceImageId(config, service, containerId) {
  if (!dockerCommand) {
    if (process.env.COGENTIA_DOCKER) dockerCommand = process.env.COGENTIA_DOCKER.trim().split(/\s+/);
    else if (spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 10_000 }).status === 0) dockerCommand = ['docker'];
    else dockerCommand = ['sudo', '-n', 'docker'];
  }
  const output = runStep(
    `read ${service} image identity`,
    dockerCommand[0],
    [...dockerCommand.slice(1), 'container', 'inspect', '--format', '{{.Image}}|{{.Config.Image}}', containerId],
    { timeoutMs: config.timeoutMs, capture: true }
  ).trim();
  const identity = output.split('|');
  const [rawId, image] = identity;
  const imageId = rawId.replace(/^sha256:/, '');
  if (identity.length !== 2 || !image || !/^sha256:[0-9a-f]{64}$/.test(rawId)) throw new VerificationError(`${service} image identity is missing or unreadable.`);
  return { imageId, image };
}

function readContainerMarker(config, service) {
  const markerPath = service === "frontend"
    ? "/usr/share/nginx/html/.cogentia-release-sha"
    : "/app/backend/.cogentia-release-sha";
  const output = runStep(
    `read ${service} image release marker`,
    join(scriptsDirectory, "compose.sh"),
    ["--env-file", config.envFile, "-f", config.composeFile, "exec", "-T", `${config.servicePrefix}${service}`, "cat", "--", markerPath],
    { timeoutMs: config.timeoutMs, env: verificationEnvironment(config), capture: true }
  ).trim();
  if (output !== config.sha) throw new VerificationError(`${service} image release marker does not match the requested SHA.`);
}

function verifyContainerState(config) {
  const output = runStep(
    "read Compose container state",
    join(scriptsDirectory, "compose.sh"),
    ["--env-file", config.envFile, "-f", config.composeFile, "ps", "--all", "--format", "json"],
    { timeoutMs: config.timeoutMs, env: verificationEnvironment(config), capture: true }
  );
  let actual;
  try {
    actual = parseContainerState(output, config.servicePrefix);
  } catch (error) {
    throw new VerificationError(error?.message || "Compose returned an unreadable container-state response.");
  }

  if (!config.releaseRecord) {
    for (const service of services) {
      if (actual[service].sha !== config.sha) {
        throw new VerificationError(`${service} container release label does not match the requested SHA.`);
      }
    }
    process.stdout.write("[ok] PostgreSQL/backend health and backend/frontend release labels\n");
    return;
  }

  for (const service of ["postgres", ...services]) Object.assign(actual[service], readServiceImageId(config, service, actual[service].id));
  try {
    assertReleaseState(config.releaseRecord.expected, actual);
  } catch (error) {
    throw new VerificationError(error?.message || "Container state does not match the recorded release identity.");
  }
  for (const service of config.releaseRecord.selected) readContainerMarker(config, service);
  process.stdout.write("[ok] PostgreSQL/backend/frontend identities match the runtime-verified release record\n");
}

function parseBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new VerificationError('--base-url must be an absolute HTTP or HTTPS URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new VerificationError('--base-url must be an HTTP(S) URL without credentials, query, or fragment.');
  }
  return url;
}

function parsePathOption(name, value, { trailingSlash = false } = {}) {
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || value.includes('#')) {
    throw new VerificationError(`${name} must be a same-origin absolute path beginning with one slash.`);
  }
  const parsed = new URL(value, 'https://verification.invalid');
  if (parsed.origin !== 'https://verification.invalid') {
    throw new VerificationError(`${name} must be a same-origin path.`);
  }
  if (trailingSlash && !parsed.pathname.endsWith('/')) {
    throw new VerificationError(`${name} must end with a slash.`);
  }
  return `${parsed.pathname}${parsed.search}`;
}

async function fetchSameOrigin(url, { baseOrigin, timeoutMs, maxRedirects = 5 }) {
  let current = url;
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: '*/*', 'Cache-Control': 'no-cache' }
      });
    } catch (error) {
      clearTimeout(timer);
      const reason = error?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : sanitizeDiagnostic(error?.message);
      throw new VerificationError(`HTTP request failed for ${current.pathname}: ${reason}`);
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return { response, finish: () => clearTimeout(timer) };
    }
    const location = response.headers.get('location');
    if (!location || redirect === maxRedirects) {
      await response.body?.cancel();
      clearTimeout(timer);
      throw new VerificationError(`HTTP redirect limit reached for ${current.pathname}.`);
    }
    const next = new URL(location, current);
    if (next.origin !== baseOrigin) {
      await response.body?.cancel();
      clearTimeout(timer);
      throw new VerificationError(`Cross-origin redirect refused for ${current.pathname}.`);
    }
    await response.body?.cancel();
    clearTimeout(timer);
    current = next;
  }
  throw new VerificationError(`HTTP redirect limit reached for ${url.pathname}.`);
}

async function discardResponse(request) {
  try {
    await request.response.body?.cancel();
  } finally {
    request.finish();
  }
}

async function readResponseBytes(request, limit, label) {
  try {
    return await readBytes(request.response, limit, label);
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new VerificationError(`${label} timed out while reading the response body.`);
    }
    throw error;
  } finally {
    request.finish();
  }
}

async function readBytes(response, limit, label) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel();
    throw new VerificationError(`${label} exceeds the ${limit}-byte verification limit.`);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new VerificationError(`${label} exceeds the ${limit}-byte verification limit.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, length);
}

function mediaType(response) {
  return String(response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
}

function decodeHtmlAttribute(value) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function attributes(tag) {
  const result = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tag.matchAll(pattern)) {
    result[match[1].toLowerCase()] = decodeHtmlAttribute(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

function extractAssets(html, pageUrl, baseOrigin) {
  const assets = new Map();
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = attributes(match[0]).src;
    if (src) addAsset(assets, src, 'javascript', pageUrl, baseOrigin);
  }
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.href && String(attrs.rel ?? '').toLowerCase().split(/\s+/).includes('stylesheet')) {
      addAsset(assets, attrs.href, 'css', pageUrl, baseOrigin);
    }
  }
  if (assets.size === 0) throw new VerificationError('Public page declared no same-origin JavaScript or CSS assets.');
  if (assets.size > MAX_ASSETS) throw new VerificationError(`Public page declared more than ${MAX_ASSETS} verifiable assets.`);
  return [...assets.values()];
}

function addAsset(assets, reference, kind, pageUrl, baseOrigin) {
  let url;
  try {
    url = new URL(reference, pageUrl);
  } catch {
    throw new VerificationError(`Public page contains an invalid ${kind} asset URL.`);
  }
  if (url.origin !== baseOrigin || !['http:', 'https:'].includes(url.protocol)) return;
  url.hash = '';
  assets.set(url.href, { url, kind });
}

function expectedAssetType(kind, type) {
  if (kind === 'css') return type === 'text/css';
  return new Set([
    'application/javascript',
    'text/javascript',
    'application/x-javascript',
    'application/ecmascript',
    'text/ecmascript'
  ]).has(type);
}

function containerAssetPath(assetUrl, publicPrefix) {
  const pathname = decodeURIComponent(assetUrl.pathname);
  if (!pathname.startsWith(publicPrefix)) {
    throw new VerificationError(`Asset path is outside --public-asset-prefix: ${assetUrl.pathname}`);
  }
  const relative = pathname.slice(publicPrefix.length);
  const segments = relative.split('/');
  if (!relative || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\0'))) {
    throw new VerificationError(`Asset path cannot be mapped safely into the frontend container: ${assetUrl.pathname}`);
  }
  return `/usr/share/nginx/html/${segments.join('/')}`;
}

function readContainerHash(config, containerPath) {
  const output = runStep(
    `frontend container hash for ${containerPath}`,
    join(scriptsDirectory, 'compose.sh'),
    ['--env-file', config.envFile, '-f', config.composeFile, 'exec', '-T', `${config.servicePrefix}frontend`, 'sha256sum', '--', containerPath],
    { timeoutMs: config.timeoutMs, env: verificationEnvironment(config), capture: true }
  );
  const match = /^([0-9a-f]{64})\b/i.exec(output.trim());
  if (!match) throw new VerificationError(`Frontend container returned no SHA-256 for ${containerPath}.`);
  return match[1].toLowerCase();
}

async function verifyPublicEndpoints(config) {
  const baseUrl = parseBaseUrl(config.options['--base-url']);
  const baseOrigin = baseUrl.origin;
  const healthPath = parsePathOption('--health-path', config.options['--health-path']);
  const pagePath = parsePathOption('--page-path', config.options['--page-path']);
  const protectedPath = parsePathOption('--protected-path', config.options['--protected-path']);
  const publicPrefix = parsePathOption('--public-asset-prefix', config.options['--public-asset-prefix'], { trailingSlash: true });

  await timing.async('public-health', async () => {
    const healthUrl = new URL(healthPath, baseOrigin);
    const healthRequest = await fetchSameOrigin(healthUrl, { baseOrigin, timeoutMs: config.timeoutMs });
    const healthResponse = healthRequest.response;
    const healthStatus = healthResponse.status;
    if (healthStatus !== 200 || mediaType(healthResponse) !== 'application/json') {
      await discardResponse(healthRequest);
      throw new VerificationError(`Public health must return HTTP 200 JSON readiness; got HTTP ${healthStatus}.`);
    }
    let health;
    try { health = JSON.parse((await readResponseBytes(healthRequest, MAX_HTML_BYTES, 'Public health')).toString('utf8')); }
    catch { throw new VerificationError('Public health returned unreadable readiness JSON.'); }
    if (health?.data?.status !== 'ready') throw new VerificationError('Public health does not report database readiness.');
    process.stdout.write(`[ok] public health ${healthUrl.pathname} reports database readiness\n`);
  });

  await timing.async('public-live', async () => {
    const path = parsePathOption('--live-path', config.options['--live-path'] ?? '/live');
    const request = await fetchSameOrigin(new URL(path, baseOrigin), { baseOrigin, timeoutMs: config.timeoutMs });
    if (request.response.status !== 200 || mediaType(request.response) !== 'application/json') {
      await discardResponse(request);
      throw new VerificationError('Public live must return HTTP 200 JSON.');
    }
    let body;
    try { body = JSON.parse((await readResponseBytes(request, MAX_HTML_BYTES, 'Public live')).toString('utf8')); }
    catch { throw new VerificationError('Public live returned unreadable JSON.'); }
    if (body?.data?.status !== 'ok') throw new VerificationError('Public live does not report ok.');
    process.stdout.write(`[ok] public live ${path} reports ok\n`);
  });

  await timing.async('protected-api', async () => {
    const protectedUrl = new URL(protectedPath, baseOrigin);
    const protectedRequest = await fetchSameOrigin(protectedUrl, { baseOrigin, timeoutMs: config.timeoutMs, maxRedirects: 0 });
    const protectedResponse = protectedRequest.response;
    const protectedStatus = protectedResponse.status;
    await discardResponse(protectedRequest);
    if (protectedStatus !== 401) {
      throw new VerificationError(`Unauthenticated protected API returned HTTP ${protectedStatus}; expected 401.`);
    }
    process.stdout.write(`[ok] unauthenticated protected API ${protectedUrl.pathname} returned 401\n`);
  });

  await timing.async('public-page-assets', async () => {
    const pageUrl = new URL(pagePath, baseOrigin);
    const pageRequest = await fetchSameOrigin(pageUrl, { baseOrigin, timeoutMs: config.timeoutMs });
    const pageResponse = pageRequest.response;
    if (pageResponse.status !== 200) {
      const status = pageResponse.status;
      await discardResponse(pageRequest);
      throw new VerificationError(`Public page returned HTTP ${status}; expected 200.`);
    }
    if (mediaType(pageResponse) !== 'text/html') {
      await discardResponse(pageRequest);
      throw new VerificationError('Public page did not return text/html.');
    }
    const html = (await readResponseBytes(pageRequest, MAX_HTML_BYTES, 'Public page')).toString('utf8');
    const assets = extractAssets(html, pageResponse.url ? new URL(pageResponse.url) : pageUrl, baseOrigin);

    for (const asset of assets) {
      const request = await fetchSameOrigin(asset.url, { baseOrigin, timeoutMs: config.timeoutMs });
      const response = request.response;
      if (response.status !== 200) {
        const status = response.status;
        await discardResponse(request);
        throw new VerificationError(`${asset.kind} asset ${asset.url.pathname} returned HTTP ${status}; expected 200.`);
      }
      const type = mediaType(response);
      if (!expectedAssetType(asset.kind, type)) {
        await discardResponse(request);
        throw new VerificationError(`${asset.kind} asset ${asset.url.pathname} returned unexpected content type ${type || '<missing>'}.`);
      }
      const body = await readResponseBytes(request, MAX_ASSET_BYTES, `${asset.kind} asset`);
      const publicPathPrefix = new URL(publicPrefix, baseOrigin).pathname;
      const path = containerAssetPath(asset.url, publicPathPrefix);
      const publicHash = createHash('sha256').update(body).digest('hex');
      const containerHash = readContainerHash(config, path);
      if (publicHash !== containerHash) {
        throw new VerificationError(`${asset.kind} asset ${asset.url.pathname} does not match the frontend container SHA-256.`);
      }
    }
    process.stdout.write(`[ok] public page and ${assets.length} same-origin JavaScript/CSS asset(s)\n`);
    process.stdout.write('[ok] public asset hashes match the frontend container\n');
  });

}

async function main() {
  const config = parseArguments(process.argv.slice(2));
  if (config.command === 'local') {
    timing.sync('local-checks', () => runStep('local validation receipt bound to SHA', process.execPath, [join(scriptsDirectory, 'check-all.mjs'), '--verify-sha', config.sha], { timeoutMs: config.timeoutMs }));
    process.stdout.write(`[ok] local verification complete for ${config.sha}\n`);
    return;
  }
  timing.sync('checkout', () => verifyCheckout(config));
  timing.sync('environment-compose', () => verifyEnvironmentAndCompose(config));
  if (config.command === 'postflight') {
    timing.sync('container-state', () => verifyContainerState(config));
    await verifyPublicEndpoints(config);
  }
  process.stdout.write(`[ok] ${config.command} verification complete for ${config.sha}\n`);
}

main().catch((error) => {
  const message = error instanceof VerificationError ? error.message : 'Unexpected release verification failure.';
  process.stderr.write(`${sanitizeDiagnostic(message)}\n`);
  process.exitCode = error instanceof VerificationError && error.message === usage() ? 64 : 1;
});
