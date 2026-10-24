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

test('keeps third-party icons inside the shared catalog across imports, re-exports and dynamic imports', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/icons/icons.tsx': "import { GearIcon } from '@phosphor-icons/react/dist/csr/Gear';",
    'frontend/src/design-system/primitives/StatusBadge/Component.tsx': "import { Gear } from '../../icons';",
    'frontend/src/features/orders/Page.tsx': "import { Icons } from '@ds'; export const Page = () => <Icons.Settings />;"
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual((await scanUiContract({ root })).violations, []);
  await writeFile(path.join(root, 'frontend/src/features/orders/Page.tsx'), "import { X } from 'lucide-react'; export { Gear } from '@phosphor-icons/react'; const icon = import('@phosphor-icons/react/dist/csr/Gear');");
  await writeFile(path.join(root, 'frontend/src/design-system/primitives/StatusBadge/Component.tsx'), "const icons = require('@phosphor-icons/react');");
  const violations = (await scanUiContract({ root })).violations;
  assert.equal(violations.filter((v) => v.rule === 'private-icon-catalog').length, 4);
});

test('accepts feedback and overlay use through the public Design System seam', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/overlays/Portal.tsx': "createPortal(children, document.body);\n",
    'frontend/src/features/orders/Page.tsx':
      "import { acknowledgement, ConfirmDialog, DataTable, notification } from '@ds';\nexport const Page = () => <DataTable rows={[]} />;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects feature-owned section headers and heading-help replicas', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<><div className="orders__section-header"><h2>订单</h2></div><div className="ds-heading-with-help"><h3>明细</h3></div></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-owned-section-header',
    'feature-owned-section-header'
  ]);
});

test('rejects native scrollbar UI and feature-owned scrollbar overrides', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/styles.css': '.ds-scrollarea { scrollbar-width: thin; scrollbar-gutter: stable; }',
    'frontend/src/features/orders/Page.css': '.orders { scrollbar-color: transparent transparent; } .orders::-webkit-scrollbar { width: 6px; }'
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter(violation => violation.rule === 'native-scrollbar-ui').length, 4);
});

test('allows only shared native suppression for custom scrollbars', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/styles.css': '.ds-scrollarea { scrollbar-width: none; scrollbar-gutter: auto; } .ds-scrollarea::-webkit-scrollbar { display: none; width: 0; height: 0; }'
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual((await scanUiContract({ root })).violations, []);
});

test('rejects native controls styled as Design System primitives', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<><button className="ds-button">保存</button><input className="ds-input" /></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'native-design-system-class',
    'native-design-system-class',
    'native-form-control'
  ]);
});

test('rejects every business-native form control except a semantic hidden input', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<><input type="hidden" name="cursor" value="next" /><input type="file" /><input type="checkbox" /><select><option>全部</option></select><textarea /></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'native-form-control',
    'native-form-control',
    'native-form-control',
    'native-form-control'
  ]);
});

test('rejects a hidden input when a following spread can restore a visible type', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<><input type="hidden" {...props} /><input {...props} type="hidden" /></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter((violation) => violation.rule === 'native-form-control').length, 1);
});

test('rejects const aliases for native form tags while leaving dynamic component tags to type checking', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "const Native = 'input'; const Dynamic = getTag(); export const Page = () => <><Native type=\"file\" /><Dynamic type=\"file\" /></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['native-form-control']);
});

test('rejects file and checkbox types passed to public Input through direct, alias and namespace imports', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { Input, Input as TextInput } from '@ds'; import * as DS from '@ds'; export const Page = () => <><Input type=\"file\" /><TextInput type={'checkbox'} /><DS.Input type=\"file\" /><DS.Input type=\"checkbox\" /></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter((violation) => violation.rule === 'design-system-input-native-type').length, 4);
});

