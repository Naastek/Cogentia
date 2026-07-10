import type { AuditEntry, VersionNode } from '@ds/components';
import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type ChannelKey = 'weixin_video' | 'pdd' | 'tmall' | 'taobao' | 'douyin_shop' | 'jd' | 'xiaohongshu' | 'manual' | string;
export type QuoteLifecycle = 'active' | 'future' | 'expired' | 'voided' | string;
export type CommissionMode =
  | 'cps_percentage'
  | 'fixed_fee'
  | 'fixed_fee_plus_cps'
  | 'tiered_commission'
  | 'platform_hosted'
  | 'sample_barter'
  | 'none'
  | string;

export interface ChannelQuoteRecord extends Record<string, unknown> {
  id: string;
  quoteVersion?: string;
  quoteStatus: QuoteLifecycle;
  status?: string;
  channel: ChannelKey;
  channelLabel: string;
  shop: string;
  influencer?: string;
  campaign?: string;
  salesUnitCode: string;
  salesUnitName: string;
  productRef?: string;
  quotePrice?: number | null;
  floorPrice?: number | null;
  discountType?: string;
  discountValue?: string;
  belowFloor?: boolean;
  vsFloorPct?: number;
  commissionMode?: CommissionMode;
  commissionModeLabel?: string;
  commissionBase?: string;
  commissionRate?: number | null;
  fixedFee?: number | null;
  commissionEstimate?: number | null;
  settlementMethod?: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  ownerUser: string;
  settlementMonth: string;
  currentVersionId?: string;
  versions?: VersionNode[];
  auditLog?: AuditEntry[];
  action?: string;
}

export interface QuoteHistoryRecord extends Record<string, unknown> {
  id: string;
  quoteId: string;
  salesUnitCode: string;
  channel: ChannelKey;
  channelLabel: string;
  quoteVersion: string;
  quotePrice?: number | null;
  discount?: string;
  commissionMode?: CommissionMode;
  commissionModeLabel?: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status?: string;
  createdBy: string;
  changeReason: string;
}

export interface InfluencerCommissionRecord extends Record<string, unknown> {
  id: string;
  commissionMode: CommissionMode;
  commissionModeLabel: string;
  commissionBase: string;
  rate?: number | null;
  fixedFee?: number | null;
  tierSummary: string;
  settlementMethod: string;
  relatedChannel: string;
  relatedInfluencer: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status?: string;
}

export interface ChannelQuoteResource {
  kpi: {
    activeQuotes: number;
    belowFloorQuotes: number | null;
    averageQuotePrice: number | null;
    estimatedCommissionAmount: number | null;
    channelsCovered: number;
    influencersCovered: number;
  };
  quotes: ChannelQuoteRecord[];
  quoteHistory: QuoteHistoryRecord[];
  influencerCommissions: InfluencerCommissionRecord[];
}

export function buildChannelQuoteResource(
  quotes: ChannelQuoteRecord[],
  quoteHistory: QuoteHistoryRecord[],
  influencerCommissions: InfluencerCommissionRecord[]
): ChannelQuoteResource {
  const activeQuotes = quotes.filter((quote) => quote.quoteStatus === 'active' || quote.quoteStatus === 'future');
  const visibleQuotePrices = activeQuotes
    .map((quote) => quote.quotePrice)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const visibleCommissionAmounts = quotes
    .map((quote) => quote.commissionEstimate)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const estimatedCommissionAmount =
    visibleCommissionAmounts.length > 0 ? visibleCommissionAmounts.reduce((sum, value) => sum + value, 0) : null;
  const hasBelowFloorData = quotes.some((quote) => Object.prototype.hasOwnProperty.call(quote, 'belowFloor'));
  return {
    kpi: {
      activeQuotes: activeQuotes.length,
      belowFloorQuotes: hasBelowFloorData ? quotes.filter((quote) => quote.belowFloor).length : null,
      averageQuotePrice: visibleQuotePrices.length > 0 ? visibleQuotePrices.reduce((sum, value) => sum + value, 0) / visibleQuotePrices.length : null,
      estimatedCommissionAmount,
      channelsCovered: new Set(quotes.map((quote) => quote.channel)).size,
      influencersCovered: new Set(quotes.map((quote) => quote.influencer).filter(Boolean)).size
    },
    quotes,
    quoteHistory,
    influencerCommissions
  };
}

export function listChannelQuotes(): Promise<ApiResponse<ChannelQuoteRecord[]>> {
  return apiGet('/channel-quotes');
}

export function listQuoteHistory(): Promise<ApiResponse<QuoteHistoryRecord[]>> {
  return apiGet('/channel-quotes/history');
}

export function listInfluencerCommissionModes(): Promise<ApiResponse<InfluencerCommissionRecord[]>> {
  return apiGet('/channel-quotes/influencer-commissions');
}

export function createChannelQuote(input: Record<string, unknown>): Promise<ApiResponse<ChannelQuoteRecord>> {
  return apiPost('/channel-quotes', input);
}
