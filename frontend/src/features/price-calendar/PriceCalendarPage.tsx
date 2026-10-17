import { useMemo, useState } from 'react';
import { ActionGroup, Button, Checkbox, ConfirmDialog, ContextNote, DataTable, DatePicker, DateText, ErrorState, FeedbackNotice, FormField, Input, LoadingState, MoneyText, NoPermissionState, ObjectDetailPagePattern, PercentText, SectionHeader, SegmentedControl, type Column } from '@ds';
import { usePermission } from '../../lib/permission';
import { useNavigationGuard, type PendingNavigation } from '../../lib/navigation/useNavigationGuard';
import { useUnsavedChangesWarning } from '../../lib/navigation/useUnsavedChangesWarning';
import type { CalendarAudience, CalendarListing, CalendarProduct, CalendarRule, CalendarStep } from '../../api/services/priceCalendar';
import { audienceOptions, reorderRule, ruleKinds } from './calendarModel';
import { PriceCalendarCharts } from './PriceCalendarCharts';
import { CalendarRuleEditor } from './CalendarRuleEditor';
import { CalendarPriceEditor } from './CalendarPriceEditor';
import { usePriceCalendar } from './usePriceCalendar';
import './PriceCalendarPage.css';

function initialRange() {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { from: `${today.slice(0, 7)}-01`, to: last };
}
interface ProductRow extends Record<string, unknown> { id: string; name: string; products: CalendarProduct[] }
const yuan = (cents: number | null | undefined) => cents == null ? null : cents / 100;