test('allows ordinary Input types and leaves unrequested specialized types outside this narrow rule', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { Input } from '@ds'; import * as DS from '@ds'; export const Page = () => <><Input type=\"text\" /><DS.Input type=\"radio\" /><DS.Input type=\"range\" /><DS.Input type=\"color\" /></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  assert.deepEqual((await scanUiContract({ root })).violations, []);
});

test('rejects generic page-local operation results rendered through FeedbackNotice', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      "import { FeedbackNotice } from '@ds';\nexport const Page = ({ message }) => message ? <FeedbackNotice tone=\"info\">{message}</FeedbackNotice> : null;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['page-local-operation-feedback']);
});

test('rejects native DS replicas with variants, callbacks and conditional classes without legacy exemptions', async (t) => {
  const root = await fixture({
    'frontend/src/features/core/CorePages.tsx': `<><button onClick={() => save()} className="ds-button ds-button--primary">保存</button><textarea className={'ds-input ds-scrollarea'} /><input className={invalid ? 'ds-input invalid' : 'ds-input'} /><button className="ds-chip">筛选</button></>`
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter((v) => v.rule === 'native-design-system-class').length, 4);
  assert.equal(result.trackedDebt.filter((v) => v.rule === 'native-design-system-class').length, 0);
});

test('requires shared Disclosure but permits implementation-owned native markup', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx': '<details><summary>详情</summary>内容</details>',
    'frontend/src/design-system/components/Disclosure/Component.tsx': '<details><summary>详情</summary></details>',
    'frontend/src/features/sales/Page.tsx': "import { Disclosure, Input } from '@ds'; export const Page = () => <Disclosure title='更多筛选'><Input /></Disclosure>;"
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((v) => v.rule), ['native-disclosure', 'native-disclosure']);
});

test('rejects domain-prefixed operation results rendered through FeedbackNotice', async (t) => {
  const root = await fixture({
    'frontend/src/features/inventory/Page.tsx':
      "import { FeedbackNotice } from '@ds';\nexport const Page = ({ inventoryMessage }) => inventoryMessage ? <FeedbackNotice tone=\"info\">{inventoryMessage}</FeedbackNotice> : null;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['page-local-operation-feedback']);
});

test('rejects inline success feedback and mixed saving/saved FeedbackNotice state', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice } from '@ds';\nexport const Page = ({ saveState }) => <><FeedbackNotice tone=\"success\">已保存</FeedbackNotice><FeedbackNotice>{saveState === 'saving' ? '正在保存' : saveState === 'saved' ? '已保存' : '等待修改'}</FeedbackNotice></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(
    result.violations.map((violation) => violation.rule).sort(),
    ['inline-success-feedback', 'mixed-operation-feedback-state']
  );
});

test('rejects FeedbackNotice success and loading states through aliases, namespaces and expression values', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice as Notice } from '@ds'; import * as DS from '@ds'; export const Page = ({ working }) => <><Notice tone={'success'}>{'已保存'}</Notice><DS.FeedbackNotice tone={working ? 'loading' : 'info'}>同步状态</DS.FeedbackNotice></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'inline-success-feedback',
    'inline-loading-feedback'
  ]);
});

test('rejects self-closing FeedbackNotice success and loading states through public aliases', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice as Notice } from '@ds'; import * as DS from '@ds'; export const Page = ({ working }) => <><Notice tone=\"success\" /><DS.FeedbackNotice tone={working ? 'loading' : 'info'} /></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'inline-success-feedback',
    'inline-loading-feedback'
  ]);
});

test('rejects FeedbackNotice operation progress even when JSX props bypass TypeScript types', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice } from '@ds'; export const Page = () => <FeedbackNotice progress={0.5} tone=\"info\">正在同步</FeedbackNotice>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule).sort(), [
    'feedback-notice-progress',
    'inline-loading-feedback'
  ]);
});

test('rejects full success results in FeedbackNotice titles and nested visible content', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice } from '@ds'; export const Page = () => <><FeedbackNotice title=\"保存成功\"><span>请继续维护订单。</span></FeedbackNotice><FeedbackNotice tone=\"info\"><span>订单已保存</span></FeedbackNotice></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter((violation) => violation.rule === 'inline-success-feedback').length, 2);
});

