import { expect, it, vi } from 'vitest';
import { createSalesApprovalApi } from './client.js';

it('uses the bound applicant and stable uuid, and separates image and attachment uploads', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 0, tenant_access_token: 'private-token' }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { code: 'IMAGE-CODE' } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { code: 'FILE-CODE' } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { instance_code: 'INSTANCE' } }));
  const api = createSalesApprovalApi('cli_example', 'private-secret', 'APPROVAL', fetcher);
  await api.upload('image.png', Buffer.from('image'), 'image', 'image/png');
  await api.upload('sales.pdf', Buffer.from('pdf'), 'attachment', 'application/pdf');
  expect((fetcher.mock.calls[1]![1]!.body as FormData).get('type')).toBe('image');
  expect((fetcher.mock.calls[2]![1]!.body as FormData).get('type')).toBe('attachment');
  expect(await api.create('bound-user', 'stable-uuid', [{ id: 'desc', type: 'textarea', value: '销售说明' }])).toBe('INSTANCE');
  expect(JSON.parse(fetcher.mock.calls[3]![1]!.body as string)).toMatchObject({ approval_code: 'APPROVAL', user_id: 'bound-user', uuid: 'stable-uuid' });
  expect(typeof JSON.parse(fetcher.mock.calls[3]![1]!.body as string).form).toBe('string');
});
it('reports missing application permission without leaking upstream messages or credentials', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ code: 0, tenant_access_token: 'private-token' })).mockResolvedValueOnce(Response.json({ code: 99991672, msg: 'unsafe-upstream-message private-token' }));
  const api = createSalesApprovalApi('cli_example', 'private-secret', 'APPROVAL', fetcher);
  await expect(api.definition()).rejects.toMatchObject({ code: 'FEISHU_APPROVAL_PERMISSION_REQUIRED' });
});
it('does not retry instance creation automatically after an ambiguous network failure', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ code: 0, tenant_access_token: 'private-token' })).mockRejectedValueOnce(new Error('private upstream transport detail'));
  const api = createSalesApprovalApi('cli_example', 'private-secret', 'APPROVAL', fetcher);
  await expect(api.create('user', 'uuid', [])).rejects.toMatchObject({ code: 'FEISHU_APPROVAL_UNREACHABLE' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
