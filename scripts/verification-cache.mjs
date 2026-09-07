import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const CACHE_VERSION = 1;
export const CHECK_TTL_MS = 4 * 60 * 60 * 1000;
export const LIVE_TTL_MS = 15 * 60 * 1000;
const transientDependencyDirectories = new Set(['.tmp', '.vite', '.vite-temp']);

export function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function command(commandName, args, root) {
  return execFileSync(commandName, args, { cwd: root, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// Hash bytes, file names, executable bits and links, never mtimes. Exclude only
// tool-generated incremental caches from installed dependency identity.
export function treeDigest(directory, { dependencies = false } = {}) {
  const hash = createHash('sha256');
  if (!existsSync(directory)) return null;
  const boundary = realpathSync(directory);
  function visit(path, name, ancestors = new Set()) {
    const stat = lstatSync(path);
    hash.update(JSON.stringify([name, stat.mode & 0o111]));
    if (stat.isSymbolicLink()) {
      const target = realpathSync(path);
      if (relative(boundary, target).startsWith('..') || ancestors.has(target)) {
        throw new Error('Verification refuses external or cyclic symlinks in cached inputs.');
      }
      hash.update(`link:${readlinkSync(path)}`);
      visit(target, `${name}/@target`, new Set([...ancestors, target]));
    } else if (stat.isDirectory()) {
      hash.update('directory');
      for (const child of readdirSync(path).sort()) {
        if (dependencies && name === '' && transientDependencyDirectories.has(child)) continue;
        visit(join(path, child), name ? `${name}/${child}` : child, ancestors);
      }
    } else if (stat.isFile()) {
      hash.update(`file:${stat.size}:`);
      hash.update(readFileSync(path));
    } else throw new Error('Verification encountered an unsupported input file type.');
  }
  visit(directory, '');
  return hash.digest('hex');
}

function fileEntry(root, name) {
  const path = resolve(root, name);
  if (!existsSync(path)) return [name, 'missing'];
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Source verification requires regular files; symlinks and submodules need an explicit policy.');
  }
  return [name, Boolean(stat.mode & 0o111), digest(readFileSync(path))];
}

export function sourceFingerprint(root) {
  const names = new Set(command('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root).split('\0').filter(Boolean));
  // Compiler, lint and contract scans can consume ignored files beneath these
  // directories; Git's exclusion rules are not an execution-input boundary.
  function addDirectory(folder) {
    const directory = join(root, folder);
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = `${folder}/${entry.name}`;
      if (name === 'frontend/public/geo') continue; // generated from pinned dependency; hashed with artifacts
      if (entry.isDirectory()) addDirectory(name);
      else names.add(name);
    }
  }
  for (const folder of ['scripts', 'frontend/src', 'frontend/scripts', 'frontend/e2e', 'frontend/public', 'backend/src', 'backend/scripts', 'backend/tests']) addDirectory(folder);
  // Vite/dotenv and npm read ignored local configuration too. Store only hashes.
  for (const folder of ['', 'frontend', 'backend']) {
    const directory = join(root, folder);
    if (!existsSync(directory)) continue;
    for (const name of readdirSync(directory)) {
      if (/^\.env(?:\.|$)/.test(name) || name === '.npmrc') names.add(folder ? `${folder}/${name}` : name);
    }
  }
  return digest(JSON.stringify([...names].filter(name => existsSync(resolve(root, name))).sort().map(name => fileEntry(root, name))));
}

export function environmentFingerprint(env = process.env) {
  const volatile = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'LC_TERMINAL', 'LC_TERMINAL_VERSION']);
  return digest(JSON.stringify(Object.entries(env).filter(([key]) => !volatile.has(key)).sort(([a], [b]) => a.localeCompare(b))));
}

export function toolchain(root) {
  const npm = command('npm', ['--version'], root);
  const configs = ['userconfig', 'globalconfig'].map(key => command('npm', ['config', 'get', key], root));
  return {
    node: process.version, npm, platform: process.platform, arch: process.arch,
    nodeExecutable: digest(readFileSync(process.execPath)),
    npmConfig: configs.map(path => existsSync(path) ? digest(readFileSync(path)) : null),
    environment: environmentFingerprint(),
    host: digest(homedir())
  };
}

export function dependencyKey(root, side, runtime) {
  return digest(JSON.stringify([CACHE_VERSION, runtime, ['', side].flatMap(folder =>
    ['package.json', 'package-lock.json', '.npmrc'].map(name => fileEntry(root, folder ? `${folder}/${name}` : name))
  )]));
}

export function dockerIdentity(root) {
  try {
    return digest(JSON.stringify([
      command('docker', ['info', '--format', '{{.ID}} {{.ServerVersion}} {{.Architecture}}'], root),
      command('docker', ['image', 'inspect', 'postgres:17-alpine', '--format', '{{.Id}}'], root)
    ]));
  } catch { return null; }
}

export function artifactFingerprint(root, sides) {
  const entries = sides.map(side => [side, treeDigest(join(root, side, 'dist'))]);
  if (entries.some(([, hash]) => hash === null)) return null;
  if (sides.includes('frontend')) entries.push(['geo', treeDigest(join(root, 'frontend/public/geo'))]);
  return digest(JSON.stringify(entries));
}

export function fresh(timestamp, ttl, now = Date.now()) {
  return Number.isFinite(timestamp) && timestamp <= now && now - timestamp < ttl;
}

export function cacheMatches(receipt, input, artifacts, now = Date.now()) {
  return Boolean(receipt && receipt.version === CACHE_VERSION && receipt.status === 'passed'
    && fresh(receipt.checkedAt, CHECK_TTL_MS, now) && input.docker !== null
    && artifacts !== null && receipt.artifacts === artifacts
    && isDeepStrictEqual(receipt.input, input));
}

export function cleanCommit(root) {
  if (command('git', ['status', '--porcelain=v1', '--untracked-files=all'], root)) return null;
  return command('git', ['rev-parse', 'HEAD'], root);
}

export function repositoryRoot(value) {
  const root = realpathSync(resolve(value));
  if (command('git', ['rev-parse', '--show-toplevel'], root) !== root) {
    throw new Error('Run verification at the repository root.');
  }
  return root;
}
