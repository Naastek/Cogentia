import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scanUiContract } from './verify-ui-contract.mjs';

async function fixture(files) {
  const root = await mkdtemp(path.join(tmpdir(), 'cogentia-ui-contract-'));
  await mkdir(path.join(root, 'frontend/src'), { recursive: true });
  for (const [relativePath, source] of Object.entries(files)) {
    const absolutePath = path.join(root, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, source);
  }
  return root;
}

test('accepts feedback and overlay use through the public Design System seam', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/overlays/Portal.tsx': "createPortal(children, document.body);\n",
    'frontend/src/features/orders/Page.tsx':
      "import { ConfirmDialog, DataTable, notification } from '@ds';\nexport const Page = () => <DataTable rows={[]} />;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects native dialogs, feature portals, deep ToastStore imports and raw business tables', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { showToast } from '../../design-system/overlays/ToastStore';\ncreatePortal(<div />, document.body);\nwindow.prompt('reason');\nexport const Page = () => <table><tbody /></table>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(
    result.violations.map((violation) => violation.rule).sort(),
    ['feature-owned-portal', 'native-browser-dialog', 'page-local-table', 'toast-store-deep-import']
  );
});

test('rejects page-owned use of the low-level Design System Portal', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { Portal } from '@ds';\nexport const Page = () => <Portal><div role=\"dialog\" /></Portal>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['feature-owned-portal']);
});

test('rejects common raw unknown-error rendering paths', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "export const message = (error: unknown) => error instanceof Error ? error.message : '失败';\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['unsafe-error-message']);
});

test('rejects browser-native date pickers and Design System deep imports outside the module', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { DataTable } from '@ds/components';\nexport const Page = ({ kind, props }) => <><input type=\"month\" /><Input type=\"date\" /><input type={kind} /><Input {...props} /></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(
    result.violations.map((violation) => violation.rule).sort(),
    ['design-system-deep-import', 'native-date-picker', 'native-date-picker', 'native-date-picker', 'native-date-picker']
  );
});

test('allows semantic hidden inputs inside the Design System DatePicker implementation', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/primitives/DatePicker/Component.tsx':
      'export const HiddenValue = () => <input name="date" type="hidden" value="2026-07-30" />;\n',
    'frontend/src/features/orders/Page.tsx':
      "import { DatePicker } from '@ds';\nexport const Page = () => <DatePicker value=\"2026-07-30\" />;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects undeclared custom properties in production CSS', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.css': '.orders-page { color: var(--missing-color); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['undeclared-custom-property']);
});

test('accepts token and local custom-property declarations plus explicit fallbacks in production CSS', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --color-accent: #123456; --radius-md: 12px; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page { --local-surface: #ffffff; color: var(--color-accent); background: var(--local-surface); border-color: var(--inherited-border, currentColor); border-radius: var(--radius-md); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects hard-coded border radii in production CSS while allowing zero and radius tokens in shorthands', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --radius-sm: 8px; --radius-md: 12px; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page { border-radius: 0 var(--radius-md) var(--radius-md) 0; }\n.orders-page__rounded { border-radius: calc(var(--radius-md) / 2); }\n.orders-page__fallback { border-radius: var(--radius-md, var(--radius-sm)); }\n.orders-page__card { border-radius: max(var(--radius-md), 12px); }\n.orders-page__literal-fallback { border-radius: var(--radius-md, 12px); }\n.orders-page__logical-corner { border-start-start-radius: 10px; }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'raw-border-radius',
    'raw-border-radius',
    'raw-border-radius'
  ]);
});

test('rejects feature color rules that can leak into Design System text and icons', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --color-text-secondary: #555555; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page__summary span, .orders-page__actions svg { color: var(--color-text-secondary); }\n' +
      '.orders-page__summary > span, svg.orders-page__icon { color: var(--color-text-secondary); }\n' +
      '.orders-page .ds-button *, .orders-page :where(.ds-button span) { color: var(--color-text-secondary); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(
    result.violations.map((violation) => violation.rule),
    [
      'feature-descendant-color-leak',
      'feature-descendant-color-leak',
      'feature-design-system-color-override',
      'feature-design-system-color-override'
    ]
  );
});

test('rejects descendant colors on classes attached to FormField roots while allowing native labels', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --color-text-secondary: #555555; }\n',
    'frontend/src/features/orders/Page.tsx':
      '<FormField className="orders-page__field" error="失败" label="订单"><input /></FormField>\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page__field > span { color: var(--color-text-secondary); }\n' +
      '.orders-page :where(.orders-page__field) > span { color: var(--color-text-secondary); }\n' +
      'label.orders-page__field > span { color: var(--color-text-secondary); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-design-system-root-color-override',
    'feature-design-system-root-color-override'
  ]);
});
