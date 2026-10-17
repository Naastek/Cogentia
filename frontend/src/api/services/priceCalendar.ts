import { apiGet, apiPost, apiPut } from '../client';
export type CalendarAudience = 'regular' | 'new' | 'returning';
export type PriceBasis = { kind: 'listing' | 'previous' } | { kind: 'step'; ruleId: string } | { kind: 'fixed'; amountCents: number };
export interface CalendarRule extends Record<string, unknown> {
  id: string; name: string; productIds: string[]; from: string; to: string; audiences: CalendarAudience[];
  kind: 'percent' | 'flat' | 'threshold' | 'price'; value: number; basis: PriceBasis;
  thresholdCents: number; thresholdBasis: PriceBasis; exclusiveGroup: string; archived: boolean;
}
export interface CalendarListing { id: string; productId: string; from: string; to: string; priceCents: number | null }
export interface CalendarPlan { listings: CalendarListing[]; rules: CalendarRule[] }
export interface CalendarDocument { shopId: string; version: number; plan: CalendarPlan; updatedAt: string | null; lockedMonths: string[]; archived: boolean }
export interface CalendarProduct { id: string; code: string; name: string; specification: string; brand: string; status: string }
export interface CalendarShop extends Record<string, unknown> { id: string; platform: string; name: string; status: string }
export interface CalendarCatalog { products: CalendarProduct[]; shops: CalendarShop[] }
export interface CalendarStep extends Record<string, unknown> {
  ruleId: string; name: string; status: 'applied' | 'skipped'; reason: string;
  beforeCents: number; basisCents: number | null; thresholdBasisCents: number | null;
  reductionCents: number; afterCents: number; kind: CalendarRule['kind']; value: number;
}
export interface CalendarCalculation { priceCents: number | null; listingCents: number | null; steps: CalendarStep[]; error: string | null }
export interface CalendarDay { date: string; scenarios: Record<CalendarAudience, CalendarCalculation> }
export const getCalendarCatalog = () => apiGet<CalendarCatalog>('/price-calendar/catalog');
export const getCalendarDocument = (shopId: string) => apiGet<CalendarDocument>(`/price-calendar/${encodeURIComponent(shopId)}`);
export const saveCalendarDocument = (shopId: string, expectedVersion: number, plan: CalendarPlan) => apiPut<CalendarDocument>(`/price-calendar/${encodeURIComponent(shopId)}`, { expectedVersion, plan });
export const previewCalendar = (shopId: string, plan: CalendarPlan, productId: string, from: string, to: string) =>
  apiPost<{ days: CalendarDay[] }>(`/price-calendar/${encodeURIComponent(shopId)}/preview`, { plan, productId, from, to });