test('allows FeedbackNotice copy that explains a lasting business consequence after a saved version', async (t) => {
  const root = await fixture({
    'frontend/src/features/integration/Page.tsx':
      "import { FeedbackNotice } from '@ds'; export const Page = () => <FeedbackNotice title=\"覆盖历史版本\" tone=\"warning\"><span>已保存的版本将被覆盖，请确认后继续。</span></FeedbackNotice>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  assert.deepEqual((await scanUiContract({ root })).violations, []);
});

test('accepts specifically named persistent conditions in FeedbackNotice', async (t) => {
  const root = await fixture({
    'frontend/src/features/inventory/Page.tsx':
      "import { FeedbackNotice } from '@ds';\nexport const Page = ({ inventoryPersistentNotice, formValidationMessage }) => <><FeedbackNotice>{inventoryPersistentNotice}</FeedbackNotice><FeedbackNotice>{formValidationMessage}</FeedbackNotice></>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('allows a persistent recovery error through FeedbackNotice when it exposes an action', async (t) => {
  const root = await fixture({
    'frontend/src/features/inventory/Page.tsx':
      "import { FeedbackNotice } from '@ds'; export const Page = ({ sourceArchiveError, retry }) => <FeedbackNotice action={{ label: '重试', onClick: retry }} tone=\"error\">{sourceArchiveError}</FeedbackNotice>;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  assert.deepEqual((await scanUiContract({ root })).violations, []);
});

test('rejects explicit internal implementation copy without treating integration terminology as a banned keyword', async (t) => {
  const root = await fixture({
    'frontend/src/features/core/Page.tsx':
      '<><p>敏感字段还需通过对应页面和接口校验。</p><FeedbackNotice title="敏感信息仍需要页面和接口验证">请检查权限配置。</FeedbackNotice><p>此接入使用接口授权范围决定可读取的数据。</p></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter((violation) => violation.rule === 'internal-implementation-copy').length, 2);
});

test('rejects LoadingState and EmptyState descriptions that only repeat their titles', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<><LoadingState label="正在加载订单" description="正在加载订单" /><EmptyState title="暂无订单" description="暂无订单" /><EmptyState title="暂无订单" description="请调整筛选条件或先导入订单。" /></>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'redundant-state-description',
    'redundant-state-description'
  ]);
});

test('rejects summary copy that repeats the update label in its value and metadata', async (t) => {
  const root = await fixture({
    'frontend/src/features/sales/Page.tsx':
      'export const Page = () => <section><span>更新状态</span><strong>已更新至 2026-08-14</strong><small>最后更新时间 18:08 · 更新人 王娇娇</small></section>;\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), ['redundant-update-summary-copy']);
});

test('accepts independent update-status and updater fields without a repeated status value', async (t) => {
  const root = await fixture({
    'frontend/src/features/system/Page.tsx':
      'export const Page = () => <><section><span>更新状态</span><strong>同步完成</strong></section><section><span>更新人</span><strong>王娇娇</strong></section></>;\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('accepts update status and an independent updated-through value in separate summaries', async (t) => {
  const root = await fixture({
    'frontend/src/features/system/Page.tsx':
      'export const Page = () => <><section><span>更新状态</span><strong>同步完成</strong></section><section><span>同步范围</span><strong>已更新至 2026-08-14</strong></section></>;\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects page-local operation feedback even in a formerly allowed legacy file', async (t) => {
  const notices = Array.from(
    { length: 13 },
    (_, index) => `<FeedbackNotice>{inventory${index}Message}</FeedbackNotice>`
  ).join('\n');
  const root = await fixture({
    'frontend/src/features/core/CorePages.tsx': `import { FeedbackNotice } from '@ds';\nexport const Page = () => <>${notices}</>;\n`
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.equal(result.violations.length, 13);
  assert.equal(result.violations.every((violation) => violation.rule === 'page-local-operation-feedback'), true);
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
    ['design-system-deep-import', 'native-date-picker', 'native-date-picker', 'native-date-picker', 'native-date-picker', 'native-form-control', 'native-form-control']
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
    'feature-design-system-root-color-override',
    'native-form-control'
  ]);
});

test('rejects hard-coded colors and px font sizes in feature and business-component CSS', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --color-accent: #123456; --chart-map-3: #0891B2; --font-size-xs: 12px; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page { color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 20%, transparent); }\n' +
      '.orders-page__bar { background: #0891b2; }\n' +
      '.orders-page__hint { color: rgb(10, 20, 30); }\n' +
      '.orders-page__tag { font-size: var(--font-size-xs); }\n' +
      '.orders-page__badge { font-size: 10px; }\n',
    'frontend/src/business-components/Widget/styles.css':
      '.widget__legend { fill: hsl(200, 50%, 50%); }\n' +
      '.widget__legend-label { font-size: 12px; }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-hardcoded-color',
    'feature-raw-font-size',
    'feature-hardcoded-color',
    'feature-hardcoded-color',
    'feature-raw-font-size'
  ]);
});

test('rejects sub-12px Design System font sizes and token fallbacks', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/components/SmallLabel.css':
      '.ds-small-label { font-size: 11px; }\n' +
      '.ds-small-label--fallback { font-size: var(--font-size-xs, 10px); }\n' +
      '.ds-small-label--custom { --badge-font-size: 11px; }\n' +
      '.ds-small-label--valid { font-size: 12px; }\n',
    'frontend/src/design-system/tokens/tokens.css': ':root { --font-size-xs: 12px; }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const violations = (await scanUiContract({ root })).violations;
  assert.deepEqual(violations.map((violation) => violation.rule), [
    'design-system-font-size-minimum',
    'design-system-font-size-minimum',
    'design-system-font-size-minimum'
  ]);
});

test('checks numeric chart and inline-style fontSize without scanning business data or tests', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Chart.tsx':
      "import { EChart } from '@ds';\n" +
      "const option = { series: [{ label: { fontSize: 10 } }, { label: { fontSize: 12 } }] };\n" +
      "export const Chart = () => <><EChart option={option} /><span style={{ fontSize: 11 }}>标签</span><span style={{ fontSize: 12 }}>标签</span></>;\n",
    'frontend/src/features/orders/Payload.ts':
      'export const payload = { fontSize: 10, label: { fontSize: 10 } };\n',
    'frontend/src/features/orders/Chart.test.tsx':
      "import { EChart } from '@ds'; const fixture = { label: { fontSize: 8 } };\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const violations = (await scanUiContract({ root })).violations;
  assert.deepEqual(violations.map((violation) => [violation.file, violation.rule]), [
    ['frontend/src/features/orders/Chart.tsx', 'visual-font-size-minimum'],
    ['frontend/src/features/orders/Chart.tsx', 'visual-font-size-minimum']
  ]);
});

test('rejects hard-coded motion timing outside reduced-motion blocks', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --motion-duration-base: 160ms; --motion-easing-standard: ease; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page__bar { transition: width var(--motion-duration-base) var(--motion-easing-standard); }\n' +
      '.orders-page__chip { transition: opacity 180ms ease; }\n' +
      '.orders-page__card { animation: enter 0.2s cubic-bezier(0.2, 0, 0, 1); }\n' +
      '@media (prefers-reduced-motion: reduce) { .orders-page * { transition-duration: 0.01ms !important; } }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-motion-literal',
    'feature-motion-literal'
  ]);
});

test('rejects off-scale z-index values while allowing local single-digit stacking', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --z-raised: 10; --z-tooltip: 1400; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page__sticky { z-index: 2; }\n' +
      '.orders-page__hint { z-index: var(--z-tooltip); }\n' +
      '.orders-page__popover { z-index: var(--z-raised); }\n' +
      '.orders-page__overlay { z-index: 1400; }\n' +
      '.orders-page__fallback { z-index: var(--z-tooltip, 1400); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-z-index-scale',
    'feature-z-index-scale'
  ]);
});

test('rejects feature overrides of app shell layout and root-level Design System class selectors', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --space-4: 12px; }\n',
    'frontend/src/features/orders/Page.css':
      'body:has(.orders-page) .ds-app-shell { grid-template-columns: 1fr; }\n' +
      'body:has(.orders-page) .ds-sidebar { display: none; }\n' +
      '.orders-page .ds-app-content { padding: var(--space-4); }\n' +
      '.orders-page .ds-button { justify-content: center; }\n',
    'frontend/src/business-components/Widget/styles.css':
      '.ds-widget-frame { display: block; }\n' +
      '.widget .ds-input { width: 100%; }\n' +
      '.widget :is(.ds-select, .ds-datepicker) { width: 100%; }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-unscoped-design-system-class',
    'feature-shell-layout-override',
    'feature-shell-layout-override',
    'feature-shell-layout-override'
  ]);
});

