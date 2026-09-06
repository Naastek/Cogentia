import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('AI business analysis API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup(options: Parameters<typeof createApp>[0] = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-ai-analysis-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'database')), ...options });
    apps.push(app);
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    return { app, token: login.body.data.token as string };
  }

  async function activateAndLogin(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, nextPassword: string) {
    const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: 'Demo123!' }).expect(200);
    await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial.body.data.token}`).send({
      currentPassword: 'Demo123!', newPassword: nextPassword
    }).expect(200);
    const login = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
    return login.body.data.token as string;
  }

  it('reports disabled configuration without exposing provider details and fails closed', async () => {
    const { app, token } = await setup({
      aiAnalysisConfig: { apiKey: '', baseUrl: 'https://ai.example.test/v1', model: 'private-model', timeoutMs: 1_000 }
    });
    const status = await request(app).get('/api/ai/status').set('Authorization', `Bearer ${token}`).expect(200);
    expect(status.body.data).toEqual({ enabled: false, model: null });
    const analysis = await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'workbench', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }).expect(503);
    expect(analysis.body.error).toMatchObject({ code: 'AI_NOT_CONFIGURED' });
    expect(JSON.stringify(analysis.body)).not.toContain('private-model');
  });

  it.each(['analysis-model', 'gpt-6-astra'])('sends only aggregate context to %s and returns validated analysis', async (model) => {
    const aiFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer secret-ai-key');
      const requestBody = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
      expect(_url).toBe('https://ai.example.test/v1/chat/completions');
      expect(requestBody).toEqual({ model, messages: expect.any(Array), response_format: { type: 'json_object' } });
      expect(requestBody.messages.some((message) => message.content.includes('当前聚合数据'))).toBe(true);
      expect(JSON.stringify(requestBody)).not.toContain('secret-ai-key');
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          summary: '当前周期暂无出库数据，建议先确认数据是否已导入。',
          highlights: [{ title: '数据为空', finding: '已确认出库量为 0。', tone: 'warning', evidence: ['出库量 0 件'] }],
          suggestedQuestions: ['最近一次数据导入是什么时候？']
        }) } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const { app, token } = await setup({
      aiAnalysisConfig: { apiKey: 'secret-ai-key', baseUrl: 'https://ai.example.test/v1', model, timeoutMs: 1_000 },
      aiFetch: aiFetch as typeof fetch
    });
    const response = await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'sales', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }).expect(200);
    expect(response.body.data).toMatchObject({
      summary: '当前周期暂无出库数据，建议先确认数据是否已导入。',
      model,
      period: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    });
    expect(JSON.stringify(response.body)).not.toContain('secret-ai-key');
    expect(aiFetch).toHaveBeenCalledOnce();
  });

  it('rejects oversized questions before contacting the provider', async () => {
    const aiFetch = vi.fn();
    const { app, token } = await setup({
      aiAnalysisConfig: { apiKey: 'secret-ai-key', baseUrl: 'https://ai.example.test/v1', model: 'analysis-model', timeoutMs: 1_000 },
      aiFetch: aiFetch as typeof fetch
    });
    const response = await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'sales', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }, question: '问'.repeat(501)
    }).expect(422);
    expect(response.body.error.code).toBe('AI_QUESTION_TOO_LONG');
    expect(aiFetch).not.toHaveBeenCalled();
  });

  it('projects only formal sales data for a sales-only user', async () => {
    let providerPayload = '';
    const aiFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      providerPayload = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: '正式销售数据概览。', highlights: [], suggestedQuestions: []
      }) } }] }), { status: 200 });
    });
    const { app } = await setup({
      aiAnalysisConfig: { apiKey: 'secret-ai-key', baseUrl: 'https://ai.example.test/v1', model: 'analysis-model', timeoutMs: 1_000 },
      aiFetch: aiFetch as typeof fetch
    });
    const token = await activateAndLogin(app, 'chenbinghong', 'SalesOnly123!');
    await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'workbench', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }).expect(200);
    expect(providerPayload).toContain('formalSales');
    expect(providerPayload).toContain('importedSalesAmounts');
    expect(providerPayload).not.toContain('"outbound"');
    expect(providerPayload).not.toContain('topRegions');
  });

  it('projects only outbound aggregates for an outbound-only user', async () => {
    let providerPayload = '';
    const aiFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      providerPayload = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: '出库数据概览。', highlights: [], suggestedQuestions: []
      }) } }] }), { status: 200 });
    });
    const { app } = await setup({
      aiAnalysisConfig: { apiKey: 'secret-ai-key', baseUrl: 'https://ai.example.test/v1', model: 'analysis-model', timeoutMs: 1_000 },
      aiFetch: aiFetch as typeof fetch
    });
    const token = await activateAndLogin(app, 'liuxiaoyang', 'OutboundOnly123!');
    await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'sales', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }).expect(200);
    expect(providerPayload).toContain('\\"outbound\\"');
    expect(providerPayload).not.toContain('formalSales');
    expect(providerPayload).not.toContain('importedSalesAmounts');
  });

  it('rejects users without an eligible data permission before contacting the provider', async () => {
    const aiFetch = vi.fn();
    const { app } = await setup({
      aiAnalysisConfig: { apiKey: 'secret-ai-key', baseUrl: 'https://ai.example.test/v1', model: 'analysis-model', timeoutMs: 1_000 },
      aiFetch: aiFetch as typeof fetch
    });
    const token = await activateAndLogin(app, 'huangshimin', 'NoDataPermission123!');
    await request(app).post('/api/ai/analyze').set('Authorization', `Bearer ${token}`).send({
      surface: 'workbench', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }).expect(403);
    expect(aiFetch).not.toHaveBeenCalled();
  });
});
