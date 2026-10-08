#!/usr/bin/env node
import { createHash } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readFileSync,
  readSync, readdirSync, realpathSync,
} from 'node:fs'
import path from 'node:path'

function fail(message) { throw new Error(message) }
const sqlite = Object.freeze({
  passauth: 'shared_accounts', formdesk: 'users', seal: 'seal_cases',
  expenses: 'custom_rule_categories', calculator: 'calculator_saved_calculations',
  folio: 'folio_records', label: 'label_user_templates',
})
const fullRequired = ['passauth', 'formdesk', 'seal', 'expenses', 'calculator', 'stoka']
const appKeys = new Set(['formdesk', 'seal', 'expenses', 'calculator', 'folio', 'label', 'stoka', 'richer'])
const releasePattern = /^[0-9a-f]{12}-[0-9]{8}T[0-9]{6}Z-[0-9]+$/

function secureDirectory(input) {
  const absolute = path.resolve(input)
  const identity = lstatSync(absolute)
  if (!identity.isDirectory() || identity.isSymbolicLink()) fail('backup root must be a real directory')
  return { absolute, real: realpathSync(absolute) }
}

function privateFile(filePath, label) {
  const before = lstatSync(filePath)
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || (before.mode & 0o077) !== 0) {
    fail(`${label} must be a private regular single-link file`)
  }
  const descriptor = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW)
  const opened = fstatSync(descriptor)
  if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) {
    closeSync(descriptor)
    fail(`${label} changed during validation`)
  }
  return { descriptor, before }
}

function secureFile(root, filename, expectedSize, expectedSha256) {
  if (typeof filename !== 'string' || !filename || path.basename(filename) !== filename || filename === '.' || filename === '..') {
    fail('manifest filename is unsafe')
  }
  const filePath = path.join(root.absolute, filename)
  if (realpathSync(path.dirname(filePath)) !== root.real) fail('backup artifact escaped its directory')
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) {
    fail(`backup artifact metadata is invalid: ${filename}`)
  }
  const { descriptor, before } = privateFile(filePath, `backup artifact ${filename}`)
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    if (before.size !== expectedSize) fail(`backup artifact size mismatch: ${filename}`)
    for (;;) {
      const bytes = readSync(descriptor, buffer, 0, buffer.length, null)
      if (bytes === 0) break
      hash.update(buffer.subarray(0, bytes))
    }
    const after = fstatSync(descriptor)
    const atPath = lstatSync(filePath)
    if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs || atPath.dev !== before.dev || atPath.ino !== before.ino ||
        atPath.size !== before.size || atPath.mtimeMs !== before.mtimeMs) {
      fail(`backup artifact changed during validation: ${filename}`)
    }
  } finally { closeSync(descriptor) }
  if (hash.digest('hex') !== expectedSha256) fail(`backup artifact hash mismatch: ${filename}`)
}

function readManifest(root) {
  const manifestPath = path.join(root.absolute, 'backup-manifest.json')
  const { descriptor } = privateFile(manifestPath, 'backup manifest')
  try { return JSON.parse(readFileSync(descriptor, 'utf8')) }
  finally { closeSync(descriptor) }
}

function keysExactly(object, expected) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).sort().join(',') === [...expected].sort().join(',')
}

