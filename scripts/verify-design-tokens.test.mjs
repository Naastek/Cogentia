import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyDesignTokens } from './verify-design-tokens.mjs';

const sourceRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const files = [
  'frontend/src/design-system/tokens/tokens.css',
  'frontend/src/design-system/styles.css',
  'frontend/src/design-system/tokens/tokens.json',
  'frontend/src/design-system/tokens/token-map.json',
  'docs/design/tokens.json'
];

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'cogentia-design-token-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of files) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    copyFileSync(path.join(sourceRoot, file), path.join(root, file));
  }
  const read = file => readFileSync(path.join(root, file), 'utf8');
  const write = (file, value) => writeFileSync(path.join(root, file), value);
  const json = (file, update) => {
    const data = JSON.parse(read(file));
    update(data);
    write(file, JSON.stringify(data));
  };
  return { root, read, write, json };
}

async function failsWith(f, pattern) {
  const result = await verifyDesignTokens({ root: f.root });
  assert.match(result.errors.join('\n'), pattern);
}

test('current checked-in values and both JSON copies are fully covered', async t => {
  const f = fixture(t);
  const result = await verifyDesignTokens({ root: f.root });
  assert.deepEqual(result.errors, []);
  assert.ok(result.declarations > 400);
  assert.ok(result.jsonLeaves > 400);
  assert.equal(result.consumerDeclarations, 4);
});

test('the five calibrated role and density values stay explicit', async t => {
  const f = fixture(t);
  const tokens = JSON.parse(f.read('frontend/src/design-system/tokens/tokens.json'));
  assert.deepEqual([
    tokens.tableDensity.comfortable.cellPaddingX,
    tokens.tableDensity.standard.cellPaddingX,
    tokens.tableDensity.compact.cellPaddingX,
    tokens.typography.role.pageTitle.fontSize,
    tokens.typography.role.pageTitle.fontWeight
  ], ['14px', '10px', '8px', '22px', 600]);
  const result = await verifyDesignTokens({ root: f.root });
  assert.deepEqual(result.errors, []);
});

test('a synchronized font token regression below 12px still fails', async t => {
  const f = fixture(t);
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, f.read(css).replace('--font-size-2xs: 12px;', '--font-size-2xs: 11px;'));
  for (const file of ['frontend/src/design-system/tokens/tokens.json', 'docs/design/tokens.json']) {
    f.json(file, data => { data.typography.fontSize['2xs'] = '11px'; });
  }
  const result = await verifyDesignTokens({ root: f.root });
  assert.match(result.errors.join('\n'), /typography\.fontSize\.2xs: font size 11px is below the 12px minimum/);
  assert.match(result.errors.join('\n'), /--font-size-2xs: font size 11px is below the 12px minimum/);
});

test('a registered role or table density cannot introduce a sub-12px size', async t => {
  const f = fixture(t);
  for (const file of ['frontend/src/design-system/tokens/tokens.json', 'docs/design/tokens.json']) {
    f.json(file, data => {
      data.typography.role.badge.fontSize = '11px';
      data.tableDensity.compact.fontSize = '11px';
    });
  }
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => {
    data.jsonOnly.find(item => item.token === 'typography.role.badge.fontSize').expected = '11px';
  });
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, f.read(css).replace('--table-density-compact-font-size: 13px;', '--table-density-compact-font-size: 11px;'));
  const result = await verifyDesignTokens({ root: f.root });
  assert.match(result.errors.join('\n'), /typography\.role\.badge\.fontSize: font size 11px is below the 12px minimum/);
  assert.match(result.errors.join('\n'), /tableDensity\.compact\.fontSize: font size 11px is below the 12px minimum/);
});

test('mapped JSON or CSS drift fails, including the public JSON mirror', async t => {
  const f = fixture(t);
  const runtime = 'frontend/src/design-system/tokens/tokens.json';
  const docs = 'docs/design/tokens.json';
  f.json(runtime, data => { data.color.brand.primary = '#123456'; });
  f.json(docs, data => { data.color.brand.primary = '#123456'; });
  await failsWith(f, /CSS\/JSON drift/);
  f.write(runtime, f.read(docs).replace('#123456', '#654321'));
  await failsWith(f, /tokens\.json and docs\/design\/tokens\.json differ/);
  f.write(runtime, f.read(docs));
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, f.read(css).replace('--color-brand-primary: #315577', '--color-brand-primary: #ABCDEF'));
  await failsWith(f, /CSS\/JSON drift/);
});

