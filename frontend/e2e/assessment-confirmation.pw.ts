import { expect, test, type Page } from '@playwright/test';

const apiBaseUrl = process.env.COGENTIA_E2E_API_BASE_URL;
if (!apiBaseUrl) throw new Error('Playwright did not provide the isolated API base URL.');

const employee = {
  id: 'E2E-ASSESSMENT-EMPLOYEE', loginAccount: 'assessment-employee', name: '本地验收员工',
  roleId: 'assessment_employee', roleLabel: '员工', permissions: ['assessment.view'],
  passwordSet: true, passwordResetRequired: false
};
const humanResources = {
  id: 'E2E-ASSESSMENT-HR', loginAccount: 'assessment-hr', name: '本地验收人事',
  roleId: 'human_resources', roleLabel: '人事', permissions: ['assessment.view', 'assessment.viewAll'],
  passwordSet: true, passwordResetRequired: false
};

type ArchiveStatus = 'unarchived' | 'archived';

function documentRow(status: ArchiveStatus, version: number | null, canArchive: boolean, canRefresh: boolean, canExport = status === 'archived') {
  return {
    id: 'E2E-ASSESSMENT-1', employeeId: 'E2E-EMPLOYEE-1', employeeName: '本地验收员工', month: '2026-09',
    department: '示例部门', position: '示例岗位', scopes: ['self'], reportDepth: 0, reportPath: [],
    status: 'ready', score: 115, qualified: true, updatedAt: '2026-09-29T05:01:00.000Z',
    archiveVersion: version, canExport,
    archive: {
      status, version, archivedAt: version ? '2026-09-29T05:52:00.000Z' : null,
      canArchive, canRefresh, contentVersion: status === 'archived' ? 'content-v1' : 'content-v2'
    }
  };
}

function documentDetail(status: ArchiveStatus, version: number | null, canArchive: boolean, canRefresh: boolean, selectedVersion?: number, canExport?: boolean) {
  const row = documentRow(status, version, canArchive, canRefresh, canExport);
  return {
    ...row, employeeNo: 'LOCAL-1', hireDate: null, sourceUpdatedAt: row.updatedAt,
    previewHtml: selectedVersion || (status === 'archived' && version)
      ? `<main><h1>本地验收考核 V${selectedVersion ?? version}</h1></main>`
      : '<main><h1>本地验收考核当前内容</h1></main>',
    archives: version ? [{ version, archivedAt: '2026-09-29T05:52:00.000Z', archivedBy: 'E2E-ASSESSMENT-EMPLOYEE' }] : [],
    selectedArchiveVersion: selectedVersion ?? null
  };
}

async function loginAndOpen(page: Page, account: typeof employee) {
  await page.goto('/');
  await page.getByLabel('登录账号').fill(account.loginAccount);
  await page.getByLabel('密码').fill('local-canary-password');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/assessment/documents' } })));
}

