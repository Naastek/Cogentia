import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const CACHE_VERSION = 2;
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
  return scanTree(directory, { dependencies, readContents: true });
}

function scanTree(directory, { dependencies, readContents }) {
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
      if (readContents) hash.update(readFileSync(path));
    } else throw new Error('Verification encountered an unsupported input file type.');
  }
  visit(directory, '');
  return hash.digest('hex');
}

// An already-invalid installation must be replaced regardless of its bytes.
// Still walk the old tree to enforce the same link/type safety checks. This
// structure-only scan is never an identity that can authorize dependency reuse.
export function dependencyContentsForReuse(directory, { key, previous, freshInstall = false }) {
  if (freshInstall || previous?.key !== key || !/^[a-f0-9]{64}$/.test(previous?.installed ?? '')) {
    scanTree(directory, { dependencies: true, readContents: false });
    return null;
  }
  return treeDigest(directory, { dependencies: true });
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

export function sourceManifest(root) {
  const names = new Set(command('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root).split('\0').filter(Boolean));
  // ESLint, compilers and test discovery read ignored source/config files too.
  // Only exclude outputs that these tools explicitly exclude, or dependencies
  // whose complete contents are verified independently. Ignored runtime databases
  // and backup files are data, not source; still discover any script ESLint can
  // read there. Explicitly imported data is captured by the compiler closure.
  const excluded = new Set(['frontend/node_modules', 'backend/node_modules', 'frontend/dist', 'backend/dist', 'frontend/coverage', 'frontend/public/geo']);
  const runtimeData = new Set(['backend/data', 'backend/backups']);
  function addDirectory(folder, sourceOnly = false) {
    const directory = join(root, folder);
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = `${folder}/${entry.name}`;
      if (excluded.has(name)) continue;
      const toolSourceOnly = sourceOnly || runtimeData.has(name);
      if (entry.isDirectory()) addDirectory(name, toolSourceOnly);
      else if (!sourceOnly || /\.[cm]?[jt]sx?$/.test(entry.name)) names.add(name);
    }
  }
  for (const folder of ['scripts', 'frontend', 'backend']) addDirectory(folder);
  for (const name of readdirSync(root)) {
    if (/^\.env(?:\.|$)/.test(name) || /^tsconfig.*\.json$/.test(name)
      || ['.npmrc', 'nx.json', 'nx-projects.json', 'package.json', 'package-lock.json', 'npm-shrinkwrap.json'].includes(name)) names.add(name);
  }
  return Object.fromEntries([...names].filter(name => existsSync(resolve(root, name))).sort().map(name => {
    const [, executable, hash] = fileEntry(root, name);
    return [name, { executable, hash }];
  }));
}

export function sourceFingerprint(root) {
  return digest(JSON.stringify(sourceManifest(root)));
}

export function verificationEnvironmentEntries(env = process.env) {
  // Codex changes this correlation ID for each tool call; it is not a build or
  // runtime setting. Keep all other CODEX_* and unknown environment inputs.
  const volatile = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'LC_TERMINAL', 'LC_TERMINAL_VERSION', 'CODEX_TOOL_CALL_ID']);
  return Object.entries(env).filter(([key]) => !volatile.has(key) && !/^COGENTIA_(?:NX_|TASK_CACHE_|VERIFICATION_TASK_)/.test(key) && key !== 'COGENTIA_TEST_TIMINGS_DIRECTORY').sort(([a], [b]) => a.localeCompare(b));
}

export function environmentFingerprint(env = process.env) {
  return digest(JSON.stringify(verificationEnvironmentEntries(env)));
}

export function toolchain(root) {
  const npm = command('npm', ['--version'], root);
  const configs = ['userconfig', 'globalconfig'].map(key => command('npm', ['config', 'get', key], root));
  return {
    node: process.version, npm, platform: process.platform, arch: process.arch,
    nodeExecutable: digest(readFileSync(process.execPath)),
    npmConfig: configs.map(path => existsSync(path) ? digest(readFileSync(path)) : null),
    environment: environmentFingerprint(),
    host: executionIdentity(root)
  };
}

export function dependencyKey(root, side, runtime) {
  return digest(JSON.stringify([CACHE_VERSION, runtime,
    ...['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc'].map(name => fileEntry(root, side ? `${side}/${name}` : name)),
    ...(side ? [fileEntry(root, '.npmrc')] : [])
  ]));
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

// Bind local evidence to the OS installation and this checkout inode. Only
// hashes leave this function; machine identifiers and environment stay private.
export function executionIdentity(root) {
  let machine;
  if (process.platform === 'darwin') machine = command('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], root).match(/"IOPlatformUUID" = "([^"]+)"/)?.[1];
  else if (existsSync('/etc/machine-id')) machine = readFileSync('/etc/machine-id', 'utf8').trim();
  if (!machine) throw new Error('Stable local machine identity unavailable.');
  const canonical = realpathSync(root);
  const stat = lstatSync(canonical);
  return digest(JSON.stringify([machine, hostname(), homedir(), canonical, stat.dev, stat.ino]));
}

// These are reproducible compiler outputs, never runtime databases or backups.
// Cleaning before actual builds prevents corrupt/extra files becoming a baseline.
export function cleanTaskBuildOutputs(root, task) {
  if (task.kind !== 'build') return;
  const allowed = task.id === 'frontend-build' ? ['frontend/dist', 'frontend/public/geo']
    : task.id === 'backend-build' ? ['backend/dist'] : [];
  if (JSON.stringify(task.outputs) !== JSON.stringify(allowed)) throw new Error('Unknown build output cleanup contract.');
  for (const name of allowed) {
    let path = root;
    for (const part of name.split('/')) {
      path = join(path, part);
      let stat;
      try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Build output path is unsafe.');
    }
  }
  for (const name of allowed) rmSync(join(root, name), { recursive: true, force: true });
}
