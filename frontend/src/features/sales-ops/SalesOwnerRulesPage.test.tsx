import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesOwnerRulesPage } from './SalesOwnerRulesPage';

const originalFetch = globalThis.fetch;

type TestRequest = {
  body?: unknown;
  method: string;
  url: string;
};

type SalesOwnerRuleFixture = {
  enabled: boolean;
  id: string;
  keyword: string;
  ownerUser: string;
  platform: string;
  priority: number;
  salesUnitCode: string;
  shop: string;
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function installRulesFetch(
  initialRules: SalesOwnerRuleFixture[],
  options: {
    createError?: string;
    patchError?: string;
  } = {}
) {
  const requests: TestRequest[] = [];
  let rules = [...initialRules];

  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ body, method, url });

    if (url.endsWith('/sales-owner-rules') && method === 'GET') {
      return jsonResponse({ data: rules });
    }

    if (url.endsWith('/sales-owner-rules') && method === 'POST') {
      if (options.createError) {
        return jsonResponse({ error: { code: 'CREATE_FAILED', message: options.createError } }, 500);
      }
      const created = {
        enabled: true,
        id: 'RULE-2',
        keyword: '',
        ownerUser: '',
        platform: '',
        priority: 0,
        salesUnitCode: '',
        shop: '',
        ...(body as Partial<SalesOwnerRuleFixture>)
      };
      rules = [created, ...rules];
      return jsonResponse({ data: created }, 201);
    }

    const patchMatch = url.match(/\/sales-owner-rules\/([^/]+)$/);
    if (patchMatch && method === 'PATCH') {
      if (options.patchError) {
        return jsonResponse({ error: { code: 'PATCH_FAILED', message: options.patchError } }, 500);
      }
      const ruleId = decodeURIComponent(patchMatch[1] ?? '');
      const updated = rules.map((rule) => (rule.id === ruleId ? { ...rule, ...(body as Partial<SalesOwnerRuleFixture>) } : rule));
      rules = updated;
      return jsonResponse({ data: updated.find((rule) => rule.id === ruleId) });
    }

    throw new Error(`Unexpected sales owner rules fetch: ${method} ${url}`);
  }) as typeof fetch;

  return { requests };
}