test('employee archives the current month as V1 without confirmation or a deadline', async ({ page }) => {
  let archiveStatus: ArchiveStatus = 'unarchived';
  let archiveVersion: number | null = null;
  let archiveRequestBody: unknown;

  await page.route(`${apiBaseUrl}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const selectedVersion = url.searchParams.get('archiveVersion');
    let data: unknown = null;
    if (url.pathname === '/api/auth/login') data = { token: 'e2e-assessment-token', user: employee };
    else if (url.pathname === '/api/auth/me') data = employee;
    else if (url.pathname === '/api/capabilities') data = { futureWriteApis: false, integrationWrites: false };
    else if (url.pathname === '/api/assessment/documents') data = [documentRow(archiveStatus, archiveVersion, archiveStatus === 'unarchived', false)];
    else if (url.pathname === '/api/assessment/documents/E2E-ASSESSMENT-1' && request.method() === 'GET') {
      data = documentDetail(archiveStatus, archiveVersion, archiveStatus === 'unarchived', false, selectedVersion ? Number(selectedVersion) : undefined);
    } else if (url.pathname === '/api/assessment/documents/E2E-ASSESSMENT-1/archive' && request.method() === 'POST') {
      archiveRequestBody = request.postDataJSON();
      archiveStatus = 'archived';
      archiveVersion = 1;
      data = { html: '<main><h1>本地验收考核 V1</h1></main>', fileName: 'assessment-v1.html', version: 1 };
    }
    await route.fulfill({ status: data === null ? 404 : 200, contentType: 'application/json', body: JSON.stringify({ data }) });
  });

  await loginAndOpen(page, employee);
  await expect(page.getByRole('button', { name: '归档并打印' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '选择归档版本' })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('待确认', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('main').getByText(/确认截止/)).toHaveCount(0);

  await page.getByRole('button', { name: '归档并打印' }).click();
  await expect.poll(() => archiveRequestBody).toEqual({ expectedVersion: 'content-v2' });
  const archiveVersionPicker = page.getByRole('combobox', { name: '选择归档版本' });
  await expect(archiveVersionPicker).toContainText('V1');
  await expect(page.getByRole('button', { name: '归档并打印' })).toBeVisible();
  await expect(page.getByTitle('本地验收员工 · 2026-09 月度绩效考核表')).toHaveAttribute('srcdoc', /本地验收考核 V1/);

  await archiveVersionPicker.click();
  await expect(page.getByRole('option', { name: '当前归档 · V1' })).toHaveCount(1);
  await expect(page.getByRole('option', { name: /^V1 ·/ })).toHaveCount(0);
});

test('HR refreshes only an archived employee month and cannot archive or print for that employee', async ({ page }) => {
  let archiveStatus: ArchiveStatus = 'archived';
  let refreshRequestBody: unknown;

  await page.route(`${apiBaseUrl}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const selectedVersion = url.searchParams.get('archiveVersion');
    let data: unknown = null;
    if (url.pathname === '/api/auth/login') data = { token: 'e2e-assessment-hr-token', user: humanResources };
    else if (url.pathname === '/api/auth/me') data = humanResources;
    else if (url.pathname === '/api/capabilities') data = { futureWriteApis: false, integrationWrites: false };
    else if (url.pathname === '/api/assessment/documents') data = [{ ...documentRow(archiveStatus, 1, false, archiveStatus === 'archived', false), scopes: ['all'] }];
    else if (url.pathname === '/api/assessment/documents/E2E-ASSESSMENT-1' && request.method() === 'GET') {
      data = { ...documentDetail(archiveStatus, 1, false, archiveStatus === 'archived', selectedVersion ? Number(selectedVersion) : undefined, false), scopes: ['all'] };
    } else if (url.pathname === '/api/assessment/documents/E2E-ASSESSMENT-1/refresh' && request.method() === 'POST') {
      refreshRequestBody = request.postDataJSON();
      archiveStatus = 'unarchived';
      data = { ...documentDetail(archiveStatus, 1, false, false, undefined, false), scopes: ['all'] };
    }
    await route.fulfill({ status: data === null ? 404 : 200, contentType: 'application/json', body: JSON.stringify({ data }) });
  });

  await loginAndOpen(page, humanResources);
  await expect(page.getByRole('button', { name: '拉取该月份飞书数据' })).toBeVisible();
  await expect(page.getByRole('button', { name: '归档并打印' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '打印该版本' })).toHaveCount(0);

  await page.getByRole('button', { name: '拉取该月份飞书数据' }).click();
  await page.getByRole('dialog', { name: '重新拉取该月份' }).getByRole('button', { name: '拉取该月份飞书数据' }).click();
  await expect.poll(() => refreshRequestBody).toEqual({ expectedVersion: 'content-v1' });
  await expect(page.getByRole('button', { name: '拉取该月份飞书数据' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '归档并打印' })).toHaveCount(0);

  const archiveVersionPicker = page.getByRole('combobox', { name: '选择归档版本' });
  await archiveVersionPicker.click();
  await page.getByRole('option', { name: /^V1 ·/ }).click();
  await expect(page.getByTitle('本地验收员工 · 2026-09 月度绩效考核表')).toHaveAttribute('srcdoc', /本地验收考核 V1/);
});
