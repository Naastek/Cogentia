import { apiGet, apiPatch, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type ContentSourceKind = 'douyin_open' | 'oceanengine' | 'douyin_shop' | 'selected_alliance' | 'douyin_miniprogram' | 'manual' | string;
export type ContentOwnership = 'self_operated' | 'selected_alliance' | 'douyin_miniprogram';
export interface ContentOption { id: string; label: string; value?: string; type?: string; }
export interface ContentFreshness { latestAt?: string | null; status?: 'fresh' | 'delayed' | 'stale' | 'unavailable'; coverage?: string; missingReason?: string | null; }
export interface ContentMetric { views: number; likes?: number; comments?: number; shares?: number; completes?: number; adSpendCents?: number | null; paymentCents?: number | null; paymentRoi?: number | null; }
export interface ContentVideoRow extends Record<string, unknown> { id: string; title: string; coverUrl?: string | null; accountId?: string | null; accountName?: string | null; accountGroups?: string[]; creatorId?: string | null; creatorName?: string | null; ownerName?: string | null; ownership: ContentOwnership; productId?: string | null; productName?: string | null; promotionScenes?: string[]; promotionSceneIds?: string[]; labels?: string[]; labelIds?: string[]; reviewStatus?: string; promotionStatus?: string; note?: string | null; publishedAt?: string | null; status?: string; sourceKinds?: ContentSourceKind[]; identityStatus?: 'confirmed' | 'pending' | 'unmatched'; freshness?: ContentFreshness; metrics: ContentMetric; trend?: Array<{ date: string; views: number; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; identities?: Array<{ source: string; externalId: string; status?: string }>; updatedAt?: string | null; }
export interface ContentDashboard { summary: { videoCount: number; views: number; interactions: number; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null; }; trend: Array<{ date: string; views: number; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; groupRows: Array<{ key: string; label: string; videoCount: number; views: number; interactions: number; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; freshness?: ContentFreshness; coverage?: Array<{ label: string; value: string; status?: string }>; }
export interface ContentFilterOptions { accounts?: ContentOption[]; accountGroups?: ContentOption[]; products?: ContentOption[]; creators?: ContentOption[]; scenes?: ContentOption[]; labels?: ContentOption[]; sourceKinds?: ContentOption[]; owners?: ContentOption[]; }
export interface ContentVideoPage { rows: ContentVideoRow[]; total: number; canViewMetrics?: boolean; freshness?: ContentFreshness; }
export interface ContentSource { kind: ContentSourceKind; name: string; status: 'connected' | 'available' | 'unconfigured' | 'pending_verification' | 'error'; description: string; latestAt?: string | null; freshness: ContentFreshness; coverage?: string; }
export interface ContentSourceReadiness extends Record<string, unknown> {
  setupProgress: {
    developerIdentityVerified: boolean;
    applicationCreated: boolean;
    callbackConfigured: boolean;
    permissionsRequested: boolean;
  };
  updatedAt?: string | null;
}
export interface ContentSourceDataCoverage {
  mode: 'all_supported';
  scopes: Array<{ id: string; label: string; description: string }>;
}
export type ContentSourceConfigurationMode = 'standalone' | 'included' | 'manual';
export interface ContentSourceConfiguration {
  mode: ContentSourceConfigurationMode;
  groupKey: string;
  groupLabel: string;
  setupOwnerKey: ContentSourceKind | null;
  setupOwnerLabel: string | null;
  badgeLabel: string;
  summary: string;
  includedCapabilities: string[];
  sharedSetup: string[];
  additionalSetup: string[];
  officialReference: { label: string; url: string; verifiedAt: string | null } | null;
}
export interface ContentSourceApplicationField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder?: string;
  help?: string;
}
export interface ContentSourceSavedApplication {
  displayName: string;
  publicIdentifier: string;
  credentialConfigured: boolean;
  updatedAt: string | null;
}
export interface ContentSourceApplicationSetup {
  configurable: boolean;
  ownerSourceKey: ContentSourceKind | null;
  applicationLabel: string;
  credentialFields: ContentSourceApplicationField[];
  credentialConfigured: boolean;
  saved: ContentSourceSavedApplication | null;
  authorizationAvailable: boolean;
}
export type ContentSourceGuideInputKind = 'platform_input' | 'copy_to_cogentia' | 'secret_server_only';
export interface ContentSourceGuideInput {
  label: string;
  kind: ContentSourceGuideInputKind;
  description: string;
}
export interface ContentSourceGuideStep {
  key: string;
  progressKey: keyof ContentSourceReadiness['setupProgress'] | null;
  title: string;
  location: string;
  description: string;
  validation: string;
  actionUrl: string | null;
  actionLabel: string | null;
  blocker: string | null;
  completionMode: 'manual' | 'adapter';
  requiredInputs: ContentSourceGuideInput[];
}
export interface ContentSourceSetupGuide {
  status: 'verified' | 'unavailable' | 'manual';
  verifiedAt: string | null;
  summary: string;
  portal: { label: string; url: string | null; loginRequired: boolean };
  securityNotice: string | null;
  steps: ContentSourceGuideStep[];
}
export interface ContentSourceWithReadiness extends ContentSource {
  readiness: ContentSourceReadiness;
  dataCoverage: ContentSourceDataCoverage;
  configuration: ContentSourceConfiguration;
  applicationSetup: ContentSourceApplicationSetup;
  setupGuide: ContentSourceSetupGuide;
}
export interface ContentSyncRun extends Record<string, unknown> { id: string; sourceKind: ContentSourceKind; status: string; startedAt: string; completedAt?: string | null; summary?: string; }
export interface ContentSavedView { id: string; name: string; config: { filters?: Record<string, unknown>; groupBy?: string }; }
export interface ContentAccountGroup extends Record<string, unknown> { id: string; name: string; accountIds: string[]; }
export interface ContentDirectoryRow extends Record<string, unknown> { id: string; sourceId: string; entityKind: 'account' | 'creator'; name: string; handle?: string | null; type: string; groups: string[]; videoCount: number; freshnessAt?: string | null; status: string; }
export interface ContentAccountDirectory { accounts: ContentDirectoryRow[]; creators: ContentDirectoryRow[]; }

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => value && typeof value === 'object' ? value as Raw : {};
const jsonObject = (value: unknown): Raw => {
  if (typeof value !== 'string') return object(value);
  try { return object(JSON.parse(value)); } catch { return {}; }
};
const stringValue = (value: unknown) => typeof value === 'string' ? value : '';
const numberValue = (value: unknown) => typeof value === 'number' ? value : Number(value ?? 0) || 0;
const array = (value: unknown) => Array.isArray(value) ? value : [];
const option = (value: unknown): ContentOption => { const row = object(value); return { id: stringValue(row.id), label: stringValue(row.name ?? row.label ?? row.code ?? row.id), value: stringValue(row.id), type: stringValue(row.type) || undefined }; };
const labels = (value: unknown) => array(value).map((item) => typeof item === 'string' ? item : stringValue(object(item).name ?? object(item).label)).filter(Boolean);
const ids = (value: unknown) => array(value).map((item) => typeof item === 'string' ? item : stringValue(object(item).id)).filter(Boolean);
const coverageText = (value: unknown) => {
  const code = stringValue(value);
  return ({
    not_imported: '尚未导入数据',
    not_configured: '尚未配置数据源',
    not_available: '暂无可用指标',
    manual_only: '仅手工录入数据',
    partial: '部分数据已覆盖',
    complete: '数据覆盖完整'
  } as Record<string, string>)[code] ?? code;
};
const coverageStatusText = (value: unknown) => {
  const code = stringValue(value);
  return ({ connected: '已连接', pending_verification: '待验证', complete: '完整覆盖', partial: '部分覆盖', manual_only: '手工数据', not_available: '暂无指标', not_imported: '尚未导入', not_configured: '未配置' } as Record<string, string>)[code] ?? '待验证';
};
const paymentRoi = (spend: number | null, payment: number | null) => spend != null && spend > 0 && payment != null ? payment / spend : null;
function derivedFreshness(latestAt: string | null): ContentFreshness {
  if (!latestAt) return { latestAt: null, status: 'unavailable' };
  const age = Date.now() - new Date(latestAt).getTime();
  return { latestAt, status: age <= 6 * 60 * 60 * 1000 ? 'fresh' : age <= 48 * 60 * 60 * 1000 ? 'delayed' : 'stale' };
}

function normalizeVideo(value: unknown): ContentVideoRow {
  const row = object(value); const source = row.source; const sourceKinds = array(row.sourceKinds ?? row.sources ?? (source ? [source] : [])).map((item) => stringValue(typeof item === 'string' ? item : object(item).key ?? object(item).kind)).filter(Boolean);
  const rawOwnership = stringValue(row.ownership ?? row.ownershipType); const ownership: ContentOwnership = rawOwnership === 'selected_alliance' ? 'selected_alliance' : rawOwnership === 'miniprogram_promotion' || rawOwnership === 'miniprogram' || rawOwnership === 'douyin_miniprogram' ? 'douyin_miniprogram' : 'self_operated';
  const fresh = object(row.freshness); const identity = stringValue(row.identityStatus ?? row.mappingStatus);
  const latestAt = stringValue(fresh.latestAt ?? row.freshnessAt) || null;
  return { id: stringValue(row.id ?? row.videoId), title: stringValue(row.title ?? row.videoTitle ?? '未命名视频'), coverUrl: stringValue(row.coverUrl ?? row.cover_url) || null, accountId: stringValue(row.accountId) || null, accountName: stringValue(row.accountName), accountGroups: labels(row.accountGroups ?? row.groups), creatorId: stringValue(row.creatorId) || null, creatorName: stringValue(row.creatorName), ownerName: stringValue(row.ownerName ?? row.owner), ownership, productId: stringValue(row.productId) || null, productName: stringValue(row.productName), promotionScenes: labels(row.promotionScenes ?? row.scenes), promotionSceneIds: ids(row.promotionSceneIds ?? row.sceneIds ?? row.scenes), labels: labels(row.labels), labelIds: ids(row.labelIds ?? row.labels), reviewStatus: stringValue(row.reviewStatus), promotionStatus: stringValue(row.promotionStatus), note: stringValue(row.note) || null, publishedAt: stringValue(row.publishedAt) || null, status: stringValue(row.status), sourceKinds, identityStatus: identity === 'confirmed' ? 'confirmed' : identity === 'unmatched' ? 'unmatched' : 'pending', freshness: { ...derivedFreshness(latestAt), coverage: stringValue(fresh.coverage ?? row.coverage), missingReason: stringValue(fresh.missingReason) || null }, metrics: { views: numberValue(row.playCount ?? row.views), likes: numberValue(row.likeCount ?? row.likes), comments: numberValue(row.commentCount ?? row.comments), shares: numberValue(row.shareCount ?? row.shares), completes: numberValue(row.completeCount), adSpendCents: row.adSpendCents == null ? null : numberValue(row.adSpendCents), paymentCents: row.attributedPaymentCents == null && row.paymentCents == null ? null : numberValue(row.attributedPaymentCents ?? row.paymentCents), paymentRoi: row.paymentRoi == null ? null : numberValue(row.paymentRoi) }, updatedAt: stringValue(row.updatedAt) || null };
}
function normalizeResponse<T>(response: ApiResponse<unknown>, mapper: (data: unknown) => T): ApiResponse<T> { return { ...response, data: mapper(response.data) }; }
export async function getContentDashboard(params = '') { const response = await apiGet<unknown>(`/content/dashboard${params}`); return normalizeResponse(response, (value): ContentDashboard => { const row = object(value); const summary = object(row.summary); const freshness = object(row.freshness); const coverage = object(row.coverage); return { summary: { videoCount: numberValue(summary.videos ?? summary.videoCount), views: numberValue(summary.playCount ?? summary.views), interactions: numberValue(summary.likeCount) + numberValue(summary.commentCount) + numberValue(summary.shareCount), paymentRoi: summary.paymentRoi == null ? null : numberValue(summary.paymentRoi), adSpendCents: summary.adSpendCents == null ? null : numberValue(summary.adSpendCents), paymentCents: summary.attributedPaymentCents == null ? null : numberValue(summary.attributedPaymentCents) }, trend: array(row.trend).map((item) => { const point = object(item); const spend = point.adSpendCents == null ? null : numberValue(point.adSpendCents); const payment = point.attributedPaymentCents == null ? null : numberValue(point.attributedPaymentCents); return { date: stringValue(point.date), views: numberValue(point.playCount ?? point.views), paymentRoi: paymentRoi(spend, payment), adSpendCents: spend, paymentCents: payment }; }), groupRows: array(row.groupRows).map((item) => { const group = object(item); return { key: stringValue(group.key ?? group.value), label: stringValue(group.value ?? group.label ?? group.key), videoCount: numberValue(group.videos ?? group.videoCount), views: numberValue(group.playCount ?? group.views), interactions: numberValue(group.likeCount) + numberValue(group.commentCount) + numberValue(group.shareCount), paymentRoi: group.paymentRoi == null ? null : numberValue(group.paymentRoi), adSpendCents: group.adSpendCents == null ? null : numberValue(group.adSpendCents), paymentCents: group.attributedPaymentCents == null ? null : numberValue(group.attributedPaymentCents) }; }), freshness: { ...derivedFreshness(stringValue(freshness.latestAt) || null), coverage: coverageText(freshness.sources), missingReason: null }, coverage: [{ label: '数据覆盖', value: stringValue(coverage.note) || coverageText(coverage.status) || '暂无覆盖说明', status: coverageStatusText(coverage.status) }] }; }); }
export async function getContentVideos(params = '') { const response = await apiGet<unknown>(`/content/videos${params}`); return normalizeResponse(response, (value): ContentVideoPage => ({ rows: array(value).map(normalizeVideo), total: numberValue(response.meta?.total), canViewMetrics: false })); }
export async function getContentVideo(id: string) { const response = await apiGet<unknown>(`/content/videos/${encodeURIComponent(id)}`); return normalizeResponse(response, (value) => { const row = object(value); const video = normalizeVideo(row.video ?? row); return { ...video, promotionScenes: labels(row.scenes ?? video.promotionScenes), promotionSceneIds: ids(row.scenes ?? video.promotionSceneIds), labels: labels(row.labels ?? video.labels), labelIds: ids(row.labels ?? video.labelIds), trend: array(row.trend).map((item) => { const point = object(item); const spend = point.adSpendCents == null ? null : numberValue(point.adSpendCents); const payment = point.attributedPaymentCents == null ? null : numberValue(point.attributedPaymentCents); return { date: stringValue(point.date), views: numberValue(point.playCount ?? point.views), paymentRoi: paymentRoi(spend, payment), adSpendCents: spend, paymentCents: payment }; }), identities: array(row.identities).map((item) => { const identity = object(item); return { source: stringValue(identity.sourceKey ?? identity.source), externalId: stringValue(identity.externalVideoId ?? identity.externalId ?? identity.id), status: stringValue(identity.status) }; }) }; }); }
export async function patchContentVideo(id: string, body: Record<string, unknown>) { await apiPatch<unknown>(`/content/videos/${encodeURIComponent(id)}`, body); return getContentVideo(id); }
export async function getContentFilterOptions() { const response = await apiGet<unknown>('/content/filter-options'); return normalizeResponse(response, (value): ContentFilterOptions => { const row = object(value); return { accounts: array(row.accounts).map(option), accountGroups: array(row.groups ?? row.accountGroups).map(option), creators: array(row.creators).map(option), products: array(row.products).map(option), scenes: array(row.scenes).map(option), labels: array(row.labels).map(option), sourceKinds: array(row.sourceKinds).map(option), owners: array(row.owners).map(option) }; }); }
export async function getContentAccounts() { const response = await apiGet<unknown>('/content/accounts'); return normalizeResponse(response, (value): ContentAccountDirectory => { const directory = object(value); return { accounts: array(directory.rows).map((item): ContentDirectoryRow => { const row = object(item); return { id: stringValue(row.id), sourceId: stringValue(row.id), entityKind: 'account', name: stringValue(row.accountName), handle: stringValue(row.accountHandle) || null, type: stringValue(row.platform) || 'douyin', groups: labels(row.groups), videoCount: numberValue(row.videoCount), freshnessAt: stringValue(row.freshnessAt) || null, status: stringValue(row.status) }; }), creators: array(directory.creators).map((item): ContentDirectoryRow => { const row = object(item); const sourceId = stringValue(row.id); return { id: `creator:${sourceId}`, sourceId, entityKind: 'creator', name: stringValue(row.creatorName), handle: stringValue(row.creatorHandle) || null, type: stringValue(row.creatorType), groups: [], videoCount: numberValue(row.videoCount), freshnessAt: stringValue(row.freshnessAt) || null, status: stringValue(row.status) }; }) }; }); }
export async function getContentAccountGroups() { const response = await apiGet<unknown>('/content/account-groups'); return normalizeResponse(response, (value) => array(object(value).rows ?? value).map((item) => { const row = object(item); return { id: stringValue(row.id), name: stringValue(row.name), accountIds: array(row.accountIds).map(stringValue) } as ContentAccountGroup; })); }
export function createContentAccountGroup(body: { name: string; accountIds: string[] }) { return apiPost<ContentAccountGroup>('/content/account-groups', body); }
export function patchContentAccountGroup(id: string, body: { name?: string; accountIds?: string[] }) { return apiPatch<ContentAccountGroup>(`/content/account-groups/${encodeURIComponent(id)}`, body); }
const defaultReadiness = (): ContentSourceReadiness => ({
  setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false },
  updatedAt: null
});
function normalizeSourceReadiness(value: unknown): ContentSourceReadiness {
  const outer = object(value); const row = object(outer.readiness ?? outer); const setupProgress = object(row.setupProgress);
  return {
    setupProgress: {
      developerIdentityVerified: Boolean(setupProgress.developerIdentityVerified),
      applicationCreated: Boolean(setupProgress.applicationCreated),
      callbackConfigured: Boolean(setupProgress.callbackConfigured),
      permissionsRequested: Boolean(setupProgress.permissionsRequested)
    },
    updatedAt: stringValue(row.updatedAt) || null
  };
}
function normalizeDataCoverage(value: unknown): ContentSourceDataCoverage {
  const row = object(value);
  return { mode: 'all_supported', scopes: array(row.scopes).map((item) => { const scope = object(item); return { id: stringValue(scope.id), label: stringValue(scope.label), description: stringValue(scope.description) }; }).filter((scope) => Boolean(scope.id && scope.label)) };
}
function normalizeSourceConfiguration(value: unknown, sourceKind: ContentSourceKind, sourceName: string): ContentSourceConfiguration {
  const row = object(value);
  const rawMode = stringValue(row.mode);
  const mode: ContentSourceConfigurationMode = rawMode === 'included' || rawMode === 'manual' ? rawMode : 'standalone';
  const officialReference = object(row.officialReference);
  const officialUrl = stringValue(officialReference.url);
  return {
    mode,
    groupKey: stringValue(row.groupKey) || `${mode}:${sourceKind}`,
    groupLabel: stringValue(row.groupLabel) || sourceName || '独立数据源',
    setupOwnerKey: stringValue(row.setupOwnerKey) || (mode === 'standalone' ? sourceKind : null),
    setupOwnerLabel: stringValue(row.setupOwnerLabel) || (mode === 'standalone' ? sourceName : null),
    badgeLabel: stringValue(row.badgeLabel) || (mode === 'included' ? '复用已有应用' : mode === 'manual' ? '无需平台配置' : '单独配置'),
    summary: stringValue(row.summary) || '当前未提供经过验证的跨来源配置复用关系；请按独立数据源处理。',
    includedCapabilities: labels(row.includedCapabilities),
    sharedSetup: labels(row.sharedSetup),
    additionalSetup: labels(row.additionalSetup),
    officialReference: officialUrl ? { label: stringValue(officialReference.label) || '查看官方说明', url: officialUrl, verifiedAt: stringValue(officialReference.verifiedAt) || null } : null
  };
}
function normalizeApplicationSetup(value: unknown, sourceKind: ContentSourceKind): ContentSourceApplicationSetup {
  const row = object(value);
  const rawSaved = object(row.saved);
  const savedDisplayName = stringValue(rawSaved.displayName);
  const savedPublicIdentifier = stringValue(rawSaved.publicIdentifier);
  const savedCredentialConfigured = rawSaved.credentialConfigured === true;
  return {
    configurable: row.configurable === true,
    ownerSourceKey: stringValue(row.ownerSourceKey) || (row.configurable === true ? sourceKind : null),
    applicationLabel: stringValue(row.applicationLabel) || '平台应用',
    credentialConfigured: row.credentialConfigured === true,
    credentialFields: array(row.credentialFields).map((item): ContentSourceApplicationField => {
      const field = object(item);
      return {
        key: stringValue(field.key),
        label: stringValue(field.label),
        secret: field.secret === true,
        required: field.required !== false,
        placeholder: stringValue(field.placeholder),
        help: stringValue(field.help)
      };
    }).filter((field) => Boolean(field.key && field.label)),
    saved: savedDisplayName && savedPublicIdentifier && savedCredentialConfigured ? {
      displayName: savedDisplayName,
      publicIdentifier: savedPublicIdentifier,
      credentialConfigured: true,
      updatedAt: stringValue(rawSaved.updatedAt) || null
    } : null,
    // Missing or unknown server fields must never enable an authorization CTA.
    authorizationAvailable: row.authorizationAvailable === true
  };
}
function normalizeSetupGuide(value: unknown): ContentSourceSetupGuide {
  const row = object(value);
  const progressKeys = new Set<keyof ContentSourceReadiness['setupProgress']>(['developerIdentityVerified', 'applicationCreated', 'callbackConfigured', 'permissionsRequested']);
  const inputKinds = new Set<ContentSourceGuideInputKind>(['platform_input', 'copy_to_cogentia', 'secret_server_only']);
  return {
    status: row.status === 'verified' || row.status === 'manual' ? row.status : 'unavailable',
    verifiedAt: stringValue(row.verifiedAt) || null,
    summary: stringValue(row.summary),
    portal: (() => { const portal = object(row.portal); return { label: stringValue(portal.label), url: stringValue(portal.url) || null, loginRequired: Boolean(portal.loginRequired) }; })(),
    securityNotice: stringValue(row.securityNotice) || null,
    steps: array(row.steps).map((item): ContentSourceGuideStep => {
      const step = object(item); const progressKey = stringValue(step.progressKey);
      return {
        key: stringValue(step.key), progressKey: progressKeys.has(progressKey as keyof ContentSourceReadiness['setupProgress']) ? progressKey as keyof ContentSourceReadiness['setupProgress'] : null,
        title: stringValue(step.title), location: stringValue(step.location), description: stringValue(step.description), validation: stringValue(step.validation),
        actionUrl: stringValue(step.actionUrl) || null, actionLabel: stringValue(step.actionLabel) || null, blocker: stringValue(step.blocker) || null,
        completionMode: step.completionMode === 'manual' ? 'manual' : 'adapter',
        requiredInputs: array(step.requiredInputs).map((input): ContentSourceGuideInput => { const entry = object(input); const kind = stringValue(entry.kind); return { label: stringValue(entry.label), kind: inputKinds.has(kind as ContentSourceGuideInputKind) ? kind as ContentSourceGuideInputKind : 'secret_server_only', description: stringValue(entry.description) }; }).filter((input) => Boolean(input.label))
      };
    }).filter((step) => Boolean(step.key && step.title))
  };
}
export async function getContentSources() {
  const response = await apiGet<unknown>('/content/sources');
  return normalizeResponse(response, (value) => array(value).map((item): ContentSourceWithReadiness => {
    const row = object(item);
    const kind = stringValue(row.key ?? row.kind);
    const name = stringValue(row.label ?? row.name);
    const rawStatus = stringValue(row.status);
    const status: ContentSource['status'] = rawStatus === 'available' ? 'available' : rawStatus === 'connected' ? 'connected' : rawStatus === 'pending_verification' ? 'pending_verification' : rawStatus === 'error' ? 'error' : 'unconfigured';
    const latestAt = stringValue(row.freshnessAt) || null;
    return {
      kind,
      name,
      status,
      description: stringValue(row.capability ?? row.description),
      latestAt,
      freshness: status === 'connected' || status === 'available' ? derivedFreshness(latestAt) : { latestAt, status: 'unavailable' },
      coverage: coverageText(row.coverage) || stringValue(row.capability),
      readiness: row.readiness ? normalizeSourceReadiness(row.readiness) : defaultReadiness(),
      dataCoverage: normalizeDataCoverage(row.dataCoverage),
      configuration: normalizeSourceConfiguration(row.configuration, kind, name),
      applicationSetup: normalizeApplicationSetup(row.applicationSetup, kind),
      setupGuide: normalizeSetupGuide(row.setupGuide)
    };
  }));
}
export async function saveContentSourceApplication(sourceKey: string, body: { displayName: string; fields: Record<string, string> }) {
  return apiPost<unknown>(`/content/sources/${encodeURIComponent(sourceKey)}/application`, body);
}
export async function saveContentSourceReadiness(sourceKey: string, readiness: ContentSourceReadiness) {
  const body = { setupProgress: readiness.setupProgress };
  const response = await apiPost<unknown>(`/content/sources/${encodeURIComponent(sourceKey)}/readiness`, body);
  return normalizeResponse(response, normalizeSourceReadiness);
}
export async function getContentSyncRuns() { const response = await apiGet<unknown>('/content/sync-runs'); return normalizeResponse(response, (value) => array(object(value).rows).map((item): ContentSyncRun => { const row = object(item); return { id: stringValue(row.id), sourceKind: stringValue(row.sourceKey ?? row.sourceKind), status: stringValue(row.status), startedAt: stringValue(row.startedAt), completedAt: stringValue(row.finishedAt) || null, summary: stringValue(row.summary ?? row.message) }; })); }
export async function getContentSavedViews() { const response = await apiGet<unknown>('/content/saved-views'); return normalizeResponse(response, (value) => array(object(value).rows).map((item): ContentSavedView => { const row = object(item); return { id: stringValue(row.id), name: stringValue(row.name), config: jsonObject(row.config) as ContentSavedView['config'] }; })); }
export async function createContentSavedView(body: { name: string; viewKind: 'videos' | 'dashboard'; config: Record<string, unknown>; isShared?: boolean }) { const response = await apiPost<unknown>('/content/saved-views', body); return normalizeResponse(response, (value): ContentSavedView => { const row = object(value); const returnedConfig = object(row.config); return { id: stringValue(row.id), name: stringValue(row.name) || body.name, config: (Object.keys(returnedConfig).length ? returnedConfig : body.config) as ContentSavedView['config'] }; }); }
export async function createContentLabel(name: string) { const response = await apiPost<unknown>('/content/labels', { name }); return normalizeResponse(response, option); }
