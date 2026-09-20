import { Checkbox, Disclosure, StatusBadge } from '@ds';
import type { IntegrationApiKeyScopeOption } from '../../api/services/integrationApiKeys';

const scopeGroups = [
  { title: '销售与库存', ids: ['sales.metrics.read', 'goods.sales.read', 'inventory.read'] },
  { title: '产品与货品', ids: ['products.read', 'goods.read', 'costs.read'] },
  { title: '内容报表', ids: ['content.read', 'content.metrics.read'] },
  { title: '人员信息', ids: ['users.read'] }
];

const scopeSummaries: Record<string, string> = {
  'sales.metrics.read': '销售额、销量、出库明细及日/月趋势。',
  'goods.sales.read': '按货品、店铺或平台汇总销量和销售金额。',
  'inventory.read': '仓库与工厂库存、历史数量和当前货值。',
  'products.read': '产品编码、名称、规格、分类和负责人。',
  'goods.read': '货品编号、名称及其组成产品。',
  'costs.read': '产品最新成本版本和成本快照。',
  'content.read': '已导入内容报表、视频与账号信息、播放和互动等基础数据。',
  'content.metrics.read': '内容报表中的投放消耗、成交/退款金额、订单、佣金和 ROI 等经营指标。',
  'users.read': '人员姓名、角色和启用状态，不含账号或密码。'
};

function groupedScopes(scopes: IntegrationApiKeyScopeOption[]) {
  const known = new Set(scopeGroups.flatMap((group) => group.ids));
  return [
    ...scopeGroups.map((group) => ({ title: group.title, scopes: group.ids.flatMap((id) => scopes.filter((scope) => scope.id === id)) })),
    { title: '其他数据', scopes: scopes.filter((scope) => !known.has(scope.id)) }
  ].filter((group) => group.scopes.length > 0);
}

export function IntegrationScopePicker({ scopes, selected, onToggle, idPrefix, disabled = false }: {
  scopes: IntegrationApiKeyScopeOption[];
  selected: string[];
  onToggle: (id: string, checked: boolean) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const labels = new Map(scopes.map((scope) => [scope.id, scope.label]));
  return (
    <div className="core-page__integration-scope-groups">
      <p className="ds-value ds-value--muted">已选 {selected.length} 项 · 全部只读。展开各项说明可查看完整字段范围。</p>
      {groupedScopes(scopes).map((group) => (
        <section aria-label={group.title} className="core-page__integration-scope-group" key={group.title}>
          <h3>{group.title}</h3>
          <div className="core-page__integration-scope-list">
            {group.scopes.map((scope) => (
              <div className="core-page__integration-scope-option" key={scope.id}>
                <Checkbox
                  checked={selected.includes(scope.id)}
                  description={scopeSummaries[scope.id] ?? '展开说明查看可读取的数据。'}
                  disabled={disabled || (!scope.grantable && !selected.includes(scope.id))}
                  id={`${idPrefix}-${scope.id}`}
                  label={scope.label}
                  onChange={(event) => onToggle(scope.id, event.target.checked)}
                />
                <div className="core-page__integration-scope-notes">
                  {scope.sensitive ? <StatusBadge label="敏感数据" status="warning" size="sm" /> : null}
                  {(scope.requiresScopes?.length ?? 0) > 0 ? <span>同时选择{(scope.requiresScopes ?? []).map((id) => labels.get(id) ?? id).join('、')}</span> : null}
                  {!scope.grantable ? <span>{selected.includes(scope.id) ? '已有授权，可移除；移除后当前账号无法重新授予。' : '当前账号无权新增授权'}</span> : null}
                </div>
                <Disclosure title={`${scope.label}的完整说明`}>
                  <p>{scope.description}</p>
                </Disclosure>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function IntegrationScopeSummary({ scopes }: { scopes: IntegrationApiKeyScopeOption[] }) {
  return (
    <div className="core-page__integration-scope-groups" aria-label="已选数据范围">
      {groupedScopes(scopes).map((group) => (
        <section className="core-page__integration-scope-group" key={group.title}>
          <h3>{group.title}</h3>
          <ul className="core-page__integration-scope-summary">
            {group.scopes.map((scope) => <li key={scope.id}><strong>{scope.label}{scope.sensitive ? '（敏感数据）' : ''}</strong><span>{scopeSummaries[scope.id] ?? scope.description}</span></li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}