test('rejects feature-owned navigation item buttons so alignment stays in the Design System', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<button aria-pressed={selected} className="orders-page__catalog-nav-item" type="button">订单资料</button>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-owned-navigation-item'
  ]);
});

test('rejects feature buttons that encode a mutually exclusive mode through primary and secondary variants', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<Button variant={mode === "month" ? "primary" : "secondary"}>按月份</Button>\n' +
      '<Button variant={mode === "date" ? "primary" : "secondary"}>精确日期</Button>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-button-mode-switch'
  ]);
});

test('allows one action button to change emphasis without treating it as a paired mode switch', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx':
      '<Button variant={ready ? "primary" : "secondary"}>提交</Button>\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations, []);
});

test('rejects feature overrides of Design System rounded geometry', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/tokens/tokens.css': ':root { --radius-pill: 999px; }\n',
    'frontend/src/features/orders/Page.css':
      '.orders-page .ds-segmented-control__item { border-radius: var(--radius-pill); }\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map((violation) => violation.rule), [
    'feature-design-system-radius-override'
  ]);
});


test('keeps field label hierarchy in the shared component while allowing field container sizing', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/styles.css': '.ds-field > label { font-size: 12px; }',
    'frontend/src/features/orders/Page.css': '.orders > .ds-field { max-width: 100%; }',
    'frontend/src/business-components/Editor.css': '.editor .ds-field > label { font-size: var(--font-size-sm, 12px); order: 2; }'
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await scanUiContract({ root });
  assert.deepEqual(result.violations.map(item => item.rule), ['feature-field-label-override']);
});

test('rejects native field wrappers, including aliased and nested shared controls', async (t) => {
  const root = await fixture({
    'frontend/src/features/orders/Page.tsx': `import { Input as TextInput } from '@ds'; import * as DS from '@ds';
      export const Page = () => <><label>姓名<span><TextInput /></span></label><label>日期<DS.DatePicker /></label><FormField label="员工"><Select /></FormField></>`
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal((await scanUiContract({ root })).violations.filter(v => v.rule === 'feature-owned-field-wrapper').length, 2);
});

test('rejects old field wrappers even if a legacy allowance file is supplied', async (t) => {
  const file = 'frontend/src/features/orders/Page.tsx';
  const original = 'export function Page() { return <label>姓名<Input /></label>; }';
  const root = await fixture({ [file]: original, 'scripts/ui-field-legacy-baseline.json': JSON.stringify({ [file]: ['legacy'] }) });
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await scanUiContract({ root });
  assert.equal(result.violations.filter(v => v.rule === 'feature-owned-field-wrapper').length, 1);
  assert.equal(result.trackedDebt.length, 0);
  await writeFile(path.join(root, file), '<FormField label="姓名"><Input /></FormField>');
  assert.deepEqual((await scanUiContract({ root })).violations, []);
});
