import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, DataTable, Disclosure, EmptyState, ErrorState, FeedbackNotice, LoadingState, QuantityText, SectionHeader, Select, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { hasPermission } from '../../lib/permission';
import {
  getContentProductWorkbench,
  patchContentObjectClassification,
  patchContentShopProductMap,
  patchContentVideo,
  type ContentProductWorkbench as ContentProductWorkbenchData,
  type ContentWorkbenchObjectRow,
  type ContentWorkbenchProduct,
  type ContentWorkbenchShopProductRow,
  type ContentWorkbenchVideoRow
} from '../../api/services/contentManagement';

const ownershipLabel: Record<string, string> = { self_operated: '自营', selected_alliance: '精选联盟', douyin_miniprogram: '小程序推广' };

function productOptions(products: ContentWorkbenchProduct[]) {
  return products.map((item) => ({ value: item.productId, label: [item.productName, item.productCode || item.productId].filter(Boolean).join(' · ') }));
}

function objectLabel(row: ContentWorkbenchObjectRow) {
  return row.entityName || row.objectKey;
}

function TraceabilityDisclosure({ value }: { value: string }) {
  return <Disclosure className="content-workbench-trace" title="查看来源标识"><span>{value}</span></Disclosure>;
}

export function ContentProductWorkbench() {
  const canManage = hasPermission('content.manage');
  const [productId, setProductId] = useState('');
  const [data, setData] = useState<ContentProductWorkbenchData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback((nextProductId = productId) => {
    let active = true;
    setLoading(true);
    setError(null);
    void getContentProductWorkbench(nextProductId || undefined)
      .then((response) => { if (active) setData(response.data); })
      .catch((cause) => { if (active) setError(getApiErrorMessage(cause, '产品工作台暂时无法加载。')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productId]);

  useEffect(() => reload(), [reload]);

  const selectProduct = (nextProductId: string) => {
    setProductId(nextProductId);
  };

  const saveObject = useCallback(async (row: ContentWorkbenchObjectRow, nextProductId: string) => {
    if (row.objectKind !== 'material' && row.objectKind !== 'plan') return;
    const operation = beginAppOperation('正在保存产品标注', { dedupeKey: `content-workbench-object:${row.objectKind}:${row.objectKey}` });
    try {
      await patchContentObjectClassification({ objectKind: row.objectKind, objectKey: row.objectKey, productId: nextProductId || null });
      operation.update({ message: nextProductId ? '已关联到所选产品。' : '已设为待关联。', tone: 'success' });
      reload();
    } catch (cause) {
      operation.dismiss();
      notifyApiError(cause, getApiErrorMessage(cause, '产品标注未保存，请重试。'), { dedupeKey: `content-workbench-object-error:${row.objectKey}` });
    }
  }, [reload]);

  const applyVideoSuggestion = useCallback(async (row: ContentWorkbenchVideoRow) => {
    if (!row.suggestedProductId) return;
    const operation = beginAppOperation('正在应用产品建议', { dedupeKey: `content-workbench-video:${row.id}` });
    try {
      await patchContentVideo(row.id, { productId: row.suggestedProductId });
      operation.update({ message: `已把视频关联到${row.suggestedProductName ?? '所选产品'}。`, tone: 'success' });
      reload();
    } catch (cause) {
      operation.dismiss();
      notifyApiError(cause, getApiErrorMessage(cause, '视频产品未保存，请重试。'), { dedupeKey: `content-workbench-video-error:${row.id}` });
    }
  }, [reload]);

  const saveVideoProduct = useCallback(async (row: ContentWorkbenchVideoRow, nextProductId: string) => {
    const operation = beginAppOperation('正在保存视频产品', { dedupeKey: `content-workbench-video:${row.id}` });
    try {
      await patchContentVideo(row.id, { productId: nextProductId || null });
      operation.update({ message: nextProductId ? '已关联到所选产品。' : '已设为待关联。', tone: 'success' });
      reload();
    } catch (cause) {
      operation.dismiss();
      notifyApiError(cause, getApiErrorMessage(cause, '视频产品未保存，请重试。'), { dedupeKey: `content-workbench-video-error:${row.id}` });
    }
  }, [reload]);

  const saveShopMap = useCallback(async (row: ContentWorkbenchShopProductRow, nextProductId: string) => {
    const operation = beginAppOperation('正在确认店品映射', { dedupeKey: `content-shop-product-map:${row.shopProductId}` });
    try {
      const result = await patchContentShopProductMap({ shopProductId: row.shopProductId, productId: nextProductId || null });
      operation.update({ message: result.data.productId ? `已确认映射到${result.data.productName ?? '所选产品'}。` : '已取消店品映射。', tone: 'success' });
      reload();
    } catch (cause) {
      operation.dismiss();
      notifyApiError(cause, getApiErrorMessage(cause, '店品映射未保存，请重试。'), { dedupeKey: `content-shop-product-map-error:${row.shopProductId}` });
    }
  }, [reload]);

  const products = data?.products ?? [];
  const options = productOptions(products);

  const videoColumns = useMemo<Array<Column<ContentWorkbenchVideoRow>>>(() => [
    { key: 'title', title: '视频', minWidth: 180, render: (row) => <div><strong>{row.title}</strong><TraceabilityDisclosure value={row.id} /></div> },
    { key: 'ownershipType', title: '类型', minWidth: 88, render: (row) => ownershipLabel[row.ownershipType] ?? row.ownershipType }
  ], []);

  const objectColumns = useMemo<Array<Column<ContentWorkbenchObjectRow>>>(() => [
    { key: 'entityName', title: '对象', minWidth: 160, render: (row) => <div><strong>{objectLabel(row)}</strong><TraceabilityDisclosure value={row.objectKey} /></div> },
    { key: 'lastObservedOn', title: '最近观察', minWidth: 112, render: (row) => row.lastObservedOn || '—' },
    { key: 'originPlatform', title: '来源', minWidth: 112, render: (row) => row.originPlatform || '—' }
  ], []);

  const queueVideoColumns = useMemo<Array<Column<ContentWorkbenchVideoRow>>>(() => [
    { key: 'title', title: '待关联视频', minWidth: 180, render: (row) => <div><strong>{row.title}</strong><TraceabilityDisclosure value={row.id} /></div> },
    { key: 'shopProductId', title: '报表店品', minWidth: 160, render: (row) => row.shopProductId ? <div><strong>{row.shopProductName || '未提供店品名称'}</strong><TraceabilityDisclosure value={row.shopProductId} /></div> : '—' },
    { key: 'suggestedProductId', title: '产品建议', minWidth: 220, render: (row) => {
      if (!canManage) return row.suggestedProductName || '暂无已确认映射';
      return <div className="content-workbench-suggest">
        <Select ariaLabel={`视频 ${row.title} 关联产品`} onValueChange={(value) => { void saveVideoProduct(row, value); }} options={[{ value: '', label: '待关联' }, ...options]} value="" />
        {row.suggestedProductId ? <Button onClick={() => void applyVideoSuggestion(row)} variant="secondary">应用建议 · {row.suggestedProductName}</Button> : <span className="content-muted">需先确认店品映射</span>}
      </div>;
    } }
  ], [applyVideoSuggestion, canManage, options, saveVideoProduct]);

  const queueObjectColumns = useCallback((kind: 'material' | 'plan'): Array<Column<ContentWorkbenchObjectRow>> => [
    { key: 'entityName', title: kind === 'material' ? '待关联素材' : '待关联计划', minWidth: 160, render: (row) => <div><strong>{objectLabel(row)}</strong><TraceabilityDisclosure value={row.objectKey} /></div> },
    { key: 'lastObservedOn', title: '最近观察', minWidth: 112, render: (row) => row.lastObservedOn || '—' },
    { key: 'factCount', title: '产品', minWidth: 180, render: (row) => canManage
      ? <Select ariaLabel={`${kind === 'material' ? '素材' : '计划'} ${objectLabel(row)} 关联产品`} onValueChange={(value) => { void saveObject(row, value); }} options={[{ value: '', label: '待关联' }, ...options]} value="" />
      : <span className="content-muted">待关联</span> }
  ], [canManage, options, saveObject]);

  const shopColumns = useMemo<Array<Column<ContentWorkbenchShopProductRow>>>(() => [
    { key: 'shopProductId', title: '店铺商品', minWidth: 180, render: (row) => <div><strong>{row.shopProductName || '未提供店品名称'}</strong><TraceabilityDisclosure value={row.shopProductId} /></div> },
    { key: 'status', title: '映射状态', minWidth: 108, render: (row) => <StatusBadge status={row.status === 'confirmed' ? '已确认' : '待确认'} /> },
    { key: 'unlinkedVideoCount', title: '待关联视频', minWidth: 108, align: 'right', render: (row) => <QuantityText value={row.unlinkedVideoCount} /> },
    { key: 'productId', title: '产品中心产品', minWidth: 220, render: (row) => canManage
      ? <Select ariaLabel={`店品 ${row.shopProductName || '未命名店品'} 映射产品`} onValueChange={(value) => { void saveShopMap(row, value); }} options={[{ value: '', label: '待确认映射' }, ...options]} value={row.productId ?? ''} />
      : (row.productName || '待确认映射') }
  ], [canManage, options, saveShopMap]);

  if (loading && !data) return <LoadingState label="正在加载产品工作台" skeleton={{ rows: 6, variant: 'table' }} />;
  if (error) return <ErrorState description={error} title="产品工作台无法加载" onRetry={() => reload()} />;

  const panes = data?.panes;
  const queue = data?.queue;
  const selectedLabel = data?.product ? [data.product.productName, data.product.productCode || data.product.productId].filter(Boolean).join(' · ') : '未选择产品';

  return <div className="content-product-workbench">
    <SectionHeader title="产品工作台" description="按视频、素材和投放计划分别查看产品关联。" />
    <div className="content-analysis-controls">
      <div><strong>当前产品</strong><span className="content-analysis-controls__hint">{selectedLabel}</span></div>
      <Select ariaLabel="产品中心产品" onValueChange={selectProduct} options={[{ value: '', label: '请选择产品中心产品' }, ...options]} value={productId} />
    </div>
    <FeedbackNotice tone="info" title="各区域独立计数">视频、素材和投放计划不跨表汇总；店品映射需人工确认。</FeedbackNotice>
    {productId ? <div className="content-product-panes">
      <section className="content-table-section" aria-labelledby="content-workbench-videos-title">
        <SectionHeader title={`视频（${panes?.videos.total ?? 0}）`} description="只列出已绑定该产品的规范视频。" />
        <div className="ds-scrollarea"><DataTable columns={videoColumns} density="compact" emptyState={{ title: '该产品还没有绑定视频' }} loading={loading} preferenceKey="content.product-workbench.videos" rowKey="id" rows={panes?.videos.rows ?? []} /></div>
      </section>
      <section className="content-table-section" aria-labelledby="content-workbench-materials-title">
        <SectionHeader title={`素材（${panes?.materials.total ?? 0}）`} description="只列出已标注该产品的素材，不把消耗摊到视频。" />
        <div className="ds-scrollarea"><DataTable columns={objectColumns} density="compact" emptyState={{ title: '该产品还没有标注素材' }} loading={loading} preferenceKey="content.product-workbench.materials" rowKey="objectKey" rows={panes?.materials.rows ?? []} /></div>
      </section>
      <section className="content-table-section" aria-labelledby="content-workbench-plans-title">
        <SectionHeader title={`计划（${panes?.plans.total ?? 0}）`} description="只列出已标注该产品的投放计划。" />
        <div className="ds-scrollarea"><DataTable columns={objectColumns} density="compact" emptyState={{ title: '该产品还没有标注计划' }} loading={loading} preferenceKey="content.product-workbench.plans" rowKey="objectKey" rows={panes?.plans.rows ?? []} /></div>
      </section>
    </div> : <EmptyState title="请选择产品中心产品" description="选定后将分表展示该产品下的视频、素材和计划，而不是合成一张宽表。" />}
    <section className="content-table-section" aria-labelledby="content-workbench-queue-title">
      <SectionHeader title="待关联队列" description="为尚未关联产品的素材和计划补充标注。" />
      <div className="content-product-queue">
        <div className="ds-scrollarea"><DataTable columns={queueVideoColumns} density="compact" emptyState={{ title: '没有待关联视频' }} loading={loading} preferenceKey="content.product-workbench.queue-videos" rowKey="id" rows={queue?.videos.rows ?? []} /></div>
        <div className="ds-scrollarea"><DataTable columns={queueObjectColumns('material')} density="compact" emptyState={{ title: '没有待关联素材' }} loading={loading} preferenceKey="content.product-workbench.queue-materials" rowKey="objectKey" rows={queue?.materials.rows ?? []} /></div>
        <div className="ds-scrollarea"><DataTable columns={queueObjectColumns('plan')} density="compact" emptyState={{ title: '没有待关联计划' }} loading={loading} preferenceKey="content.product-workbench.queue-plans" rowKey="objectKey" rows={queue?.plans.rows ?? []} /></div>
      </div>
    </section>
    <section className="content-table-section" aria-labelledby="content-workbench-shop-title">
      <SectionHeader title="店品建议映射" description="店品与产品需人工确认；确认后不改写既有内容标注。" />
      <div className="ds-scrollarea"><DataTable columns={shopColumns} density="compact" emptyState={{ title: '还没有可确认的店品映射' }} loading={loading} preferenceKey="content.product-workbench.shop-products" rowKey="shopProductId" rows={data?.shopProducts.rows ?? []} /></div>
    </section>
  </div>;
}