test('new CSS declarations, including nested at-rules, and new JSON leaves must be registered', async t => {
  const f = fixture(t);
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, `${f.read(css)}\n@media (width > 1px) { :root { --new-token-probe: #fff; } }`);
  await failsWith(f, /at-rule scoped tokens declaration is not mapped/);
  f.write(css, f.read(css).replace('\n@media (width > 1px) { :root { --new-token-probe: #fff; } }', '\n:root { --new-token-probe: #fff; }'));
  await failsWith(f, /Unregistered CSS declaration/);
  const runtime = 'frontend/src/design-system/tokens/tokens.json';
  const docs = 'docs/design/tokens.json';
  for (const file of [runtime, docs]) f.json(file, data => { data.newTokenProbe = '1px'; });
  await failsWith(f, /Unregistered JSON token newTokenProbe/);
});

test('important token declarations and missing owners fail closed', async t => {
  const f = fixture(t);
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, f.read(css).replace('--color-brand-primary: #315577', '--color-brand-primary: #315577 !important'));
  await failsWith(f, /!important token declaration is not mapped/);
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => { data.entries.find(entry => entry.property === '--color-brand-primary').owner = ''; });
  await failsWith(f, /!important token declaration is not mapped/);
  f.write(css, f.read(css).replace(' !important', ''));
  await failsWith(f, /Missing owner or exit condition/);
});

test('a responsive PageHeader role override cannot bypass its top-level mapping', async t => {
  const f = fixture(t);
  const styles = 'frontend/src/design-system/styles.css';
  const original = f.read(styles);
  f.write(styles, `${original}\n@media (width < 500px) { .ds-page-header__title h1 { font-size: 18px; } }`);
  await failsWith(f, /at-rule scoped page-header declaration is not mapped/);
  f.write(styles, `${original}\n.ds-page-header__main h1 { font: 18px sans-serif; }`);
  await failsWith(f, /Unregistered CSS declaration.*font/);
  f.write(styles, `${original}\n.ds-page-header__title { & h1 { font-size: 18px; } }`);
  await failsWith(f, /at-rule scoped page-header declaration is not mapped/);
  f.write(styles, `${original}\n:is(.ds-page-header__title, .other) h1 { all: initial; }`);
  await failsWith(f, /Unregistered CSS declaration.*all/);
});

test('each DataTable density alias resolves to its JSON value', async t => {
  for (const density of ['comfortable', 'standard', 'compact']) {
    await t.test(density, async subtest => {
      const f = fixture(subtest);
      const styles = 'frontend/src/design-system/styles.css';
      f.write(styles, f.read(styles).replace(`--table-cell-padding-x: var(--table-density-${density}-cell-padding-x);`, '--table-cell-padding-x: 16px;'));
      await failsWith(f, /DataTable consumer expression drift/);
      const map = 'frontend/src/design-system/tokens/token-map.json';
      f.json(map, data => { data.consumerRules.find(rule => rule.token === `tableDensity.${density}.cellPaddingX`).expected = '16px'; });
      await failsWith(f, /DataTable consumer value drift/);
    });
  }
});

test('DataTable default override and terminal padding changes cannot bypass consumers', async t => {
  const f = fixture(t);
  const styles = 'frontend/src/design-system/styles.css';
  const original = f.read(styles);
  f.write(styles, `${original}\n.ds-table-density-default { --table-cell-padding-x: 16px; }`);
  await failsWith(f, /Unregistered DataTable consumer declaration/);
  f.write(styles, original.replace('padding: var(--table-cell-padding-y) var(--table-cell-padding-x);', 'padding: var(--space-4);'));
  await failsWith(f, /DataTable consumer expression drift/);
  f.write(styles, `${original}\n.ds-table td { padding-left: 16px; }`);
  await failsWith(f, /Unregistered DataTable consumer declaration/);
  f.write(styles, `${original}\n.ds-table td { padding-inline-start: 16px; }`);
  await failsWith(f, /Unregistered DataTable consumer declaration/);
  f.write(styles, `${original}\n@media (width < 500px) { .ds-table td { padding-inline: 4px; } }`);
  await failsWith(f, /at-rule scoped table-consumers declaration is not mapped/);
});

