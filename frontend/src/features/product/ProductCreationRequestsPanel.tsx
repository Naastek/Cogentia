import { useEffect, useState } from 'react';
import { ClipboardCheck, CornerUpLeft } from 'lucide-react';
import { Button, DataTable, DetailDrawer, EmptyState, FeedbackNotice, LoadingState, Select, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { OwnerSelect } from '@bc';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  completeProductCreationRequest,
  listProductCreationRequests,
  rejectProductCreationRequest,
  type ProductCreationRequest
} from '../../api/services/masterDataCorrections';
import { emptyProductCatalog, listProductCatalogOptions, type ProductCatalogDictionaries } from '../../api/services/products';

type RequestForm = {
  productCode: string;
  productName: string;
  brandName: string;
  category: string;
  specification: string;
  unit: string;
  lifecycleStage: string;
  productOwner: string;
  productNote: string;
};

function initialForm(request: ProductCreationRequest, catalog: ProductCatalogDictionaries): RequestForm {
  return {
    productCode: '',
    productName: request.requestedName,
    brandName: catalog.brands[0]?.name ?? '未填写品牌',
    category: catalog.categories[0]?.name ?? '未分类',
    specification: catalog.specifications[0]?.name ?? '未填写',
    unit: '箱',
    lifecycleStage: catalog.lifecycleStages[0]?.name ?? '准备上市',
    productOwner: catalog.owners[0]?.id ?? '',
    productNote: `由货品 ${request.goodsCode} 的校正任务申请创建。`
  };
}

