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
