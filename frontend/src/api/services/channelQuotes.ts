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
  quotePrice: number;
  floorPrice: number;
  discountType?: string;
  discountValue?: string;
  belowFloor: boolean;
  vsFloorPct?: number;
  commissionMode?: CommissionMode;
  commissionModeLabel?: string;
  commissionBase?: string;
  commissionRate?: number | null;
  fixedFee?: number | null;
  commissionEstimate?: number;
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
  quotePrice: number;
  discount?: string;
  commissionMode?: CommissionMode;
  commissionModeLabel?: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  createdBy: string;
  changeReason: string;
}

export interface InfluencerCommissionRecord extends Record<string, unknown> {
  id: string;
  commissionMode: CommissionMode;
  commissionModeLabel: string;
  commissionBase: string;
  rate: number | null;
  fixedFee: number | null;
  tierSummary: string;
  settlementMethod: string;
  relatedChannel: string;
  relatedInfluencer: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
}

export interface ChannelQuoteResource {
  kpi: {
    activeQuotes: number;
    belowFloorQuotes: number;
    averageQuotePrice: number;
    estimatedCommissionAmount: number;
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
  const estimatedCommissionAmount = quotes.reduce((sum, quote) => sum + Number(quote.commissionEstimate ?? 0), 0);
  return {
    kpi: {
      activeQuotes: activeQuotes.length,
      belowFloorQuotes: quotes.filter((quote) => quote.belowFloor).length,
      averageQuotePrice: activeQuotes.length > 0 ? activeQuotes.reduce((sum, quote) => sum + Number(quote.quotePrice ?? 0), 0) / activeQuotes.length : 0,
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