describe('SalesOwnerRulesPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('blocks users without sales rule management permission before fetching rules', () => {
    const { requests } = installRulesFetch([]);
    setRuntimePermissions([]);

    render(<SalesOwnerRulesPage />);

    expect(screen.getByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('sales.rule.manage')).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('loads rules, creates a rule, and toggles an existing rule', async () => {
    const { requests } = installRulesFetch([
      {
        enabled: true,
        id: 'RULE-1',
        keyword: '礼盒',
        ownerUser: 'U-SALES-01 / 林青',
        platform: '抖音',
        priority: 10,
        salesUnitCode: 'SU-GIFT-001',
        shop: '凝识旗舰店'
      }
    ]);
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    expect(await screen.findByRole('heading', { name: '销售负责人规则' })).toBeInTheDocument();
    for (const columnName of ['平台', '店铺', '销售单元', '关键词', '负责人', '启用状态']) {
      expect(screen.getByRole('columnheader', { name: columnName })).toBeInTheDocument();
    }
    expect(screen.getByRole('columnheader', { name: /^优先级/ })).toBeInTheDocument();
    expect(screen.getByText('SU-GIFT-001')).toBeInTheDocument();
    expect(screen.getByText('U-SALES-01 / 林青')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('规则平台'), { target: { value: '天猫' } });
    fireEvent.change(screen.getByLabelText('规则店铺'), { target: { value: '天猫官方店' } });
    fireEvent.change(screen.getByLabelText('销售单元编码'), { target: { value: 'SU-TM-002' } });
    fireEvent.change(screen.getByLabelText('匹配关键词'), { target: { value: '夏季套装' } });
    fireEvent.change(screen.getByLabelText('优先级'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'U-SALES-02 / 许岚' } });
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));

    await waitFor(() => {
      expect(screen.getByText('SU-TM-002')).toBeInTheDocument();
    });

    const createRequest = requests.find((request) => request.method === 'POST');
    expect(createRequest?.body).toEqual({
      enabled: true,
      keyword: '夏季套装',
      ownerUser: 'U-SALES-02 / 许岚',
      platform: '天猫',
      priority: 20,
      salesUnitCode: 'SU-TM-002',
      shop: '天猫官方店'
    });

    fireEvent.click(screen.getByText('SU-GIFT-001').closest('tr')!);
    fireEvent.click(screen.getByRole('button', { name: '停用规则 RULE-1' }));

    await waitFor(() => {
      expect(requests.find((request) => request.method === 'PATCH')?.body).toEqual({ enabled: false });
    });
    fireEvent.click(screen.getByText('SU-GIFT-001').closest('tr')!);
    fireEvent.click(await screen.findByRole('button', { name: '启用规则 RULE-1' }));

    await waitFor(() => {
      expect(requests.filter((request) => request.method === 'PATCH').at(-1)?.body).toEqual({ enabled: true });
    });
    fireEvent.click(screen.getByText('SU-GIFT-001').closest('tr')!);
    expect(await screen.findByRole('button', { name: '停用规则 RULE-1' })).toBeInTheDocument();
  });

  it('allows wildcard owner rules with only owner and numeric priority', async () => {
    const { requests } = installRulesFetch([]);
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    expect(await screen.findByRole('heading', { name: '销售负责人规则' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('优先级'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'U-SALES-99 / 默认负责人' } });
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));

    await waitFor(() => {
      expect(requests.find((request) => request.method === 'POST')?.body).toEqual({
        enabled: true,
        keyword: '',
        ownerUser: 'U-SALES-99 / 默认负责人',
        platform: '',
        priority: 5,
        salesUnitCode: '',
        shop: ''
      });
    });
    expect(screen.getByText('销售负责人规则已新增。')).toBeInTheDocument();
  });

  it('marks validation and create failures as danger feedback', async () => {
    const { requests } = installRulesFetch([], { createError: '后端拒绝创建规则' });
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    expect(await screen.findByRole('heading', { name: '销售负责人规则' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('负责人为必填项。')).toBeInTheDocument();
    expect(screen.getByLabelText('负责人')).toHaveFocus();
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('规则平台'), { target: { value: '天猫' } });
    fireEvent.change(screen.getByLabelText('规则店铺'), { target: { value: '天猫官方店' } });
    fireEvent.change(screen.getByLabelText('销售单元编码'), { target: { value: 'SU-TM-002' } });
    fireEvent.change(screen.getByLabelText('匹配关键词'), { target: { value: '夏季套装' } });
    fireEvent.change(screen.getByLabelText('优先级'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'U-SALES-02 / 许岚' } });
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));

    await waitFor(() => {
      const createAlert = screen.getByRole('alert');
      expect(createAlert).toHaveAttribute('data-tone', 'danger');
      expect(createAlert).toHaveTextContent('后端拒绝创建规则');
    });
  });

  it.each(['1.5', '-1'])('rejects invalid priority %s before creating a rule', async (priority) => {
    const { requests } = installRulesFetch([]);
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    expect(await screen.findByRole('heading', { name: '销售负责人规则' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('优先级'), { target: { value: priority } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'U-SALES-02 / 许岚' } });
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('优先级必须是非负整数。')).toBeInTheDocument();
    expect(screen.getByLabelText('优先级')).toHaveFocus();
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(0);
  });

  it('marks patch failures as danger feedback without flipping the row state', async () => {
    installRulesFetch(
      [
        {
          enabled: true,
          id: 'RULE-1',
          keyword: '礼盒',
          ownerUser: 'U-SALES-01 / 林青',
          platform: '抖音',
          priority: 10,
          salesUnitCode: 'SU-GIFT-001',
          shop: '凝识旗舰店'
        }
      ],
      { patchError: '后端拒绝更新规则' }
    );
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    expect(await screen.findByText('SU-GIFT-001')).toBeInTheDocument();
    fireEvent.click(screen.getByText('SU-GIFT-001').closest('tr')!);
    fireEvent.click(screen.getByRole('button', { name: '停用规则 RULE-1' }));

    await waitFor(() => {
      const patchAlert = screen.getByRole('alert');
      expect(patchAlert).toHaveAttribute('data-tone', 'danger');
      expect(patchAlert).toHaveTextContent('后端拒绝更新规则');
    });
    fireEvent.click(screen.getByText('SU-GIFT-001').closest('tr')!);
    expect(screen.getByRole('button', { name: '停用规则 RULE-1' })).toBeInTheDocument();
  });

  it('renders empty API fields as placeholders without undefined text', async () => {
    installRulesFetch([
      {
        enabled: false,
        id: 'RULE-EMPTY',
        keyword: '',
        ownerUser: '',
        platform: '',
        priority: 0,
        salesUnitCode: '',
        shop: ''
      }
    ]);
    setRuntimePermissions(['sales.rule.manage']);

    render(<SalesOwnerRulesPage />);

    await screen.findAllByText('—');
    fireEvent.click(screen.getAllByRole('row').at(-1)!);
    expect(screen.getByRole('button', { name: '启用规则 RULE-EMPTY' })).toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(5);
  });
});