export function PriceCalendarPage() {
  const canView = usePermission('quote.field.view');
  const canEdit = usePermission('quote.edit');
  const [range, setRange] = useState(initialRange);
  const [date, setDate] = useState(range.from);
  const [audience, setAudience] = useState<CalendarAudience>('regular');
  const [search, setSearch] = useState('');
  const [ruleEditor, setRuleEditor] = useState<CalendarRule | null>(null);
  const [priceEditor, setPriceEditor] = useState<CalendarListing | null>(null);
  const [archiveRule, setArchiveRule] = useState<CalendarRule | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [navigation, setNavigation] = useState<PendingNavigation | null>(null);
  const state = usePriceCalendar(canView, range);
  const { catalog, plan, document, shopId, productId, changePlan } = state;
  useUnsavedChangesWarning(state.dirtyShops.length > 0);
  useNavigationGuard(state.dirtyShops.length > 0, setNavigation);
  const selectedShop = catalog.shops.find(shop => shop.id === shopId);
  const selectedProduct = catalog.products.find(product => product.id === productId);
  const editable = canEdit && !state.saving && !document?.archived;
  const locked = document?.lockedMonths.includes(date.slice(0, 7)) ?? false;
  const calculation = state.days.find(day => day.date === date)?.scenarios[audience];
  const productRows = useMemo(() => {
    const grouped = new Map<string, ProductRow>();
    for (const product of catalog.products) {
      if (search && ![product.name, product.code, product.brand, product.specification].join(' ').toLowerCase().includes(search.toLowerCase())) continue;
      const key = JSON.stringify([product.brand, product.name]);
      const row = grouped.get(key) ?? { id: key, name: [product.brand, product.name].filter(Boolean).join(' · '), products: [] };
      row.products.push(product); grouped.set(key, row);
    }
    return [...grouped.values()];
  }, [catalog.products, search]);
  const specs = [...new Set(productRows.flatMap(row => row.products.map(product => product.specification || '未维护规格')))];
  const productColumns: Column<ProductRow>[] = [
    { key: 'name', title: '产品', frozen: 'left', width: 180, minWidth: 120 },
    ...specs.map(spec => ({ key: `spec:${spec}`, title: spec, width: 150, minWidth: 140, render: (row: ProductRow) => <ActionGroup>{row.products.filter(product => (product.specification || '未维护规格') === spec).map(product => <Button key={product.id} variant={product.id === productId ? 'secondary' : 'ghost'} aria-pressed={product.id === productId} disabled={state.saving} onClick={() => state.setProductId(product.id)}><span className="price-calendar__product-code">{product.code}{product.id === productId ? ' ✓' : ''}</span></Button>)}</ActionGroup> }))
  ];
  const shopRows = catalog.shops.map(shop => ({ ...shop, __selected: shop.id === shopId,
    price: state.drafts[shop.id]?.listings.find(listing => listing.productId === productId && listing.from <= date && date <= listing.to)?.priceCents ?? null,
    pending: state.dirtyShops.includes(shop.id) ? '未保存' : '' }));
  function newRule() {
    setRuleEditor({ id: crypto.randomUUID(), name: '', productIds: productId ? [productId] : [], ...range,
      audiences: ['regular', 'new', 'returning'], kind: 'percent', value: 1000, basis: { kind: 'previous' },
      thresholdCents: 0, thresholdBasis: { kind: 'previous' }, exclusiveGroup: '', archived: false });
  }
  function editPrice() {
    const existing = plan.listings.find(listing => listing.productId === productId && listing.from <= date && date <= listing.to);
    setPriceEditor(existing ?? { id: crypto.randomUUID(), productId, ...range, priceCents: null });
  }
  const stepColumns: Column<CalendarStep>[] = [
    { key: 'name', title: '计算步骤', minWidth: 140 },
    { key: 'basisCents', title: '计算基准', width: 100, minWidth: 90, align: 'right', render: row => <MoneyText value={yuan(row.thresholdBasisCents ?? row.basisCents)} /> },
    { key: 'reductionCents', title: '优惠 / 调价', width: 140, minWidth: 110, render: row => row.status === 'skipped' ? row.reason : <>{row.kind === 'percent' ? <PercentText value={row.value / 100} /> : null} <MoneyText value={-row.reductionCents / 100} signed /></> },
    { key: 'afterCents', title: '计算后金额', width: 110, minWidth: 90, align: 'right', render: row => <MoneyText value={row.afterCents / 100} /> }
  ];
  const ruleColumns: Column<CalendarRule>[] = [
    { key: 'order', title: '顺序', width: 64, render: row => plan.rules.findIndex(rule => rule.id === row.id) + 1 },
    { key: 'name', title: '活动', minWidth: 140, render: row => `${row.name}${row.archived ? '（已归档）' : ''}` },
    { key: 'kind', title: '优惠', render: row => ruleKinds.find(kind => kind.value === row.kind)?.label },
    { key: 'from', title: '生效日期', render: row => <><DateText value={row.from} /> — <DateText value={row.to} /></> },
    { key: 'audiences', title: '客群', render: row => audienceOptions.filter(option => row.audiences.includes(option.value as CalendarAudience)).map(option => option.label).join('、') },
    { key: 'productIds', title: '适用规格', render: row => row.productIds.length ? `${row.productIds.length} 个规格` : '全店' },
    { key: 'exclusiveGroup', title: '互斥组' },
    { key: 'actions', title: '操作', render: row => <ActionGroup>
      <Button variant="ghost" onClick={() => setRuleEditor(row)}>{editable && !row.archived ? '编辑' : '查看'}</Button>
      {editable && !row.archived ? <>
        <Button variant="ghost" aria-label={`上移${row.name}`} disabled={plan.rules[0]?.id === row.id} onClick={() => changePlan(reorderRule(plan, row.id, -1))}>上移</Button>
        <Button variant="ghost" aria-label={`下移${row.name}`} disabled={plan.rules.at(-1)?.id === row.id} onClick={() => changePlan(reorderRule(plan, row.id, 1))}>下移</Button>
        <Button variant="ghost" onClick={() => setRuleEditor({ ...row, id: crypto.randomUUID(), name: `${row.name} 副本` })}>复制</Button>
        <Button variant="ghost" onClick={() => setArchiveRule(row)}>归档</Button>
      </> : null}
    </ActionGroup> }
  ];
  if (!canView) return <NoPermissionState requiredPermission="quote.field.view" />;
  if (state.loading) return <LoadingState label="正在加载产品、店铺和价格日历…" />;
  if (state.loadError) return <ErrorState title="价格日历加载失败" description={state.loadError} onRetry={() => void state.load()} />;
  return <>
    <ObjectDetailPagePattern header={{ title: '电商价格日历', actionMeta: <ActionGroup>
      <Button variant="secondary" disabled={state.saving} onClick={() => state.dirtyShops.length ? setConfirmReload(true) : void state.load()}>刷新</Button>
      <Button disabled={!editable || !shopId || !state.dirtyShops.includes(shopId) || state.previewLoading || Boolean(state.issue || state.previewError)} loading={state.saving} onClick={() => void state.save()}>保存当前店铺</Button>
    </ActionGroup> }} summary={<div className="price-calendar__split">
      <div className="price-calendar__stack"><SectionHeader title="产品与规格" />
        <Input aria-label="搜索产品或规格" placeholder="搜索产品、货号或规格" value={search} onChange={event => setSearch(event.target.value)} />
        <DataTable preferenceKey="price-calendar-products" manualFiltering="all" preferences={false} density="compact" rowKey="id" rows={productRows} columns={productColumns} />
      </div>
      <div className="price-calendar__stack"><SectionHeader title="平台上架价" meta={<DateText value={date} />} />
        <DataTable preferenceKey="price-calendar-shops" manualFiltering="all" preferences={false} density="compact" rowKey="id" rows={shopRows} onRowClick={row => { if (!state.saving) state.setShopId(row.id); }} columns={[
          { key: 'name', title: '平台 / 店铺', width: 210, minWidth: 140, render: row => `${row.platform} · ${row.name}` },
          { key: 'price', title: '上架价', width: 100, minWidth: 80, align: 'right', render: row => <MoneyText value={yuan(row.price)} /> },
          { key: 'pending', title: '状态', width: 64, minWidth: 48 }
        ]} />
        <Button variant="secondary" disabled={!editable || !productId || !shopId || locked} onClick={editPrice}>编辑所选店铺上架价</Button>
        {!catalog.shops.length || !catalog.products.length ? <FeedbackNotice tone="warning">请先在产品中心和平台店铺中维护真实目录。</FeedbackNotice> : null}
      </div>
    </div>} sections={[
      { key: 'calendar', title: '价格与活动', content: <div className="price-calendar__stack">
        <div className="price-calendar__scope"><FormField label="查看日期"><DatePicker mode="range" ariaLabel="查看日期" defaultView="exact" value={range} onValueChange={next => { setRange(next); if (date < next.from || date > next.to) setDate(next.from); }} /></FormField><span>{selectedShop ? `${selectedShop.platform} · ${selectedShop.name}` : ''} {selectedProduct ? `${selectedProduct.name} · ${selectedProduct.specification || selectedProduct.code}` : ''}</span></div>
        {locked ? <FeedbackNotice tone="warning">所选月份已锁定，影响锁定月份的修改不能保存。</FeedbackNotice> : null}
        {document?.archived ? <FeedbackNotice tone="warning">店铺已归档，价格日历仅供查看。</FeedbackNotice> : null}
        {state.issue || state.previewError ? <FeedbackNotice tone="error">{state.issue ?? state.previewError ?? ''}</FeedbackNotice> : null}
        {state.previewLoading ? <LoadingState label="正在计算每日价格…" /> : <PriceCalendarCharts days={state.days} rules={plan.rules.filter(rule => !rule.productIds.length || rule.productIds.includes(productId))} selectedDate={date} audience={audience} onDate={setDate} onRule={setRuleEditor} />}
      </div> },
      { key: 'calculation', title: '价格计算', content: <div className="price-calendar__split">
        <div className="price-calendar__stack"><SegmentedControl ariaLabel="计算客群" options={audienceOptions} value={audience} onValueChange={value => setAudience(value as CalendarAudience)} />
          <ContextNote>按活动顺序试算，不写入正式结算。</ContextNote>
          {calculation?.error ? <FeedbackNotice tone="warning">{calculation.error}</FeedbackNotice> : null}
          <DataTable preferenceKey="price-calendar-calculation" manualFiltering="all" preferences={false} density="compact" rowKey="ruleId" loading={state.previewLoading} rows={calculation?.steps ?? []} columns={stepColumns} />
        </div>
        <div className="price-calendar__bill"><SectionHeader title="价格账单" meta={<DateText value={date} />} />
          <div className="price-calendar__bill-row"><span>平台上架价</span><MoneyText value={yuan(calculation?.listingCents)} /></div>
          <div className="price-calendar__bill-row"><span>优惠 / 调价合计</span><MoneyText signed value={calculation?.priceCents != null && calculation.listingCents != null ? (calculation.priceCents - calculation.listingCents) / 100 : null} /></div>
          <div className="price-calendar__bill-row price-calendar__bill-total"><span>预计到手价</span><MoneyText value={yuan(calculation?.priceCents)} /></div>
        </div>
      </div> },
      { key: 'rules', title: '活动与计算顺序', content: <div className="price-calendar__stack">
        <ActionGroup className="price-calendar__rule-actions"><Checkbox label="显示已归档活动" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /><Button disabled={!editable || !shopId} onClick={newRule}>新增活动</Button></ActionGroup>
        <DataTable preferenceKey="price-calendar-rules" manualFiltering="all" preferences={false} density="compact" rowKey="id" rows={plan.rules.filter(rule => showArchived || !rule.archived)} columns={ruleColumns} />
      </div> }
    ]} />
    {ruleEditor ? <CalendarRuleEditor key={ruleEditor.id} initial={ruleEditor} rules={plan.rules} products={catalog.products} readOnly={!editable || ruleEditor.archived} onClose={() => setRuleEditor(null)} onApply={rule => { changePlan({ ...plan, rules: plan.rules.some(row => row.id === rule.id) ? plan.rules.map(row => row.id === rule.id ? rule : row) : [...plan.rules, rule] }); setRuleEditor(null); }} /> : null}
    {priceEditor ? <CalendarPriceEditor key={priceEditor.id} initial={priceEditor} onClose={() => setPriceEditor(null)} onApply={listing => { changePlan({ ...plan, listings: plan.listings.some(row => row.id === listing.id) ? plan.listings.map(row => row.id === listing.id ? listing : row) : [...plan.listings, listing] }); setPriceEditor(null); }} /> : null}
    <ConfirmDialog open={Boolean(archiveRule)} title="归档活动？" description="归档后活动不再参与计算，保存后保留历史版本。引用此活动的其他步骤需调整基准。" confirmText="归档" onCancel={() => setArchiveRule(null)} onConfirm={() => { changePlan({ ...plan, rules: plan.rules.map(rule => rule.id === archiveRule?.id ? { ...rule, archived: true } : rule) }); setArchiveRule(null); }} />
    <ConfirmDialog open={confirmReload} title="放弃未保存的修改并刷新？" description="所有店铺的未保存修改都会丢失。" confirmText="放弃并刷新" onCancel={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); void state.load(); }} />
    <ConfirmDialog open={Boolean(navigation)} title="离开价格日历？" description="尚有店铺修改未保存，离开后会丢失。" confirmText="放弃并离开" onCancel={() => { navigation?.cancel(); setNavigation(null); }} onConfirm={() => { navigation?.proceed(); setNavigation(null); }} />
  </>;
}
