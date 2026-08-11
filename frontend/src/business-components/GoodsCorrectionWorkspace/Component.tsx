import { useCallback, useEffect, useMemo, useState } from 'react';
import { CirclePlus, PencilLine, Send } from 'lucide-react';
import { Button, Combobox, DataTable, DetailDrawer, EmptyState, FeedbackNotice, KpiCard, LoadingState, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { QuantityStepper } from '../SalesUnitFormControls';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  createProductCreationRequest,
  listGoodsCorrectionTasks,
  saveGoodsCorrectionTask,
  type GoodsCorrectionComponent,
  type GoodsCorrectionTask
} from '../../api/services/masterDataCorrections';
import { listGoodsProductOptions, type ProductListRecord } from '../../api/services/products';
import './styles.css';

function correctionStatus(task: GoodsCorrectionTask) {
  if (task.status === 'blocked') return { label: '已提交产品中心', status: 'warning' as const };
  if (task.status === 'ready') return { label: '可以完成', status: 'success' as const };
  return { label: '待补充组成', status: 'pending' as const };
}

function componentIdentity(component: GoodsCorrectionComponent) {
  return component.kind === 'product' ? `product:${component.productId}` : `request:${component.requestId}`;
}

type GoodsCorrectionWorkspaceProps = {
  onCompleted?: () => void;
  onOpenGoodsCenter?: () => void;
  surface?: 'goods' | 'sales';
  showSummary?: boolean;
};

