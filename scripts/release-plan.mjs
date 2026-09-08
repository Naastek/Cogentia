import { readFileSync } from 'node:fs';

export const releaseShaPattern = /^[0-9a-f]{40}$/;
export const services = ['backend', 'frontend'];

export function parseComposeRows(output) {
  let rows;
  try {
    const parsed = JSON.parse(output);
    rows = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    try { rows = output.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); }
    catch { throw new Error('Unreadable Compose container state.'); }
  }
  return rows;
}

export function parseContainerState(output, prefix = '', { allowUnhealthyApplications = false, allowMissingApplications = false } = {}) {
  const rows = parseComposeRows(output);
  const result = {};
  for (const service of ['postgres', ...services]) {
    const matches = rows.filter(row => (row.Service ?? row.service) === `${prefix}${service}`);
    if (matches.length === 0 && service !== 'postgres' && allowMissingApplications) {
      result[service] = { missing: true, id: null, image: null, imageId: null, sha: null };
      continue;
    }
    if (matches.length !== 1) throw new Error(`Expected exactly one ${service} container; found ${matches.length}.`);
    const row = matches[0];
    const labels = typeof row.Labels === 'object' ? row.Labels : Object.fromEntries(
      String(row.Labels ?? '').split(',').filter(label => label.includes('=')).map(label => {
        const split = label.indexOf('=');
        return [label.slice(0, split).trim(), label.slice(split + 1).trim()];
      })
    );
    if ((service === 'postgres' || !allowUnhealthyApplications) && String(row.State ?? '').toLowerCase() !== 'running') throw new Error(`${service} container is not running.`);
    if ((service === 'postgres' || (service === 'backend' && !allowUnhealthyApplications)) && String(row.Health ?? '').toLowerCase() !== 'healthy') {
      throw new Error(`${service} container is not healthy.`);
    }
    if (!row.ID || !row.Image) throw new Error(`${service} container identity is missing.`);
    result[service] = { id: row.ID, image: row.Image, sha: labels['com.cogentia.release-sha'] ?? null };
  }
  return result;
}

// Unknown deployment inputs widen the release. Documentation and checks cannot
// change the running application; all source/build files within a side can.
export function affectsService(path, service) {
  if (path.startsWith(`${service}/`)) return true;
  if (path.startsWith(`${service === 'frontend' ? 'backend' : 'frontend'}/`)) return false;
  if (/^(docs\/|\.github\/)/.test(path) || /\.md$/.test(path)) return false;
  if (/^scripts\/(?:check-all|verification-cache|verify-architecture|verify-ui-contract|npm-audit|release-verify)(?:\.test)?\.(?:mjs|sh)$/.test(path)) return false;
  if (/^scripts\/.*\.test\.mjs$/.test(path) || path === '.gitignore') return false;
  return true;
}

export function planRelease({ sha, scope = 'auto', current, changes, environmentChanged = false, allowMissingApplications = false }) {
  if (!releaseShaPattern.test(sha) || !['auto', 'all', ...services].includes(scope)) throw new Error('Invalid release SHA or scope.');
  for (const service of services) {
    if (!(allowMissingApplications && scope === 'all' && current[service]?.missing) && !releaseShaPattern.test(current[service]?.sha ?? '')) {
      throw new Error(`${service} has no verified full release SHA; establish its release identity before deploying.`);
    }
  }
  const required = services.filter(service => environmentChanged || changes[service].some(path => affectsService(path, service)));
  const selected = scope === 'auto' ? required : scope === 'all' ? [...services] : [scope];
  const omitted = required.filter(service => !selected.includes(service));
  if (omitted.length) throw new Error(`Scope ${scope} omits required ${omitted.join(', ')} changes; use --scope auto or --scope all.`);
  return {
    format: 1, targetSha: sha, scope, selected,
    reasons: Object.fromEntries(services.map(service => [service, {
      environmentChanged,
      changedPaths: changes[service].filter(path => affectsService(path, service))
    }])),
    previous: current,
    expected: Object.fromEntries(['postgres', ...services].map(service => [service,
      selected.includes(service) ? { sha } : { ...current[service] }
    ])),
    backupRequired: selected.includes('backend'),
    rollback: 'No automatic rollback. Preserve previous image IDs; database restore requires separate approval. Prefer a verified forward fix.'
  };
}

export function readReleaseRecord(path, targetSha) {
  let record;
  try { record = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot read the release record.'); }
  if (record.format !== 1 || !/^[0-9a-f]{64}$/.test(record.environmentHash ?? '') || record.targetSha !== targetSha || record.status !== 'runtime-verified' ||
      !Array.isArray(record.selected) || new Set(record.selected).size !== record.selected.length || record.selected.some(service => !services.includes(service))) {
    throw new Error('Release record is incomplete or does not match the requested SHA.');
  }
  for (const service of ['postgres', ...services]) {
    const expected = record.expected?.[service];
    if (!expected?.id || !expected.image || !expected.imageId ||
        (service !== 'postgres' && !releaseShaPattern.test(expected.sha ?? '')) ||
        (record.selected.includes(service) && expected.sha !== targetSha)) {
      throw new Error(`Release record has no complete ${service} identity.`);
    }
  }
  return record;
}

export function assertReleaseState(expected, actual) {
  for (const service of ['postgres', ...services]) {
    if (!expected?.[service] || !actual?.[service]) throw new Error(`${service} release identity is missing.`);
    for (const field of ['id', 'image', 'imageId', 'sha']) {
      if (expected[service]?.[field] != null && expected[service][field] !== actual[service]?.[field]) {
        throw new Error(`${service} ${field} does not match the recorded release identity.`);
      }
    }
  }
}
