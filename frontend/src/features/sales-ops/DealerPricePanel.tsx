import { useEffect, useMemo, useState } from 'react';
import { DataTable, EmptyState, ErrorState, LoadingSkeleton, Select, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { usePermission } from '@lib/permission';
import {
  archiveDealerPrice,
  createDealerPrice,
  listDealerPrices,
  type DealerPriceRecord
} from '../../api/services/salesData';
import { listSalesUnits, type ProductTableRow } from '../../api/services/products';
import './DealerPricePanel.css';

type PriceForm = {
  salesUnitId: string;
  priceDecimal: string;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string;
};

const emptyForm: PriceForm = { salesUnitId: '', priceDecimal: '', effectiveFrom: '', effectiveTo: '', reason: '' };

function exactCents(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = Number(BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function formatPrice(cents: number | null) {
  return cents === null ? '已脱敏' : `¥${(cents / 100).toFixed(2)}`;
}

function displaySalesUnit(row: ProductTableRow) {
  return {
    id: String(row.salesUnitId ?? row.id ?? ''),
    code: String(row.salesUnitCode ?? row.salesUnitId ?? row.id ?? ''),
    name: String(row.name ?? row.salesUnitCode ?? row.salesUnitId ?? '')
  };
}

export function DealerPricePanel({ shopId, shopType, futureWriteApis = false }: { shopId: string; shopType: string; futureWriteApis?: boolean }) {
  const canManage = usePermission('dealerPrice.manage');
  const [prices, setPrices] = useState<DealerPriceRecord[]>([]);
  const [salesUnits, setSalesUnits] = useState<ProductTableRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<PriceForm>(emptyForm);

  useEffect(() => {
    if (!shopId || shopType !== 'dealer') {
      setPrices([]);
      setSalesUnits([]);
      setLoading(false);
      setError(null);
      return undefined;
    }
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([listDealerPrices(shopId), canManage ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] })])
      .then(([priceResponse, salesUnitResponse]) => {
        if (!mounted) return;
        setPrices(priceResponse.data);
        setSalesUnits(salesUnitResponse.data.filter((row) => row.status === '启用' || row.status === 'active'));
      })
      .catch((loadError) => {
        if (mounted) setError(loadError instanceof Error ? loadError.message : '经销商 SKU 价格加载失败。');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [canManage, shopId, shopType]);

  const rows = useMemo(
    () => prices.map((price) => ({
      ...price,
      priceLabel: formatPrice(price.priceCents),
      effectiveRange: `${price.effectiveFrom} 至 ${price.effectiveTo ?? '长期'}`,
      versionLabel: `V${price.version}`,
      statusLabel: price.status === 'active' ? '启用' : '已归档',
      displayReason: price.status === 'archived' && price.archiveReason ? `${price.reason}；归档：${price.archiveReason}` : price.reason,
      actions: ''
    })),
    [prices]
  );

  const columns: Array<Column<(typeof rows)[number]>> = [
    { key: 'salesUnitCode', title: 'SKU', sortable: true, width: 120 },
    { key: 'salesUnitName', title: '商品名称', sortable: true },
    { key: 'priceLabel', title: '价格', sortable: true, width: 110 },
    { key: 'effectiveRange', title: '生效区间', width: 190 },
    {
      key: 'statusLabel',
      title: '状态',
      width: 90,
      render: (row) => <StatusBadge label={row.statusLabel} size="sm" status={row.status === 'active' ? 'active' : 'locked'} />
    },
    { key: 'versionLabel', title: '版本', width: 70 },
    { key: 'displayReason', title: '原因' },
    ...(canManage && futureWriteApis
      ? ([{
          key: 'actions',
          title: '操作',
          width: 90,
          render: (row) => row.status === 'active' ? (
            <button className="ds-button" disabled={saving} onClick={() => void archivePrice(row.id)} type="button">归档</button>
          ) : null
        }] as Array<Column<(typeof rows)[number]>>)
      : [])
  ];

  async function savePrice() {
    const priceCents = exactCents(form.priceDecimal);
    if (!form.salesUnitId || priceCents === null || !form.effectiveFrom || !form.reason.trim()) {
      setMessage('请填写商品、精确到分且大于 0 的价格、生效日期和价格原因。');
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const response = await createDealerPrice(shopId, {
        salesUnitId: form.salesUnitId,
        priceCents,
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || null,
        reason: form.reason.trim()
      });
      setPrices((current) => [response.data, ...current]);
      setEditing(false);
      setForm(emptyForm);
      setMessage('经销商价格版本已保存');
    } catch (saveError) {
      setMessage(saveError instanceof Error ? saveError.message : '经销商价格版本保存失败。');
    } finally {
      setSaving(false);
    }
  }

  async function archivePrice(priceId: string) {
    setSaving(true);
    setMessage(null);
    try {
      const response = await archiveDealerPrice(priceId, '手工归档');
      setPrices((current) => current.map((price) => price.id === priceId ? response.data : price));
      setMessage('经销商价格版本已归档');
    } catch (archiveError) {
      setMessage(archiveError instanceof Error ? archiveError.message : '经销商价格版本归档失败。');
    } finally {
      setSaving(false);
    }
  }

  if (shopType !== 'dealer') {
    return (
      <section aria-label="经销商 SKU 价格" className="dealer-price-panel">
        <EmptyState title="仅经销商店铺维护 SKU 价格" description="自营店铺销售额按仓库销售额字段规则计算。" />
      </section>
    );
  }

  return (
    <section aria-label="经销商 SKU 价格" className="dealer-price-panel">
      <div className="dealer-price-panel__header">
        <div>
          <h2>经销商 SKU 价格</h2>
          <p className="ds-value ds-value--muted">价格按左闭右开生效区间匹配；历史版本只归档、不删除。</p>
        </div>
        {canManage && futureWriteApis ? (
          <button className="ds-button ds-button--primary" disabled={editing || saving} onClick={() => setEditing(true)} type="button">新增价格版本</button>
        ) : null}
      </div>

      {canManage && !futureWriteApis ? (
        <div className="core-page__visibility-impact" role="note">
          <strong>经销商价格写入尚未开放</strong>
          <span>当前仅可查看；通过上线验收并开启未来写能力后才能新增或归档。</span>
        </div>
      ) : null}

      {editing ? (
        <div className="dealer-price-panel__form">
          <label>
            <span>商品</span>
            <Select
              ariaLabel="商品"
              onValueChange={(salesUnitId) => setForm((current) => ({ ...current, salesUnitId }))}
              options={salesUnits.map((row) => {
                const unit = displaySalesUnit(row);
                return { label: `${unit.code} / ${unit.name}`, value: unit.id };
              })}
              placeholder="请选择商品"
              value={form.salesUnitId}
            />
          </label>
          <label><span>价格（元）</span><input aria-label="价格（元）" className="ds-input" inputMode="decimal" onChange={(event) => setForm((current) => ({ ...current, priceDecimal: event.target.value }))} value={form.priceDecimal} /></label>
          <label><span>生效日期</span><input aria-label="生效日期" className="ds-input" onChange={(event) => setForm((current) => ({ ...current, effectiveFrom: event.target.value }))} type="date" value={form.effectiveFrom} /></label>
          <label><span>结束日期（可选）</span><input aria-label="结束日期（可选）" className="ds-input" onChange={(event) => setForm((current) => ({ ...current, effectiveTo: event.target.value }))} type="date" value={form.effectiveTo} /></label>
          <label className="dealer-price-panel__reason"><span>价格原因</span><input aria-label="价格原因" className="ds-input" onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} value={form.reason} /></label>
          <div className="dealer-price-panel__form-actions">
            <button className="ds-button ds-button--primary" disabled={saving} onClick={() => void savePrice()} type="button">保存价格版本</button>
            <button className="ds-button" disabled={saving} onClick={() => setEditing(false)} type="button">取消</button>
          </div>
        </div>
      ) : null}

      {message ? <span className="ds-value ds-value--muted" role="status">{message}</span> : null}
      {loading ? <LoadingSkeleton rows={3} variant="table" /> : error ? (
        <ErrorState description={error} errorCode="DEALER_PRICES_LOAD_FAILED" />
      ) : (
        <DataTable columns={columns} density="compact" emptyState={{ title: '尚未配置经销商 SKU 价格', description: '新增价格版本后，系统会按订单付款日期匹配店铺与商品价格。' }} rowKey="id" rows={rows} toolbar={{ densityToggle: true }} />
      )}
    </section>
  );
}
