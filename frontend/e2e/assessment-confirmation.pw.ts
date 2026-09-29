import { expect, test } from '@playwright/test';

const apiBaseUrl = process.env.COGENTIA_E2E_API_BASE_URL;
if (!apiBaseUrl) throw new Error('Playwright did not provide the isolated API base URL.');

const employee = {
  id: 'E2E-ASSESSMENT-EMPLOYEE', loginAccount: 'assessment-employee', name: '本地验收员工',
  roleId: 'assessment_employee', roleLabel: '员工', permissions: ['assessment.view', 'assessment.export'],
  passwordSet: true, passwordResetRequired: false
};
const confirmation = {
  status: 'confirmed', deadline: '2026-10-10', version: 'current-v1',
  confirmedAt: '2026-09-29T05:52:00.000Z', confirmedVersion: 'current-v1',
  canConfirm: false, canExportConfirmed: true
};
const row = {
  id: 'E2E-ASSESSMENT-1', employeeId: 'E2E-EMPLOYEE-1', employeeName: '本地验收员工', month: '2026-09',
  department: '示例部门', position: '示例岗位', scopes: ['self'], reportDepth: 0, reportPath: [],
  status: 'ready', score: 115, qualified: true, updatedAt: '2026-09-29T05:01:00.000Z',
  archiveVersion: 3, canExport: true, confirmation
};

test('confirmed assessment shows a compact read-only status', async ({ page }) => {
  await page.route(`${apiBaseUrl}/api/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/auth/login' ? { token: 'e2e-assessment-token', user: employee }
      : path === '/api/auth/me' ? employee
        : path === '/api/capabilities' ? { futureWriteApis: false, integrationWrites: false }
          : path === '/api/assessment/documents' ? [row]
            : path === '/api/assessment/documents/E2E-ASSESSMENT-1' ? {
              ...row, employeeNo: 'LOCAL-1', hireDate: null, sourceUpdatedAt: row.updatedAt,
              previewHtml: '<main><h1>本地验收考核</h1></main>', confirmedPreviewHtml: null,
              confirmedScore: 115, readinessMessage: ''
            } : null;
    await route.fulfill({ status: data === null ? 404 : 200, contentType: 'application/json', body: JSON.stringify({ data }) });
  });

  await page.goto('/');
  await page.getByLabel('登录账号').fill(employee.loginAccount);
  await page.getByLabel('密码').fill('local-canary-password');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/assessment/documents' } })));

  const status = page.getByRole('region', { name: '员工确认' });
  await expect(status).toContainText('已确认');
  await expect(page.getByRole('region', { name: '选择考核文档' })).toContainText('确认截止：2026-10-10');
  await expect(page.getByRole('main').getByText('V3')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '归档并打印' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新列表' })).toHaveCount(0);
  await expect(page.locator('.ds-page-header__actions')).toContainText('最近同步');
  await expect(page.getByRole('main').getByText('总分', { exact: true })).toHaveCount(0);
  await expect(status.getByRole('button', { name: /确认.*考核/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '保存截止日期' })).toHaveCount(0);
  const pageBounds = await page.locator('.assessment-center').boundingBox();
  const filtersBounds = await page.getByRole('region', { name: '选择考核文档' }).boundingBox();
  expect(pageBounds).not.toBeNull();
  expect(filtersBounds).not.toBeNull();
  expect(Math.abs(filtersBounds!.width - pageBounds!.width)).toBeLessThan(1);

  if (process.env.COGENTIA_CAPTURE_ASSESSMENT_UI === 'YES') {
    await page.screenshot({ path: '../output/assessment-confirmation-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(status).toBeVisible();
    await page.screenshot({ path: '../output/assessment-confirmation-mobile.png', fullPage: true });
  }
});