test('DataTable consumer registry rejects omissions, duplicates and missing owners', async t => {
  const f = fixture(t);
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => { data.consumerRules.pop(); });
  await failsWith(f, /Unregistered DataTable consumer declaration/);
  f.json(map, data => { data.consumerRules.push({ ...data.consumerRules[0] }); });
  await failsWith(f, /Duplicate DataTable consumer mapping/);
  f.json(map, data => { data.consumerRules[0].owner = ''; });
  await failsWith(f, /Incomplete DataTable consumer mapping/);
});

test('CSS-only values are frozen, require a reason, and cannot be unregistered', async t => {
  const f = fixture(t);
  const css = 'frontend/src/design-system/tokens/tokens.css';
  f.write(css, f.read(css).replace('color-scheme: light', 'color-scheme: dark'));
  await failsWith(f, /CSS-only drift/);
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => { data.entries.find(entry => entry.property === 'color-scheme').reason = ''; });
  await failsWith(f, /Missing reason/);
  f.json(map, data => { data.entries = data.entries.filter(entry => !(entry.selector === ':root' && entry.property === 'color-scheme')); });
  await failsWith(f, /Unregistered CSS declaration/);
});

test('alias cycles, duplicate declarations and missing mappings fail closed', async t => {
  const f = fixture(t);
  const css = 'frontend/src/design-system/tokens/tokens.css';
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.write(css, f.read(css).replace('--status-active-fg: var(--color-status-active-fg)', '--status-active-fg: var(--status-active-fg)'));
  f.json(map, data => { data.entries.find(entry => entry.property === '--status-active-fg').expected = 'var(--status-active-fg)'; });
  await failsWith(f, /CSS variable cycle/);
  f.write(css, `${f.read(css)}\n:root { --color-brand-primary: #315577; }`);
  await failsWith(f, /duplicate declaration/);
  f.write(css, f.read(css).replace('\n:root { --color-brand-primary: #315577; }', ''));
  const before = f.read(css);
  f.write(css, before.replace('--color-brand-primary: #315577;', ''));
  await failsWith(f, /Missing CSS declaration/);
  f.write(css, before);
  f.json(map, data => { data.entries = data.entries.filter(entry => entry.property !== '--color-brand-primary'); });
  await failsWith(f, /Unregistered CSS declaration/);
});

test('JSON-only leaves are frozen and may appear only once', async t => {
  const f = fixture(t);
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => {
    const entry = data.jsonOnly.find(item => item.token === 'color.interaction.selected');
    entry.expected = '#000000';
    data.jsonOnly.push({ ...entry });
  });
  await failsWith(f, /JSON-only drift/);
  await failsWith(f, /Duplicate JSON-only mapping/);
});

test('PageHeader and overlay derived roles resolve to JSON, and unknown variables fail', async t => {
  const f = fixture(t);
  for (const file of ['frontend/src/design-system/tokens/tokens.json', 'docs/design/tokens.json']) {
    f.json(file, data => { data.typography.role.pageTitle.fontSize = '24px'; });
  }
  await failsWith(f, /Derived or alias value drift.*font-size/);
  for (const file of ['frontend/src/design-system/tokens/tokens.json', 'docs/design/tokens.json']) {
    f.json(file, data => { data.typography.role.pageTitle.fontSize = '22px'; });
  }
  const css = 'frontend/src/design-system/tokens/tokens.css';
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.write(css, f.read(css).replace('color-mix(in srgb, var(--color-text-primary) 16%, transparent)', 'color-mix(in srgb, var(--color-text-secondary) 16%, transparent)'));
  f.json(map, data => { data.entries.find(entry => entry.property === '--color-scroll-edge-shadow').expected = 'color-mix(in srgb, var(--color-text-secondary) 16%, transparent)'; });
  await failsWith(f, /Derived or alias value drift.*scroll-edge-shadow/);
  f.write(css, f.read(css).replace('var(--color-text-secondary) 16%', 'var(--unregistered-variable) 16%'));
  f.json(map, data => { data.entries.find(entry => entry.property === '--color-scroll-edge-shadow').expected = 'color-mix(in srgb, var(--unregistered-variable) 16%, transparent)'; });
  await failsWith(f, /unknown CSS variable --unregistered-variable/);
});

test('duplicate mapping entries and unknown kinds fail', async t => {
  const f = fixture(t);
  const map = 'frontend/src/design-system/tokens/token-map.json';
  f.json(map, data => {
    data.entries.push({ ...data.entries[0] });
    data.entries[1].kind = 'unreviewed';
  });
  await failsWith(f, /Duplicate CSS mapping/);
  await failsWith(f, /Unknown mapping kind/);
});