export function ProductCreationRequestsPanel({ onResolved }: { onResolved?: () => void }) {
  const [requests, setRequests] = useState<ProductCreationRequest[]>([]);
  const [catalog, setCatalog] = useState<ProductCatalogDictionaries>(() => emptyProductCatalog());
  const [selected, setSelected] = useState<ProductCreationRequest | null>(null);
  const [form, setForm] = useState<RequestForm | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const [requestsResponse, catalogResponse] = await Promise.all([listProductCreationRequests(), listProductCatalogOptions()]);
      setRequests(requestsResponse.data);
      setCatalog(catalogResponse.data);
      setMessage(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '待校正产品加载失败，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function openRequest(request: ProductCreationRequest) {
    setSelected(request);
    setForm(initialForm(request, catalog));
    setRejectionReason('');
    setMessage(null);
  }

  function update(key: keyof RequestForm, value: string) {
    setForm((current) => current ? { ...current, [key]: value } : current);
  }

  async function complete() {
    if (!selected || !form) return;
    if (!form.productCode.trim()) {
      setMessage('请先分配正式产品编码。');
      return;
    }
    if (!form.productName.trim()) {
      setMessage('产品名称为必填项。');
      return;
    }
    const operation = beginAppOperation('正在创建正式产品并回填货品', { dedupeKey: `complete-product-request:${selected.requestId}` });
    setSaving(true);
    try {
      const response = await completeProductCreationRequest(selected.requestId, {
        ...form,
        productCode: form.productCode.trim().toUpperCase(),
        productName: form.productName.trim(),
        status: '启用'
      });
      setSelected(null);
      await reload();
      onResolved?.();
      const successMessage = response.data.goodsCorrectionCompleted
        ? '正式产品已创建，关联货品也已自动完成校正。'
        : '正式产品已创建；关联货品仍在等待其他产品申请。';
      setMessage(successMessage);
      operation.update({ message: successMessage, tone: 'success' });
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '待校正产品处理失败。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function reject() {
    if (!selected) return;
    if (!rejectionReason.trim()) {
      setMessage('请填写退回原因，让销售人员知道如何重新处理。');
      return;
    }
    const operation = beginAppOperation('正在退回产品申请', { dedupeKey: `reject-product-request:${selected.requestId}` });
    setSaving(true);
    try {
      await rejectProductCreationRequest(selected.requestId, rejectionReason.trim());
      setSelected(null);
      await reload();
      setMessage('产品申请已退回销售待校正任务。');
      operation.update({ message: '产品申请已退回', tone: 'success' });
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '产品申请退回失败。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const columns: Array<Column<ProductCreationRequest>> = [
    { key: 'requestId', title: '申请编号', width: 180 },
    { key: 'requestedName', title: '拟创建产品' },
    { key: 'goodsCode', title: '来源货品', width: 180 },
    { key: 'quantity', title: '组成数量', type: 'quantity', width: 120 },
    { key: 'requestedBy', title: '申请人', width: 140 },
    { key: 'status', title: '状态', width: 120, render: () => <StatusBadge label="待校正" status="pending" size="sm" /> },
    {
      key: 'action', title: '操作', width: 140, reorderable: false,
      render: (row) => <Button leadingIcon={<ClipboardCheck aria-hidden size={15} />} onClick={(event) => { event.stopPropagation(); openRequest(row); }} variant="ghost">处理</Button>
    }
  ];

  return (
    <section className="product-detail__panel product-correction-requests" aria-label="待校正产品">
      <div className="product-correction-requests__heading">
        <div><h2>{`待校正产品 (${requests.length})`}</h2><p>销售导入发现没有对应产品时，会先生成申请编号；只有产品经理分配正式编码后才进入产品主数据。</p></div>
      </div>
      {message ? <FeedbackNotice tone={message.includes('失败') ? 'error' : 'info'}>{message}</FeedbackNotice> : null}
      {loading ? <LoadingState description="正在汇总销售侧提交的产品创建申请。" label="待校正产品加载中" skeleton={{ rows: 4, variant: 'table' }} /> : requests.length === 0 ? (
        <EmptyState description="销售侧找不到已有产品时，申请会自动出现在这里。" title="没有待处理的产品申请" />
      ) : (
        <DataTable columns={columns} onRowClick={openRequest} preferenceKey="products.correction-requests" rowKey="requestId" rows={requests} />
      )}
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', disabled: saving, onClick: () => setSelected(null) },
          { key: 'reject', label: '退回申请', disabled: saving, onClick: () => void reject() },
          { key: 'complete', label: '创建正式产品', loading: saving, loadingLabel: '正在创建', onClick: () => void complete(), variant: 'primary' }
        ]}
        onClose={() => !saving && setSelected(null)}
        open={Boolean(selected)}
        status="待维护"
        subtitle={selected ? `${selected.requestId} · 来源货品 ${selected.goodsCode}` : undefined}
        title="校正并创建产品"
        width="xl"
      >
        {selected && form ? (
          <div className="product-correction-requests__drawer">
            <FeedbackNotice title="申请编号不是产品编码" tone="warning">请在这里分配正式产品编码。系统会保留申请编号用于追溯，但不会把临时编号写入产品、库存或成本数据。</FeedbackNotice>
            <div className="product-correction-requests__grid">
              <label><span>正式产品编码</span><input autoComplete="off" className="ds-input" placeholder="例如 FZ-YMSY-001" value={form.productCode} onChange={(event) => update('productCode', event.target.value.toUpperCase())} /></label>
              <label><span>产品名称</span><input className="ds-input" value={form.productName} onChange={(event) => update('productName', event.target.value)} /></label>
              <label><span>品牌</span><Select ariaLabel="品牌" onValueChange={(value) => update('brandName', value)} options={catalog.brands.map((item) => ({ label: item.name, value: item.name }))} value={form.brandName} /></label>
              <label><span>分类</span><Select ariaLabel="分类" onValueChange={(value) => update('category', value)} options={catalog.categories.map((item) => ({ label: item.name, value: item.name }))} value={form.category} /></label>
              <label><span>规格</span><Select ariaLabel="规格" onValueChange={(value) => update('specification', value)} options={catalog.specifications.map((item) => ({ label: item.name, value: item.name }))} value={form.specification} /></label>
              <label><span>单位</span><input className="ds-input" value={form.unit} onChange={(event) => update('unit', event.target.value)} /></label>
              <label><span>生命周期</span><Select ariaLabel="生命周期" onValueChange={(value) => update('lifecycleStage', value)} options={catalog.lifecycleStages.map((item) => ({ label: item.name, value: item.name }))} value={form.lifecycleStage} /></label>
              <label><span>维护负责人</span><OwnerSelect options={catalog.owners} value={form.productOwner} onChange={(value) => update('productOwner', value)} /></label>
              <label className="product-correction-requests__wide"><span>备注</span><textarea className="ds-input" value={form.productNote} onChange={(event) => update('productNote', event.target.value)} /></label>
            </div>
            <section className="product-correction-requests__reject">
              <div><CornerUpLeft aria-hidden size={18} /><strong>需要销售重新确认？</strong></div>
              <label><span>退回原因</span><textarea className="ds-input" placeholder="例如：该货品应关联已有产品，请重新搜索。" value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} /></label>
            </section>
          </div>
        ) : null}
      </DetailDrawer>
    </section>
  );
}
