import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KpiCard } from '@ds';
import {
  AnalyticsPagePattern,
  ListPagePattern,
  ObjectDetailPagePattern,
  SettingsPagePattern,
  WorkflowPagePattern
} from '@ds/patterns';
import { buildTabsUrlStateProps } from '@lib/url-state';

describe('page patterns', () => {
  it('renders the list page pattern with tabs filters and table content', () => {
    window.history.replaceState({}, '', '/products?tab=all');

    const tabs = buildTabsUrlStateProps({
      active: 'all',
      allowedTabs: ['all', 'archived'] as const,
      fallback: 'all',
      setActive: vi.fn()
    });

    render(
      <ListPagePattern
        filters={{
          filters: [{ key: 'status', label: '状态', options: [{ label: '已生效', value: 'active' }], type: 'select' }],
          onChange: vi.fn(),
          quickSearch: true,
          value: {}
        }}
        header={{
          tabs: {
            ...tabs,
            items: [
              { key: 'all', label: '全部' },
              { key: 'archived', label: '已归档' }
            ]
          },
          title: '产品目录'
        }}
        summary={<div>共 1 条记录</div>}
        table={{
          columns: [{ key: 'name', title: '名称' }],
          rowKey: 'id',
          rows: [{ id: '1', name: '鹰嘴豆奶' }]
        }}
      />
    );

    expect(screen.getByText('产品目录')).toBeInTheDocument();
    expect(screen.getByText('共 1 条记录')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('搜索')).toBeInTheDocument();
    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getByTestId('page-pattern')).toHaveAttribute('data-page-pattern', 'list');

    fireEvent.click(screen.getByRole('tab', { name: '已归档' }));
    expect(window.location.search).toBe('?tab=archived');
  });

  it('renders object detail sections with an aside rail', () => {
    render(
      <ObjectDetailPagePattern
        aside={<div>变更记录</div>}
        header={{ subtitle: 'SKU-001', title: '商品详情' }}
        sections={[
          { content: <div>谷物品牌</div>, key: 'basic', title: '基础信息' },
          { content: <div>渠道利润</div>, key: 'finance', title: '财务信息' }
        ]}
        summary={<div>在售商品</div>}
      />
    );

    expect(screen.getByText('商品详情')).toBeInTheDocument();
    expect(screen.getByText('SKU-001')).toBeInTheDocument();
    expect(screen.getByText('在售商品')).toBeInTheDocument();
    expect(screen.getByText('基础信息')).toBeInTheDocument();
    expect(screen.getByText('渠道利润')).toBeInTheDocument();
    expect(screen.getByText('变更记录')).toBeInTheDocument();
    expect(screen.getByTestId('page-pattern')).toHaveAttribute('data-page-pattern', 'object-detail');
    expect(screen.getByTestId('page-pattern').querySelector('.ds-page-pattern__main-aside')).toBeInTheDocument();
  });

  it('renders analytics page pattern with KPI and insight slots', () => {
    render(
      <AnalyticsPagePattern
        charts={<div>利润趋势图</div>}
        header={{ title: '经营分析' }}
        insights={<div>同比增长 12%</div>}
        kpis={<KpiCard format="money" title="月度利润" value={128000} />}
      />
    );

    expect(screen.getByText('经营分析')).toBeInTheDocument();
    expect(screen.getByText('月度利润')).toBeInTheDocument();
    expect(screen.getByText('¥128,000.00')).toBeInTheDocument();
    expect(screen.getByText('利润趋势图')).toBeInTheDocument();
    expect(screen.getByText('同比增长 12%')).toBeInTheDocument();
    expect(screen.getByTestId('page-pattern')).toHaveAttribute('data-page-pattern', 'analytics');
  });

  it('renders workflow page pattern with steps main content and supporting rail', () => {
    render(
      <WorkflowPagePattern
        content={<div>第 2 步表单</div>}
        header={{ title: '渠道报价流程' }}
        sidebar={<div>审批要求</div>}
        steps={[
          { description: '选择渠道', key: 'channel', title: '选择渠道' },
          { current: true, description: '维护价格和政策', key: 'quote', title: '维护报价' },
          { description: '确认发布', key: 'publish', title: '确认发布' }
        ]}
      />
    );

    expect(screen.getByText('渠道报价流程')).toBeInTheDocument();
    expect(screen.getByText('第 2 步表单')).toBeInTheDocument();
    expect(screen.getByText('审批要求')).toBeInTheDocument();

    const steps = within(screen.getByLabelText('流程步骤')).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(within(steps[1]).getByText('维护报价')).toBeInTheDocument();
    expect(within(steps[1]).getByText('维护价格和政策')).toBeInTheDocument();
    expect(screen.getByTestId('page-pattern')).toHaveAttribute('data-page-pattern', 'workflow');
    expect(screen.getByTestId('page-pattern').querySelector('.ds-page-pattern__workflow--with-aside')).toBeInTheDocument();
  });

  it('renders settings page pattern with navigation and grouped sections', () => {
    render(
      <SettingsPagePattern
        aside={<div>最近更新</div>}
        header={{ title: '参数设置' }}
        navigation={[
          { current: true, key: 'channel', label: '渠道参数' },
          { key: 'finance', label: '财务参数' }
        ]}
        sections={[
          { content: <div>默认折扣阈值</div>, key: 'discount', title: '折扣策略' },
          { content: <div>按渠道口径核算</div>, key: 'profit', title: '利润口径' }
        ]}
      />
    );

    expect(screen.getByText('参数设置')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: '设置导航' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '渠道参数' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('折扣策略')).toBeInTheDocument();
    expect(screen.getByText('利润口径')).toBeInTheDocument();
    expect(screen.getByText('按渠道口径核算')).toBeInTheDocument();
    expect(screen.getByText('最近更新')).toBeInTheDocument();
    expect(screen.getByTestId('page-pattern')).toHaveAttribute('data-page-pattern', 'settings');
  });
});
