import { expect, test } from '@playwright/test';

const password = 'local-canary-password';
const apiBaseUrl = process.env.COGENTIA_E2E_API_BASE_URL;
if (!apiBaseUrl) throw new Error('Playwright did not provide the isolated API base URL.');

async function login(page: import('@playwright/test').Page, loginAccount: string) {
  await page.goto('/');
  await page.getByLabel('登录账号').fill(loginAccount);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
}

test('isolated fixture is ready and its protected API rejects an anonymous request', async ({ request }) => {
  const health = await request.get(`${apiBaseUrl}/health`);
  await expect(health).toBeOK();
  await expect(health.json()).resolves.toMatchObject({ data: { status: 'ok', environment: 'e2e-fixture' } });

  const protectedResponse = await request.get(`${apiBaseUrl}/api/auth/me`);
  expect(protectedResponse.status()).toBe(401);
  await expect(protectedResponse.json()).resolves.toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
});

test('invalid credentials remain on the login boundary', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('登录账号').fill('operator');
  await page.getByLabel('密码').fill('wrong-password');
  await page.getByRole('button', { name: '登录' }).click();

  await expect(page.getByRole('alert')).toHaveText('登录账号或密码不正确，请重新输入。');
  await expect(page.getByRole('heading', { name: '登录 Cogentia' })).toBeVisible();
});

test('login drives the UI through the API into the account page', async ({ page }) => {
  await login(page, 'operator');

  await expect(page).toHaveURL(/\/account\/me$/);
  await expect(page.getByRole('heading', { name: '我的账号' })).toBeVisible();
  await expect(page.locator('#main-content').getByText('本地验收管理员')).toBeVisible();
});

test('initial-password dialog validates a new password before submission', async ({ page }) => {
  await login(page, 'reset-required');

  const resetDialog = page.getByRole('dialog', { name: '首次登录修改密码' });
  await expect(resetDialog).toBeVisible();
  await resetDialog.getByLabel('新密码', { exact: true }).fill('short');
  await resetDialog.getByLabel('确认新密码').fill('short');
  await resetDialog.getByRole('button', { name: '保存新密码' }).click();
  await expect(resetDialog.getByText('新密码至少需要 8 位。')).toBeVisible();
});

test('mocked restricted role renders the frontend permission boundary', async ({ page }) => {
  await login(page, 'readonly');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/products' } })));

  await expect(page.getByText('无权限查看')).toBeVisible();
  await expect(page.getByText('当前角色不能使用此功能，请联系系统管理员调整角色。')).toBeVisible();
});
