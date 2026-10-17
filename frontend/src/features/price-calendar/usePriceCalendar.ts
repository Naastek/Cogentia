import { useCallback, useEffect, useRef, useState } from 'react';
import { notification } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import { getCalendarCatalog, getCalendarDocument, previewCalendar, saveCalendarDocument, type CalendarCatalog, type CalendarDay, type CalendarDocument, type CalendarPlan } from '../../api/services/priceCalendar';
import { calendarErrorMessage, dependencyIssue } from './calendarModel';

const emptyPlan: CalendarPlan = { listings: [], rules: [] };
export function usePriceCalendar(enabled: boolean, range: { from: string; to: string }) {
  const [catalog, setCatalog] = useState<CalendarCatalog>({ products: [], shops: [] });
  const [documents, setDocuments] = useState<Record<string, CalendarDocument>>({});
  const [drafts, setDrafts] = useState<Record<string, CalendarPlan>>({});
  const [shopId, setShopId] = useState('');
  const [productId, setProductId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0), previewGeneration = useRef(0);
  const plan = drafts[shopId] ?? emptyPlan;
  const document = documents[shopId];
  const issue = dependencyIssue(plan.rules);
  const dirtyShops = Object.keys(drafts).filter(id => JSON.stringify(drafts[id]) !== JSON.stringify(documents[id]?.plan));
  const load = useCallback(async () => {
    if (!enabled) return;
    const request = ++generation.current;
    setLoading(true); setLoadError(null);
    try {
      const { data } = await getCalendarCatalog();
      const loaded = await Promise.all(data.shops.map(shop => getCalendarDocument(shop.id)));
      if (request !== generation.current) return;
      setCatalog(data);
      setDocuments(Object.fromEntries(loaded.map(row => [row.data.shopId, row.data])));
      setDrafts(Object.fromEntries(loaded.map(row => [row.data.shopId, row.data.plan])));
      setShopId(current => data.shops.some(shop => shop.id === current) ? current : data.shops[0]?.id ?? '');
      setProductId(current => data.products.some(product => product.id === current) ? current : data.products[0]?.id ?? '');
    } catch (error) { if (request === generation.current) setLoadError(appApiErrorMessage(error, '产品及店铺目录加载失败。')); }
    finally { if (request === generation.current) setLoading(false); }
  }, [enabled]);
  const invalidate = useCallback(() => { generation.current++; previewGeneration.current++; }, []);
  useEffect(() => { void load(); return invalidate; }, [load, invalidate]);
  useEffect(() => {
    const request = ++previewGeneration.current;
    let cancelled = false;
    setDays([]); setPreviewError(null); setPreviewLoading(false);
    if (!enabled || loading || !document || !productId || issue) return;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      void previewCalendar(shopId, plan, productId, range.from, range.to).then(result => {
        if (!cancelled && request === previewGeneration.current) setDays(result.data.days);
      }).catch(error => {
        if (!cancelled && request === previewGeneration.current) setPreviewError(calendarErrorMessage(error, plan));
      }).finally(() => { if (!cancelled && request === previewGeneration.current) setPreviewLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timer); cancelled = true; };
  }, [enabled, loading, document, productId, shopId, plan, range.from, range.to, issue]);
  function changePlan(next: CalendarPlan) { setDrafts(current => ({ ...current, [shopId]: next })); }
  async function save() {
    if (!document || saving) return;
    setSaving(true);
    try {
      const result = await saveCalendarDocument(shopId, document.version, plan);
      setDocuments(current => ({ ...current, [result.data.shopId]: result.data }));
      setDrafts(current => ({ ...current, [result.data.shopId]: result.data.plan }));
      notification.success('价格日历已保存。');
    } catch (error) { notification.error(calendarErrorMessage(error, plan)); }
    finally { setSaving(false); }
  }
  return { catalog, documents, drafts, shopId, setShopId, productId, setProductId, loading, loadError, days,
    previewLoading, previewError, saving, plan, document, issue, dirtyShops, load, changePlan, save };
}
