#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Upstream Nx 23.3.0 tarball bytes. Do not accept another release or edited files.
// Remove this compatibility patch once Nx adopts minimatch >=11.0.1 natively.
export const NX_VERSION = '23.3.0';
export const MINIMATCH_VERSION = '11.0.4';
export const NX_PATCHES = [
  {
    "file": "dist/src/generators/utils/glob.js",
    "original": "2fb2a697656405498f176dd5d6aeb318b4a34e35d2eb7aa86e65cc886b0a068c",
    "patched": "3230d887194e6104c20da22082c961f0c3c763bcbf97e9d34c683ae63955457d",
    "replacements": [
      [
        "const matcher = minimatch_1.minimatch.makeRe(combinedGlob);",
        "const matcher = new minimatch_1.Minimatch(combinedGlob);"
      ],
      [
        "if (!matcher) {",
        "if (matcher.set.length === 0) {"
      ],
      [
        "matcher.test(change.path)",
        "matcher.match(change.path)"
      ]
    ]
  },
  {
    "file": "dist/src/utils/find-matching-projects.js",
    "original": "f55e29a08c635eee1d4a08e03f4254d130a9a69d5a92e6e5a8e169df3eb71d61",
    "patched": "f6aed63109f80feecd160b712f5b22f129e677f5fc815b32d8a147afda6743cf",
    "replacements": [
      [
        "const regex = minimatch_1.minimatch.makeRe(pattern, { dot: true });",
        "const regex = new minimatch_1.Minimatch(pattern, { dot: true });"
      ],
      [
        "if (regex) {",
        "if (regex.set.length > 0) {"
      ],
      [
        "matcher.test(item)",
        "matcher.match(item)"
      ]
    ]
  },
  {
    "file": "dist/src/command-line/release/utils/repository-git-tags.js",
    "original": "1d01b7321f8397739f498331b5fe52cf6ebbfa3eb1dafa4cdd1bb9060109c6c6",
    "patched": "0b97c9291ac9031830bdc0867c2cfd84ddbc6e6803916a2e75ff2c6b2a2fbbb5",
    "replacements": [
      [
        "const r = minimatch_1.minimatch.makeRe(pattern, { dot: true });",
        "const r = new minimatch_1.Minimatch(pattern, { dot: true });"
      ],
      [
        "if (!r) {",
        "if (r.set.length === 0) {"
      ],
      [
        "r.test(currentBranch)",
        "r.match(currentBranch)"
      ]
    ]
  }
];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));

export function patchNxMinimatch({ root = repositoryRoot, check = false } = {}) {
  const nxRoot = join(root, 'node_modules/nx');
  const metadata = JSON.parse(readFileSync(join(nxRoot, 'package.json'), 'utf8'));
  if (metadata.version !== NX_VERSION) throw new Error(`Nx minimatch patch requires nx ${NX_VERSION}; found ${metadata.version}`);
  const require = createRequire(join(nxRoot, 'package.json'));
  if (JSON.parse(readFileSync(require.resolve('minimatch/package.json'), 'utf8')).version !== MINIMATCH_VERSION) {
    throw new Error(`Nx minimatch patch requires minimatch ${MINIMATCH_VERSION}`);
  }
  // Validate every file before writing any. Unknown or mixed untrusted bytes
  // fail closed; a known partially-applied installation can be resumed safely.
  const pending = [];
  for (const patch of NX_PATCHES) {
    const filename = join(nxRoot, patch.file);
    if (!lstatSync(filename).isFile()) throw new Error(`Nx patch target must be a regular file: ${patch.file}`);
    const original = readFileSync(filename, 'utf8');
    const hash = sha256(original);
    if (hash === patch.patched) continue;
    if (hash !== patch.original) throw new Error(`Unknown Nx patch bytes: ${patch.file}`);
    if (check) throw new Error(`Nx minimatch patch missing: ${patch.file}; run npm ci without --ignore-scripts`);
    let content = original;
    for (const [before, after] of patch.replacements) {
      if (content.split(before).length !== 2) throw new Error(`Nx patch replacement is not unique: ${patch.file}`);
      content = content.replace(before, after);
    }
    if (sha256(content) !== patch.patched) throw new Error(`Nx patch output hash mismatch: ${patch.file}`);
    pending.push({ filename, content });
  }
  for (const { filename, content } of pending) writeFileSync(filename, content);
  return { checked: NX_PATCHES.length, changed: pending.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) throw new Error('Usage: node scripts/nx-minimatch-patch.mjs [--check]');
    const result = patchNxMinimatch({ check: args[0] === '--check' });
    console.log(`Nx minimatch compatibility: ${result.checked} verified, ${result.changed} patched`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
