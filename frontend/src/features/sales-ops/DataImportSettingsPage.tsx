import type { ReactNode } from 'react';
import { AppShell, DataTable, PageHeader, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import './DataImportSettingsPage.css';

type SettingRow = Record<string, string>;

const fieldRuleRows: SettingRow[] = [
  { id: 'order-no', field: '订单号', aliases: 'order_no', required: '是', status: '启用' },
  { id: 'sales-unit', field: '货品编码（源文件可能标为 SKU）', aliases: 'platform_sku / item_code / outer_id / sku_id', required: '否', status: '启用' },
  { id: 'amount', field: '销售金额', aliases: 'amount / salesAmount / 销售金额', required: '是', status: '启用' },
  { id: 'quantity', field: '数量', aliases: 'quantity / qty / 数量', required: '否', status: '启用' },
  { id: 'shop', field: '店铺名称', aliases: '上传页填写，覆盖文件 shop 列', required: '是（上传页填写）', status: '启用' },
  { id: 'settlement-month', field: '结算月份', aliases: 'settlement_month / settlementMonth', required: '是', status: '启用' }
];

const sourceRows: SettingRow[] = [
  { id: 'douyin', source: '抖音', codeAlias: 'platform_sku', status: '启用' },
  { id: 'xiaohongshu', source: '小红书', codeAlias: 'item_code', status: '启用' },
  { id: 'tmall', source: '天猫', codeAlias: 'outer_id', status: '启用' },
  { id: 'jd', source: '京东', codeAlias: 'sku_id', status: '启用' }
];

const fieldRuleColumns: Array<Column<SettingRow>> = [
  { key: 'field', title: '系统字段', sortable: true },
  { key: 'aliases', title: '识别字段', sortable: true },
  { key: 'required', title: '必填', sortable: true, width: 96 },
  { key: 'status', title: '状态', type: 'status', sortable: true, width: 112 }
];

const sourceColumns: Array<Column<SettingRow>> = [
  { key: 'source', title: '数据来源', sortable: true },
  { key: 'codeAlias', title: '货品编码字段（源文件可能标为 SKU）', sortable: true },
  { key: 'status', title: '状态', type: 'status', sortable: true, width: 112 }
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="data-import-settings-page__panel">
      <div className="data-import-settings-page__section-header">
        <div>
          <h2>{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

function rowStatus(row: SettingRow) {
  return row.status === '启用' ? 'active' : 'disabled';
}

export function DataImportSettingsPage({ route }: { route: RouteDefinition }) {
  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="data-import-settings-page">
        <PageHeader
          description="说明销售数据导入使用的数据来源和字段规范；当前内容只读，不是已持久化的可编辑设置。"
          meta={<StatusBadge label="只读说明" status="待复核" size="sm" />}
          title={route.title}
        />

        <div className="core-page__visibility-impact" role="note">
          <strong>只读说明</strong>
          <span>字段别名来自当前导入解析规则；具体店铺与账期仍在上传页按批次填写，本页不会保存配置。</span>
        </div>

        <Section title="数据来源">
          <DataTable columns={sourceColumns} density="compact" preferenceKey="data-import-settings.sources" rowKey="id" rowStatus={rowStatus} rows={sourceRows} toolbar={{ densityToggle: true }} />
        </Section>

        <Section title="字段规范">
          <DataTable columns={fieldRuleColumns} density="compact" preferenceKey="data-import-settings.field-rules" rowKey="id" rowStatus={rowStatus} rows={fieldRuleRows} toolbar={{ densityToggle: true }} />
        </Section>
      </div>
    </AppShell>
  );
}