function verifyTrada(root) {
  const manifest = readManifest(root)
  const backupId = path.basename(root.absolute)
  const quiesced = backupId.endsWith('-quiesced')
  const releaseId = quiesced ? backupId.slice(0, -'-quiesced'.length) : backupId
  if (!releasePattern.test(releaseId) || manifest?.schemaVersion !== 2 ||
      !keysExactly(manifest, ['schemaVersion', 'operation', 'artifacts'])) {
    fail('Trada backup manifest identity mismatch')
  }
  const operation = manifest.operation
  const kind = operation === `production-deploy:${releaseId}` && !quiesced ? 'full' :
    operation === `app-deploy:${releaseId}` && !quiesced ? 'app' :
    operation === `production-deploy-quiesced:${releaseId}` && quiesced ? 'quiesced' : ''
  if (!kind) fail('Trada backup manifest operation mismatch')
  const artifacts = manifest.artifacts
  const keys = Object.keys(artifacts ?? {})
  if (!keys.length || new Set(keys).size !== keys.length || keys.some(key => !appKeys.has(key) && key !== 'passauth')) {
    fail('Trada backup manifest has unsupported artifacts')
  }
  if (kind === 'full' && (keys.some(key => ![...fullRequired, 'folio', 'label'].includes(key)) ||
      fullRequired.some(key => !keys.includes(key)))) fail('Trada full backup manifest is incomplete')
  if (kind === 'app' && keys.includes('passauth')) fail('App backup cannot contain PassAuth')
  if (kind === 'quiesced' && (keys.some(key => !['formdesk', 'stoka', 'folio', 'richer'].includes(key)) ||
      !keys.includes('formdesk') || !keys.includes('stoka'))) fail('Quiesced backup manifest is incomplete')

  const expectedFiles = new Set(['backup-manifest.json', ...keys.map(key =>
    key === 'stoka' ? 'stoka.sql' : key === 'richer' ? 'richer-backup-manifest.json' : `${key}.sqlite`)])
  // Extra entries are preserved as separate, unverified evidence. They do not
  // weaken validation of the files named by the manifest.
  const extraEvidence = readdirSync(root.absolute).some(name => !expectedFiles.has(name))
  for (const key of keys) {
    const artifact = artifacts[key]
    if (!artifact || typeof artifact !== 'object' || artifact.databaseIdentity !== key ||
        artifact.filename !== (key === 'stoka' ? 'stoka.sql' : key === 'richer' ? 'richer-backup-manifest.json' : `${key}.sqlite`)) {
      fail(`Trada backup artifact identity mismatch: ${key}`)
    }
    if (key in sqlite) {
      if (artifact.format !== 'sqlite3' || artifact.quickCheck !== 'ok' ||
          artifact.schemaIdentity !== sqlite[key] || artifact.source !== `${key}-sqlite`) {
        fail(`Trada SQLite backup was not verified: ${key}`)
      }
    } else if (key === 'stoka') {
      if (artifact.format !== 'postgresql-plain' || artifact.schemaIdentity !== 'stoka-critical-v1' ||
          artifact.source !== 'stoka-postgres') fail('Stoka backup identity mismatch')
    } else if (artifact.format !== 'richer-backup-manifest' || artifact.schemaIdentity !== 'richer-backup-manifest-v1' ||
               artifact.source !== 'richer-backup-production' || artifact.verifiedBackupManifestSha256 !== artifact.sha256) {
      fail('Richer backup evidence identity mismatch')
    }
    secureFile(root, artifact.filename, artifact.sizeBytes, artifact.sha256)
  }
  return { kind, keys, extraEvidence }
}

function verifyRicher(root) {
  const manifest = readManifest(root)
  const backupId = path.basename(root.absolute)
  if (manifest?.schemaVersion !== 1 || manifest?.application !== 'richer' ||
      manifest?.backupId !== backupId || manifest?.databaseIdentity !== 'richer' ||
      manifest?.databaseFormat !== 'postgresql-custom' ||
      manifest?.databaseSnapshot !== 'pg-dump-consistent-snapshot') {
    fail('Richer backup manifest identity mismatch')
  }
  const expectedArtifacts = {
    database: 'database.dump',
    attachmentsArchive: 'attachments.tar',
    attachmentsManifest: 'attachments-manifest.json',
  }
  if (!keysExactly(manifest?.artifacts, Object.keys(expectedArtifacts))) {
    fail('Richer backup manifest artifact set is invalid')
  }
  const expectedFiles = ['backup-manifest.json', ...Object.values(expectedArtifacts)]
  if (readdirSync(root.absolute).sort().join(',') !== expectedFiles.sort().join(',')) {
    fail('Richer backup contains files outside its verified manifest')
  }
  for (const [key, filename] of Object.entries(expectedArtifacts)) {
    const artifact = manifest.artifacts[key]
    if (artifact.filename !== filename) fail(`Richer backup artifact filename mismatch: ${key}`)
    secureFile(root, filename, artifact.sizeBytes, artifact.sha256)
  }
}

const [mode, directory, ...extra] = process.argv.slice(2)
if (!['trada', 'richer'].includes(mode) || !directory || extra.length) {
  fail('usage: verify-backup-manifest.mjs <trada|richer> <backup-directory>')
}
const root = secureDirectory(directory)
if (mode === 'trada') {
  const result = verifyTrada(root)
  process.stdout.write(`verified|trada|${path.basename(root.absolute)}|${result.kind}|${result.keys.join(',')}|${result.extraEvidence ? 'extra-evidence' : 'clean'}\n`)
} else {
  verifyRicher(root)
  process.stdout.write(`verified|richer|${path.basename(root.absolute)}\n`)
}
