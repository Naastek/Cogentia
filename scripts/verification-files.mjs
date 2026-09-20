import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const generated = new Set(['node_modules', 'dist', 'coverage', '.git', 'output', 'outputs']);

/**
 * Returns regular source files below a workspace-relative folder. Generated
 * directories and symlinks are deliberately rejected so an inventory cannot
 * silently omit a source input.
 */
export function filesUnder(root, folder) {
  const result = [];
  function visit(name) {
    const path = join(root, name);
    if (!existsSync(path)) return;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = `${name}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Inventory requires regular source files: ${child}`);
      if (entry.isDirectory()) {
        if (!generated.has(entry.name)) visit(child);
      } else if (entry.isFile()) result.push(child);
    }
  }
  visit(folder);
  return result.sort();
}

/**
 * The test-file inventory is intentionally file-system based. New script
 * regressions become verification tasks without an accompanying registry edit.
 */
export function testInventory(root) {
  const unit = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
  const groups = {
    frontend: filesUnder(root, 'frontend').filter(path => unit.test(path)),
    backend: filesUnder(root, 'backend').filter(path => unit.test(path)),
    scripts: filesUnder(root, 'scripts').filter(path => /\.(?:test|spec)\.[cm]?js$/.test(path)),
    browser: filesUnder(root, 'frontend/e2e').filter(path => /\.pw\.ts$/.test(path))
  };
  const all = Object.values(groups).flat();
  if (new Set(all).size !== all.length) throw new Error('A test belongs to multiple inventory groups.');
  return {
    version: 1,
    groups,
    counts: Object.fromEntries(Object.entries(groups).map(([group, files]) => [group, files.length]))
  };
}
