import { SalesApprovalError } from './contract.js';

export interface SalesApprovalApi {
  definition(): Promise<unknown>;
  upload(name: string, content: Buffer, kind: 'attachment' | 'image', mime: string): Promise<string>;
  create(userId: string, uuid: string, form: unknown[]): Promise<string>;
  instance(instanceCode: string): Promise<Record<string, unknown>>;
}
export function createSalesApprovalApi(appId: string, appSecret: string, approvalCode: string, fetchImpl: typeof fetch = fetch): SalesApprovalApi {
  let cached: { token: string; expiresAt: number } | undefined;
  async function token() {
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const body = await request('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app_id: appId, app_secret: appSecret }) });
    if (typeof body.tenant_access_token !== 'string' || !body.tenant_access_token) throw new SalesApprovalError(502, 'FEISHU_AUTH_INVALID', '飞书应用认证失败，请联系管理员检查集成配置。');
    cached = { token: body.tenant_access_token, expiresAt: Date.now() + 60 * 60_000 };
    return cached.token;
  }
  async function request(url: string, init: RequestInit, authenticated = false) {
    try {
      const headers = new Headers(init.headers);
      if (authenticated) headers.set('Authorization', `Bearer ${await token()}`);
      const response = await fetchImpl(url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(60_000) });
      const body = await response.json() as Record<string, unknown>;
      if (!response.ok || body.code !== 0) {
        if ([99991672, 99991679].includes(Number(body.code)) || response.status === 403) throw new SalesApprovalError(503, 'FEISHU_APPROVAL_PERMISSION_REQUIRED', '飞书应用缺少审批权限，请管理员开通审批定义读取和原生审批实例写权限（approval:instance），或审批应用完整权限（approval:approval），并发布生效。');
        throw new SalesApprovalError(502, 'FEISHU_APPROVAL_REQUEST_FAILED', '飞书未能完成审批请求，请查看提交记录后重试。');
      }
      return body;
    } catch (error) {
      if (error instanceof SalesApprovalError) throw error;
      throw new SalesApprovalError(502, 'FEISHU_APPROVAL_UNREACHABLE', '飞书请求未取得有效响应，请先检查提交状态。');
    }
  }
  const data = (body: Record<string, unknown>) => {
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) throw new SalesApprovalError(502, 'FEISHU_APPROVAL_RESPONSE_INVALID', '飞书响应不完整，请先检查提交状态。');
    return body.data as Record<string, unknown>;
  };
  return {
    async definition() { return data(await request(`https://open.feishu.cn/open-apis/approval/v4/approvals/${encodeURIComponent(approvalCode)}`, {}, true)); },
    async upload(name, content, kind, mime) {
      const form = new FormData(); form.append('name', name); form.append('type', kind); form.append('content', new Blob([new Uint8Array(content)], { type: mime }), name);
      const result = data(await request('https://www.feishu.cn/approval/openapi/v2/file/upload', { method: 'POST', body: form }, true));
      if (typeof result.code !== 'string' || !result.code) throw new SalesApprovalError(502, 'FEISHU_UPLOAD_FAILED', '飞书未返回附件编号，请重试。');
      return result.code;
    },
    async create(userId, uuid, form) {
      const result = data(await request('https://open.feishu.cn/open-apis/approval/v4/instances?user_id_type=user_id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approval_code: approvalCode, user_id: userId, uuid, form: JSON.stringify(form) }) }, true));
      if (typeof result.instance_code !== 'string' || !result.instance_code) throw new SalesApprovalError(502, 'FEISHU_INSTANCE_UNKNOWN', '飞书未返回审批编号，请先检查提交状态。');
      return result.instance_code;
    },
    async instance(instanceCode) { return data(await request(`https://open.feishu.cn/open-apis/approval/v4/instances/${encodeURIComponent(instanceCode)}?user_id_type=user_id`, {}, true)); }
  };
}
