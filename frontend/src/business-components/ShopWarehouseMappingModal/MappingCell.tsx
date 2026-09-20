import { useRef, useState } from 'react';
import { Button, Input, Popover } from '@ds';
import type { WarehouseShopFieldValueRecord } from '../../api/services/platformShops';

type Props = {
  shopId: string;
  shop: string;
  warehouse: string;
  rows: WarehouseShopFieldValueRecord[];
  candidates: WarehouseShopFieldValueRecord[];
  drafts: Record<string, string>;
  canManage: boolean;
  saving: boolean;
  open: boolean;
  unavailable: string;
  shopName: (id: string) => string;
  onOpenChange: (open: boolean) => void;
  onAssign: (value: string) => void;
};

export function MappingCell({ shopId, shop, warehouse, rows, candidates, drafts, canManage, saving, open, unavailable, shopName, onOpenChange, onAssign }: Props) {
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLDivElement>(null);
  const owner = (row: WarehouseShopFieldValueRecord) => drafts[row.normalizedSourceShopValue] ?? row.shopId;
  const assigned = rows.filter((row) => owner(row) === shopId);
  const changed = rows.some((row) => owner(row) !== row.shopId && (owner(row) === shopId || row.shopId === shopId));
  const keyword = query.trim().toLocaleLowerCase();
  const visible = candidates.filter((row) => [row.sourceShopValue, ...row.sourceVariants, owner(row) ? shopName(owner(row)!) : '未匹配']
    .some((value) => value.toLocaleLowerCase().includes(keyword)));

  function finish() {
    onOpenChange(false);
    triggerRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }

  return <div className="shop-warehouse-mapping__field">
    {assigned.length ? <ul className="shop-warehouse-mapping__values" aria-label={`${shop} · ${warehouse}已有匹配`}>
      {assigned.map((row) => <li key={row.normalizedSourceShopValue}>{row.sourceShopValue}</li>)}
    </ul> : <span className="shop-warehouse-mapping__muted">暂无关联</span>}
    <div className="shop-warehouse-mapping__cell-actions" ref={triggerRef}>
      {canManage ? <Popover
        ariaLabel={`编辑匹配：${shop} · ${warehouse}`}
        contentClassName="shop-warehouse-mapping__editor"
        open={open}
        onOpenChange={(next) => { if (next) setQuery(''); onOpenChange(next); }}
        trigger={<Button variant="secondary" aria-label={`${assigned.length ? '编辑' : '添加关联'}：${shop} · ${warehouse}`} disabled={saving || candidates.length === 0} disabledReason={candidates.length ? undefined : unavailable}>{assigned.length ? '编辑' : '添加关联'}</Button>}
      >
        <div className="shop-warehouse-mapping__editor-heading"><strong>{shop}</strong><span>{warehouse} · 店铺名称／编码</span></div>
        <Input aria-label="搜索来源名称或编码" placeholder="搜索来源名称或编码" value={query} onChange={(event) => setQuery(event.target.value)} />
        <ul className="shop-warehouse-mapping__options ds-scrollarea" aria-label="仓库来源值">
          {visible.map((row) => {
            const currentOwner = owner(row);
            const selected = currentOwner === shopId;
            return <li key={row.normalizedSourceShopValue}>
              <div><strong>{row.sourceShopValue}</strong><span>{selected ? '已关联当前店铺' : currentOwner ? `当前归属：${shopName(currentOwner)}` : '未匹配'}</span></div>
              {selected ? <span className="shop-warehouse-mapping__muted">已关联</span> : <Button
                variant="secondary"
                disabled={saving}
                aria-label={`${currentOwner ? '转入' : '添加'} ${row.sourceShopValue}`}
                onClick={(event) => {
                  event.currentTarget.closest('[role="dialog"]')?.querySelector('input')?.focus({ preventScroll: true });
                  onAssign(row.normalizedSourceShopValue);
                }}
              >{currentOwner ? '转入' : '添加'}</Button>}
            </li>;
          })}
          {!visible.length ? <li className="shop-warehouse-mapping__muted">没有找到对应来源值，请调整搜索内容。</li> : null}
        </ul>
        <p className="shop-warehouse-mapping__muted">可添加多个来源值；转入只改变该来源的归属。调整暂存，统一保存后生效。</p>
        <div className="shop-warehouse-mapping__editor-actions"><Button onClick={finish} variant="secondary">完成</Button></div>
      </Popover> : null}
      {changed ? <span className="shop-warehouse-mapping__changed" role="status">未保存</span> : null}
    </div>
  </div>;
}