export function GoodsCorrectionWorkspace({ onCompleted, onOpenGoodsCenter, surface = 'goods', showSummary = true }: GoodsCorrectionWorkspaceProps) {
  const [tasks, setTasks] = useState<GoodsCorrectionTask[]>([]);
  const [products, setProducts] = useState<ProductListRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<GoodsCorrectionTask | null>(null);
  const [goodsName, setGoodsName] = useState('');
  const [components, setComponents] = useState<GoodsCorrectionComponent[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [requestedName, setRequestedName] = useState('');
  const [requestedQuantity, setRequestedQuantity] = useState('1');
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async (preferredGoodsId?: string) => {
    setLoading(true);
    try {
      const [tasksResponse, productsResponse] = await Promise.all([
        listGoodsCorrectionTasks(),
        surface === 'goods' ? listGoodsProductOptions() : Promise.resolve({ data: [] as ProductListRecord[] })
      ]);
      setTasks(tasksResponse.data);
      setProducts(productsResponse.data.filter((product) => product.status !== '已归档' && product.status !== 'archived'));
      if (preferredGoodsId) {
        const next = tasksResponse.data.find((task) => task.goodsId === preferredGoodsId) ?? null;
        setSelected(next);
        if (next) {
          setGoodsName(next.goodsName);
          setComponents(next.components);
        }
      }
      setMessage(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '待校正货品加载失败，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }, [surface]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function openTask(task: GoodsCorrectionTask) {
    setSelected(task);
    setGoodsName(task.goodsName);
    setComponents(task.components);
    setProductQuery('');
    setRequestedName('');
    setRequestedQuantity('1');
    setMessage(null);
  }

  const productOptions = useMemo(() => products.map((product) => ({
    value: product.productId,
    label: `${product.productName} · ${product.productCode}`
  })), [products]);
  const selectedProductIds = new Set(components.filter((component) => component.kind === 'product').map((component) => component.productId));
  const selectedProduct = products.find((product) => product.productId === productQuery);
  const unresolvedComponents = components.filter((component) => component.kind === 'product_request');

  function addSelectedProduct() {
    if (!selectedProduct || selectedProductIds.has(selectedProduct.productId)) return;
    setComponents((current) => [...current, {
      kind: 'product',
      productId: selectedProduct.productId,
      productCode: selectedProduct.productCode,
      productName: selectedProduct.productName,
      quantity: 1
    }]);
    setProductQuery('');
  }

  function updateQuantity(identity: string, value: string) {
    const quantity = Number(value);
    setComponents((current) => current.map((component) => componentIdentity(component) === identity
      ? { ...component, quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : 1 }
      : component));
  }

  async function requestProduct() {
    if (!selected || !requestedName.trim()) {
      setMessage('请先填写拟创建的产品名称。');
      return;
    }
    const quantity = Number(requestedQuantity);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      setMessage('组成数量必须是正整数。');
      return;
    }
    const operation = beginAppOperation('正在提交产品创建申请', { dedupeKey: `product-request:${selected.goodsId}` });
    setSaving(true);
    try {
      await saveGoodsCorrectionTask(selected.goodsId, {
        goodsName: goodsName.trim(),
        components,
        complete: false
      });
      await createProductCreationRequest(selected.goodsId, { requestedName: requestedName.trim(), quantity });
      await reload(selected.goodsId);
      setRequestedName('');
      setRequestedQuantity('1');
      setMessage('产品创建申请已进入产品中心；产品经理分配正式编码后会自动回填。');
      operation.update({ message: '产品创建申请已提交', tone: 'success' });
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '产品创建申请提交失败。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function save(complete: boolean) {
    if (!selected) return;
    const operation = beginAppOperation(complete ? '正在完成货品校正' : '正在保存校正草稿', { dedupeKey: `goods-correction:${selected.goodsId}` });
    setSaving(true);
    try {
      await saveGoodsCorrectionTask(selected.goodsId, { goodsName: goodsName.trim(), components, complete });
      await reload(complete ? undefined : selected.goodsId);
      setMessage(complete ? '货品校正已完成，历史销量会按组成产品重新展开。' : '校正草稿已保存。');
      operation.update({ message: complete ? '货品校正已完成' : '校正草稿已保存', tone: 'success' });
      if (complete) {
        setSelected(null);
        onCompleted?.();
      }
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, complete ? '货品校正未能完成。' : '校正草稿保存失败。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const columns: Array<Column<GoodsCorrectionTask>> = [
    { key: 'goodsCode', title: '货品编号', width: 180 },
    { key: 'goodsName', title: '导入货品名称' },
    { key: 'sourceBatchId', title: '来源批次', width: 180, render: (row) => row.sourceBatchId || '历史待校正' },
    {
      key: 'components',
      title: '组成进度',
      width: 210,
      render: (row) => `${row.components.length} 项组成 · ${row.productRequests.filter((request) => request.status === 'pending').length} 项产品申请`
    },
    { key: 'status', title: '当前状态', width: 150, render: (row) => <StatusBadge {...correctionStatus(row)} size="sm" /> },
    {
      key: 'action',
      title: '操作',
      width: 140,
      reorderable: false,
      render: (row) => surface === 'sales'
        ? <Button onClick={(event) => { event.stopPropagation(); onOpenGoodsCenter?.(); }} variant="ghost">前往货品中心</Button>
        : <Button leadingIcon={<PencilLine aria-hidden size={15} />} onClick={(event) => { event.stopPropagation(); openTask(row); }} variant="ghost">校正</Button>
    }
  ];

  if (loading && tasks.length === 0) return <LoadingState description="正在汇总由出库导入产生的待校正货品。" label="待校正任务加载中" skeleton={{ rows: 6, variant: 'table' }} />;

  return (
    <div className="goods-correction">
      {message ? <FeedbackNotice tone={message.includes('失败') || message.includes('未能') ? 'error' : 'info'}>{message}</FeedbackNotice> : null}
      {surface === 'sales' ? (
        <FeedbackNotice action={onOpenGoodsCenter ? { label: '前往货品中心', onClick: onOpenGoodsCenter } : undefined} title="待校正货品由货品中心处理" tone="warning">
          导入已经保留货品编号和销量；待校正记录会进入货品中心，由电商经理补全货品名称和组成。确实缺少产品时，再由电商经理提交产品中心。
        </FeedbackNotice>
      ) : (
        <FeedbackNotice title="电商经理处理货品校正" tone="info">
          先关联已有产品；确实没有对应产品时，再提交产品中心。产品资料建立后会自动回填当前货品。
        </FeedbackNotice>
      )}
      {showSummary ? (
        <div className="goods-correction__summary">
          <KpiCard title="待校正货品" value={tasks.length} format="quantity" unit="个" status={tasks.length > 0 ? 'warning' : 'normal'} />
          <KpiCard title="已提交产品中心" value={tasks.filter((task) => task.status === 'blocked').length} format="quantity" unit="个" />
          <KpiCard title="可以完成校正" value={tasks.filter((task) => task.status === 'ready').length} format="quantity" unit="个" status="normal" />
        </div>
      ) : null}
      {tasks.length === 0 ? (
        <EmptyState description="新货品仍会正常进入货品维度销量；只有缺少组成关系时才会出现在这里。" title="没有待校正货品" />
      ) : (
        <DataTable
          columns={columns}
          emptyState={{ title: '没有待校正货品' }}
          onRowClick={surface === 'goods' ? openTask : onOpenGoodsCenter ? () => onOpenGoodsCenter() : undefined}
          preferenceKey={surface === 'goods' ? 'goods.corrections' : 'sales-volume.goods-corrections'}
          quickSearch
          rowKey="goodsId"
          rows={tasks}
          toolbar={{ densityToggle: true }}
        />
      )}
      {surface === 'goods' ? <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', disabled: saving, onClick: () => setSelected(null) },
          { key: 'draft', label: '保存草稿', disabled: saving, onClick: () => void save(false) },
          {
            key: 'complete',
            label: '完成货品校正',
            disabled: components.length === 0 || unresolvedComponents.length > 0,
            loading: saving,
            loadingLabel: '正在完成',
            onClick: () => void save(true),
            variant: 'primary'
          }
        ]}
        onClose={() => !saving && setSelected(null)}
        open={Boolean(selected)}
        status={selected ? '待校正' : undefined}
        subtitle={selected ? `${selected.goodsCode}${selected.sourceBatchId ? ` · ${selected.sourceBatchId}` : ''}` : undefined}
        title="校正导入货品"
        width="xl"
      >
        {selected ? (
          <div className="goods-correction__drawer">
            <FeedbackNotice title="销量不会丢失" tone="info">待校正期间，货品销量已经按原货品编号统计；完成组成关系后，组成产品销量会自动补充。</FeedbackNotice>
            <label className="goods-correction__field">
              <span>货品名称</span>
              <input className="ds-input" value={goodsName} onChange={(event) => setGoodsName(event.target.value)} />
            </label>
            <section className="goods-correction__section">
              <div className="goods-correction__section-heading">
                <div><h3>组成产品</h3><p>先从已有产品中选择；只有确实不存在时才申请创建产品。</p></div>
              </div>
              <div className="goods-correction__add-row">
                <Combobox ariaLabel="搜索已有产品" onChange={setProductQuery} options={productOptions} placeholder="输入产品名称或正式编码" value={productQuery} />
                <Button disabled={!selectedProduct || selectedProductIds.has(selectedProduct.productId)} leadingIcon={<CirclePlus aria-hidden size={16} />} onClick={addSelectedProduct}>添加已有产品</Button>
              </div>
              <div className="goods-correction__component-list">
                {components.length === 0 ? <span className="ds-value ds-value--muted">尚未添加组成产品。</span> : null}
                {components.map((component) => {
                  const identity = componentIdentity(component);
                  const request = component.kind === 'product_request' ? selected.productRequests.find((item) => item.requestId === component.requestId) : undefined;
                  return (
                    <div className="goods-correction__component" key={identity}>
                      <div>
                        <strong>{component.kind === 'product' ? component.productName : component.requestedName}</strong>
                        <span>{component.kind === 'product' ? component.productCode : component.requestId}</span>
                      </div>
                      {component.kind === 'product_request' ? <StatusBadge label={request?.status === 'rejected' ? '产品经理已退回' : '等待产品经理'} status={request?.status === 'rejected' ? 'danger' : 'pending'} size="sm" /> : <StatusBadge label="已有产品" status="success" size="sm" />}
                      <label><span>数量</span><QuantityStepper value={String(component.quantity)} onChange={(value) => updateQuantity(identity, value)} /></label>
                      <Button onClick={() => setComponents((current) => current.filter((item) => componentIdentity(item) !== identity))} variant="ghost">移除</Button>
                    </div>
                  );
                })}
              </div>
            </section>
            <section className="goods-correction__section goods-correction__request">
              <div className="goods-correction__section-heading"><div><h3>找不到对应产品？</h3><p>这里只提交产品创建申请，不生成临时产品编码。</p></div></div>
              <div className="goods-correction__request-grid">
                <label className="goods-correction__field"><span>拟创建产品名称</span><input className="ds-input" value={requestedName} onChange={(event) => setRequestedName(event.target.value)} /></label>
                <label className="goods-correction__field"><span>组成数量</span><QuantityStepper value={requestedQuantity} onChange={setRequestedQuantity} /></label>
                <Button leadingIcon={<Send aria-hidden size={16} />} loading={saving} loadingLabel="正在提交" onClick={() => void requestProduct()} variant="primary">提交产品中心</Button>
              </div>
            </section>
          </div>
        ) : null}
      </DetailDrawer> : null}
    </div>
  );
}
