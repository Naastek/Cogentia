import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, type PostgresExecutor } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { pathToFileURL } from 'node:url';

const prefix = '本地验收·内容管理·';
const sourceKey = 'manual';

export function assertLocalFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_CONTENT_MANAGEMENT_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_CONTENT_MANAGEMENT_FIXTURE=YES for the explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid local acceptance-fixture target.');
  }
  const host = environment.PGHOST?.trim();
  const database = environment.PGDATABASE?.trim();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1, localhost, or ::1.');
  }
  const isCogentiaLocalDatabase = database != null
    && /^cogentia(?:[-_][a-z0-9]+)*[-_]local$/i.test(database)
    && !/(staging|prod|production)/i.test(database);
  if (!isCogentiaLocalDatabase) {
    throw new Error('Refusing to run. PGDATABASE must be a Cogentia-owned local database such as cogentia-local or cogentia_content_local.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. Use explicit local PGHOST/PGDATABASE variables; DATABASE_URL is not accepted by this fixture.');
  }
}

async function upsert(executor: PostgresExecutor, sql: string, values: readonly unknown[]) {
  await executor.query(sql, values);
}

const days = Array.from({ length: 21 }, (_, index) => `2026-08-${String(index + 1).padStart(2, '0')}`);

async function seedFixture(executor: PostgresExecutor, productId: string) {
  const now = new Date().toISOString();
  const accounts = [
    ['本地验收·内容管理·account-001', `${prefix}花生酱主号`, 'fuzhi_peanutbutter'],
    ['本地验收·内容管理·account-002', `${prefix}薯条食谱号`, 'fuzhi_fries'],
    ['本地验收·内容管理·account-003', `${prefix}达人分销归集号`, 'fuzhi_creator_hub']
  ] as const;
  for (const [id, name, handle] of accounts) {
    await upsert(executor, `INSERT INTO content_accounts (id, platform, account_name, account_handle, status, data_json)
      VALUES ($1, 'douyin', $2, $3, 'active', $4::jsonb)
      ON CONFLICT (id) DO UPDATE SET account_name=EXCLUDED.account_name, account_handle=EXCLUDED.account_handle, status='active', data_json=EXCLUDED.data_json, updated_at=CURRENT_TIMESTAMP`,
    [id, name, handle, JSON.stringify({ fixture: true, source: 'manual', note: `${prefix}仅用于本机验收` })]);
  }

  const groups = [
    ['本地验收·内容管理·group-001', `${prefix}自营账号组`, [accounts[0][0], accounts[1][0]]],
    ['本地验收·内容管理·group-002', `${prefix}达人与分销组`, [accounts[2][0], accounts[1][0]]]
  ] as const;
  for (const [id, name, accountIds] of groups) {
    await upsert(executor, `INSERT INTO content_account_groups (id, name, status, data_json) VALUES ($1, $2, 'active', $3::jsonb)
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, status='active', data_json=EXCLUDED.data_json, updated_at=CURRENT_TIMESTAMP`,
    [id, name, JSON.stringify({ fixture: true })]);
    for (const accountId of accountIds) {
      await upsert(executor, 'INSERT INTO content_account_group_members (group_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, accountId]);
    }
  }

  const creators = [
    ['本地验收·内容管理·creator-001', `${prefix}精选联盟达人·阿禾`, 'fixture_creator_ahe', 'selected_alliance'],
    ['本地验收·内容管理·creator-002', `${prefix}小程序推广达人·小满`, 'fixture_creator_xiaoman', 'douyin_miniprogram']
  ] as const;
  for (const [id, name, handle, type] of creators) {
    await upsert(executor, `INSERT INTO content_creators (id, creator_name, creator_handle, creator_type, status, data_json) VALUES ($1, $2, $3, $4, 'active', $5::jsonb)
      ON CONFLICT (id) DO UPDATE SET creator_name=EXCLUDED.creator_name, creator_handle=EXCLUDED.creator_handle, creator_type=EXCLUDED.creator_type, status='active', data_json=EXCLUDED.data_json, updated_at=CURRENT_TIMESTAMP`,
    [id, name, handle, type, JSON.stringify({ fixture: true, authorization: 'not_connected' })]);
  }

  const scenes = [
    ['本地验收·内容管理·scene-001', `${prefix}新品种草`],
    ['本地验收·内容管理·scene-002', `${prefix}店播引流`],
    ['本地验收·内容管理·scene-003', `${prefix}达人分销`]
  ] as const;
  for (const [id, name] of scenes) {
    await upsert(executor, `INSERT INTO content_promotion_scenes (id, name, status) VALUES ($1, $2, 'active')
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, status='active'`, [id, name]);
  }
  const labels = [
    ['本地验收·内容管理·label-001', `${prefix}重点素材`, '#2f6fed'],
    ['本地验收·内容管理·label-002', `${prefix}待确认归因`, '#b7791f'],
    ['本地验收·内容管理·label-003', `${prefix}可放大`, '#16806a']
  ] as const;
  for (const [id, name, color] of labels) {
    await upsert(executor, `INSERT INTO content_labels (id, name, color, status) VALUES ($1, $2, $3, 'active')
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, color=EXCLUDED.color, status='active'`, [id, name, color]);
  }

  const videos = [
    ['本地验收·内容管理·video-001', `${prefix}花生酱早餐三明治`, accounts[0][0], null, 'self_operated', productId, 'confirmed', 'approved', '2026-08-01T09:00:00.000Z', 'video-thumbnail-peanut-butter.png', [scenes[0][0], scenes[1][0]], [labels[0][0], labels[2][0]]],
    ['本地验收·内容管理·video-002', `${prefix}薯条空气炸锅教程`, accounts[1][0], null, 'self_operated', productId, 'confirmed', 'pending', '2026-08-03T10:00:00.000Z', 'video-thumbnail-fries.png', [scenes[1][0]], [labels[0][0]]],
    ['本地验收·内容管理·video-003', `${prefix}精选联盟试吃分享`, accounts[2][0], creators[0][0], 'selected_alliance', productId, 'confirmed', 'approved', '2026-08-05T12:00:00.000Z', 'video-thumbnail-chickpea.png', [scenes[0][0], scenes[2][0]], [labels[2][0]]],
    ['本地验收·内容管理·video-004', `${prefix}小程序任务开箱`, accounts[2][0], creators[1][0], 'douyin_miniprogram', null, 'pending_mapping', 'pending', '2026-08-07T13:00:00.000Z', 'video-thumbnail-peanut-butter.png', [scenes[2][0]], [labels[1][0]]],
    ['本地验收·内容管理·video-005', `${prefix}达人薯条搭配`, accounts[1][0], creators[0][0], 'selected_alliance', productId, 'confirmed', 'approved', '2026-08-09T14:00:00.000Z', 'video-thumbnail-fries.png', [scenes[1][0], scenes[2][0]], [labels[0][0], labels[1][0]]]
  ] as const;
  for (const [id, title, accountId, creatorId, ownershipType, videoProductId, promotionStatus, reviewStatus, publishedAt, thumbnail, sceneIds, labelIds] of videos) {
    await upsert(executor, `INSERT INTO content_videos (id, title, account_id, creator_id, ownership_type, product_id, promotion_status, review_status, owner_name, published_at, cover_url, source_primary, source_fresh_at, note, status, data_json)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'manual',$12,$13,'active',$14::jsonb)
      ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, account_id=EXCLUDED.account_id, creator_id=EXCLUDED.creator_id, ownership_type=EXCLUDED.ownership_type, product_id=EXCLUDED.product_id, promotion_status=EXCLUDED.promotion_status, review_status=EXCLUDED.review_status, owner_name=EXCLUDED.owner_name, published_at=EXCLUDED.published_at, cover_url=EXCLUDED.cover_url, source_primary='manual', source_fresh_at=EXCLUDED.source_fresh_at, note=EXCLUDED.note, status='active', data_json=EXCLUDED.data_json, updated_at=CURRENT_TIMESTAMP`,
    [id, title, accountId, creatorId, ownershipType, videoProductId, promotionStatus, reviewStatus, `${prefix}验收负责人`, publishedAt, `/content-management-thumbnails/${thumbnail}`, now, `${prefix}手工本地验收数据，不代表任何平台已接入`, JSON.stringify({ fixture: true, sourceCoverage: 'manual_only' })]);
    for (const sceneId of sceneIds) await upsert(executor, 'INSERT INTO content_video_promotion_scenes (video_id, scene_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, sceneId]);
    for (const labelId of labelIds) await upsert(executor, 'INSERT INTO content_video_labels (video_id, label_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, labelId]);
  }

  const identities = [
    ['本地验收·内容管理·identity-001', videos[0][0], sourceKey, 'fixture-video-001', 'verified'],
    ['本地验收·内容管理·identity-002', videos[1][0], sourceKey, 'fixture-video-002', 'verified'],
    ['本地验收·内容管理·identity-003', videos[2][0], sourceKey, 'fixture-video-003', 'verified'],
    ['本地验收·内容管理·identity-004', videos[3][0], sourceKey, 'fixture-video-004', 'pending'],
    ['本地验收·内容管理·identity-005', videos[4][0], sourceKey, 'fixture-video-005', 'verified']
  ] as const;
  for (const [id, videoId, identitySource, externalVideoId, state] of identities) {
    const verificationStatus = state === 'verified' ? 'confirmed' : 'pending';
    await upsert(executor, `INSERT INTO content_video_external_identities (id, video_id, source_key, external_video_id, external_url, source_fingerprint, verification_status, verification_method, verified_by, verified_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'local_fixture','local_acceptance_fixture',$8)
      ON CONFLICT (id) DO UPDATE SET source_key=EXCLUDED.source_key, external_video_id=EXCLUDED.external_video_id, external_url=EXCLUDED.external_url, source_fingerprint=EXCLUDED.source_fingerprint, verification_status=EXCLUDED.verification_status, verification_method=EXCLUDED.verification_method, verified_by=EXCLUDED.verified_by, verified_at=EXCLUDED.verified_at
      WHERE content_video_external_identities.video_id=EXCLUDED.video_id`,
    [id, videoId, identitySource, externalVideoId, `https://local.invalid/${externalVideoId}`, `${prefix}${state}`, verificationStatus, state === 'verified' ? now : null]);
  }

  for (const [videoIndex, video] of videos.entries()) {
    for (const [dayIndex, metricDate] of days.entries()) {
      const paid = videoIndex === 0 || videoIndex === 2 || videoIndex === 4;
      const zeroSpend = videoIndex === 1;
      const spend = paid ? 2_500 + (dayIndex * 120) : 0;
      const payment = paid ? Math.round(spend * (videoIndex === 2 ? 3.2 : 2.1)) : (zeroSpend ? 6_000 + (dayIndex * 90) : 0);
      const playCount = 2_800 + (videoIndex * 1_300) + (dayIndex * 210);
      const likeCount = 150 + (videoIndex * 30) + (dayIndex * 7);
      const commentCount = 12 + videoIndex + dayIndex;
      const shareCount = 8 + videoIndex + Math.floor(dayIndex / 2);
      const completionRate = 0.32 + (videoIndex * 0.04);
      const ordersCount = payment === 0 ? 0 : Math.max(1, Math.round(payment / 5_800));
      await upsert(executor, `INSERT INTO content_metric_daily (id, video_id, metric_date, source_key, play_count, like_count, comment_count, share_count, completion_rate, ad_spend_cents, attributed_payment_cents, orders_count, source_fresh_at, coverage_status, data_json)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'manual_only',$14::jsonb)
        ON CONFLICT (video_id, metric_date, source_key) DO UPDATE SET play_count=EXCLUDED.play_count, like_count=EXCLUDED.like_count, comment_count=EXCLUDED.comment_count, share_count=EXCLUDED.share_count, completion_rate=EXCLUDED.completion_rate, ad_spend_cents=EXCLUDED.ad_spend_cents, attributed_payment_cents=EXCLUDED.attributed_payment_cents, orders_count=EXCLUDED.orders_count, source_fresh_at=EXCLUDED.source_fresh_at, coverage_status='manual_only', data_json=EXCLUDED.data_json, updated_at=CURRENT_TIMESTAMP`,
      [`本地验收·内容管理·metric-${videoIndex + 1}-${dayIndex + 1}`, video[0], metricDate, sourceKey, playCount, likeCount, commentCount, shareCount, completionRate, spend, payment, ordersCount, now, JSON.stringify({ fixture: true, source: 'manual_only', roiDefinition: 'platform_payment_roi' })]);
    }
  }

  await upsert(executor, `INSERT INTO content_sync_runs (id, source_key, status, started_at, finished_at, freshness_at, coverage_status, records_read, records_written, message, data_json)
    VALUES ($1,$2,'success',$3,$3,$3,'manual_only',$4,$4,$5,$6::jsonb)
    ON CONFLICT (id) DO UPDATE SET status='success', started_at=EXCLUDED.started_at, finished_at=EXCLUDED.finished_at, freshness_at=EXCLUDED.freshness_at, coverage_status='manual_only', records_read=EXCLUDED.records_read, records_written=EXCLUDED.records_written, message=EXCLUDED.message, data_json=EXCLUDED.data_json`,
  ['本地验收·内容管理·sync-001', sourceKey, now, videos.length + (videos.length * days.length), `${prefix}本机手工验收数据写入完成；未连接任何外部平台。`, JSON.stringify({ fixture: true, adapter: 'manual_local_only' })]);

  await upsert(executor, `INSERT INTO content_source_readiness (source_key, selected_scopes_json, checklist_json)
    VALUES ('douyin_open', $1, $2)
    ON CONFLICT (source_key) DO UPDATE SET selected_scopes_json=EXCLUDED.selected_scopes_json, checklist_json=EXCLUDED.checklist_json, updated_at=CURRENT_TIMESTAMP`,
  [
    JSON.stringify(['account_profile', 'video_performance', 'engagement_metrics']),
    JSON.stringify({
      accountQualified: true,
      managerPermissionConfirmed: true,
      materialsPrepared: false,
      securityCommitmentAccepted: false
    })
  ]);
}

async function main() {
  assertLocalFixtureTarget();
  const config = loadConfig();
  const database = openStagingDatabase(config.databaseUrl);
  try {
    await runMigrations(database);
    const product = await queryOne<{ product_id: string }>(database, `SELECT product_id FROM products WHERE status NOT IN ('archived', '已归档') ORDER BY updated_at DESC, product_id LIMIT 1`);
    if (!product) throw new Error('Refusing to create fixture: no active Product Center product exists. Seed or create a real local product first.');
    await database.transaction((transaction) => seedFixture(transaction, product.product_id));
    console.info(`${prefix}本机验收数据已就绪，关联产品 ${product.product_id}。`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
