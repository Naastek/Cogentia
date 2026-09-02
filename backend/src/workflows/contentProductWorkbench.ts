import { randomUUID } from 'node:crypto';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../db/connection.js';

export class ContentProductWorkbenchError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

const listLimit = 50;
const shopProductIdPrefix = 'productid=';
const videoEntityKeyPrefix = 'contentid=';

function stringValue(value: unknown, max = 240) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function confirmedCurrentFactPredicate(alias = 'f') {
  return `${alias}.is_current=true AND EXISTS (
    SELECT 1 FROM content_import_batches b
    WHERE b.id=${alias}.batch_id AND b.status='confirmed'
  )`;
}

const seenShopProductSql = `SELECT shop_product_id, MAX(shop_product_name) AS shop_product_name, MAX(last_seen) AS last_observed_on, COUNT(*)::int AS fact_count
  FROM (
    SELECT CASE
        WHEN f.entity_kind='product' AND starts_with(f.entity_key, '${shopProductIdPrefix}') THEN substr(f.entity_key, ${shopProductIdPrefix.length + 1})
        ELSE NULLIF(f.dimensions_json->>'productId', '')
      END AS shop_product_id,
      CASE
        WHEN f.entity_kind='product' THEN COALESCE(NULLIF(f.entity_name, ''), NULLIF(f.dimensions_json->>'productName', ''))
        ELSE NULLIF(f.dimensions_json->>'productName', '')
      END AS shop_product_name,
      COALESCE(f.observation_date, f.period_end, LEFT(f.confirmed_at, 10)) AS last_seen
    FROM content_analysis_facts f
    WHERE ${confirmedCurrentFactPredicate('f')}
  ) seen_source
  WHERE shop_product_id IS NOT NULL AND shop_product_id <> ''
  GROUP BY shop_product_id`;

async function activeProduct(database: PostgresExecutor, productId: string) {
  return queryOne<{ product_id: string; product_code: string; product_name: string }>(
    database,
    "SELECT product_id, product_code, product_name FROM products WHERE product_id=$1 AND status NOT IN ($2, $3)",
    [productId, 'archived', '已归档']
  );
}

async function listCatalogProducts(database: PostgresExecutor) {
  return queryRows<{ productId: string; productCode: string; productName: string }>(
    database,
    "SELECT product_id AS \"productId\", product_code AS \"productCode\", product_name AS \"productName\" FROM products WHERE status NOT IN ('archived','已归档') ORDER BY product_code, product_name"
  );
}

async function objectPane(
  database: PostgresExecutor,
  objectKind: 'material' | 'plan',
  productId: string | null,
  unlinked: boolean
) {
  const values: unknown[] = [objectKind];
  const productClause = unlinked
    ? 'oc.product_id IS NULL'
    : (() => {
      values.push(productId);
      return `oc.product_id=$${values.length}`;
    })();
  const rows = await queryRows<{
    objectKind: string;
    objectKey: string;
    entityName: string | null;
    lastObservedOn: string | null;
    originPlatform: string | null;
    factCount: number;
  }>(database, `SELECT f.entity_kind AS "objectKind", f.entity_key AS "objectKey",
      MAX(f.entity_name) FILTER (WHERE COALESCE(f.entity_name, '') <> '') AS "entityName",
      MAX(COALESCE(f.observation_date, f.period_end, LEFT(f.confirmed_at, 10))) AS "lastObservedOn",
      MAX(f.origin_platform) AS "originPlatform",
      COUNT(*)::int AS "factCount"
    FROM content_analysis_facts f
    LEFT JOIN content_object_classifications oc ON oc.object_kind=f.entity_kind AND oc.object_key=f.entity_key
    WHERE ${confirmedCurrentFactPredicate('f')} AND f.entity_kind=$1 AND ${productClause}
    GROUP BY f.entity_kind, f.entity_key
    ORDER BY "lastObservedOn" DESC NULLS LAST, f.entity_key ASC
    LIMIT ${listLimit}`, values);
  const count = await queryOne<{ total: number }>(database, `SELECT COUNT(*)::int AS total FROM (
      SELECT f.entity_key
      FROM content_analysis_facts f
      LEFT JOIN content_object_classifications oc ON oc.object_kind=f.entity_kind AND oc.object_key=f.entity_key
      WHERE ${confirmedCurrentFactPredicate('f')} AND f.entity_kind=$1 AND ${productClause}
      GROUP BY f.entity_key
    ) counted`, values);
  return { total: count?.total ?? 0, rows };
}

async function videoPane(database: PostgresExecutor, productId: string) {
  const rows = await queryRows<{
    id: string;
    title: string;
    ownershipType: string;
    publishedAt: string | null;
  }>(database, `SELECT v.id, v.title, v.ownership_type AS "ownershipType", v.published_at AS "publishedAt"
    FROM content_videos v
    WHERE v.status <> 'archived' AND v.product_id=$1
    ORDER BY v.published_at DESC NULLS LAST, v.id ASC
    LIMIT ${listLimit}`, [productId]);
  const count = await queryOne<{ total: number }>(
    database,
    "SELECT COUNT(*)::int AS total FROM content_videos v WHERE v.status <> 'archived' AND v.product_id=$1",
    [productId]
  );
  return { total: count?.total ?? 0, rows };
}

async function unlinkedVideos(database: PostgresExecutor) {
  const rows = await queryRows<{
    id: string;
    title: string;
    ownershipType: string;
    publishedAt: string | null;
    shopProductId: string | null;
    shopProductName: string | null;
    suggestedProductId: string | null;
    suggestedProductName: string | null;
  }>(database, `SELECT v.id, v.title, v.ownership_type AS "ownershipType", v.published_at AS "publishedAt",
      shop.shop_product_id AS "shopProductId", shop.shop_product_name AS "shopProductName",
      CASE WHEN p.product_id IS NULL THEN NULL ELSE m.product_id END AS "suggestedProductId",
      CASE WHEN p.product_id IS NULL THEN NULL ELSE p.product_name END AS "suggestedProductName"
    FROM content_videos v
    LEFT JOIN LATERAL (
      SELECT NULLIF(f.dimensions_json->>'productId', '') AS shop_product_id,
        NULLIF(f.dimensions_json->>'productName', '') AS shop_product_name
      FROM content_analysis_facts f
      WHERE ${confirmedCurrentFactPredicate('f')}
        AND f.entity_kind='video'
        AND f.entity_key = $1 || v.id
        AND NULLIF(f.dimensions_json->>'productId', '') IS NOT NULL
      ORDER BY COALESCE(f.observation_date, f.period_end, f.confirmed_at) DESC
      LIMIT 1
    ) shop ON TRUE
    LEFT JOIN content_shop_product_maps m ON m.shop_product_id=shop.shop_product_id AND m.product_id IS NOT NULL
    LEFT JOIN products p ON p.product_id=m.product_id AND p.status NOT IN ('archived', '已归档')
    WHERE v.status <> 'archived' AND v.product_id IS NULL
    ORDER BY v.published_at DESC NULLS LAST, v.id ASC
    LIMIT ${listLimit}`, [videoEntityKeyPrefix]);
  const count = await queryOne<{ total: number }>(
    database,
    "SELECT COUNT(*)::int AS total FROM content_videos v WHERE v.status <> 'archived' AND v.product_id IS NULL"
  );
  return { total: count?.total ?? 0, rows };
}

async function listShopProducts(database: PostgresExecutor) {
  const rows = await queryRows<{
    shopProductId: string;
    shopProductName: string | null;
    lastObservedOn: string | null;
    factCount: number;
    unlinkedVideoCount: number;
    productId: string | null;
    productName: string | null;
    status: 'unmapped' | 'confirmed';
  }>(database, `SELECT s.shop_product_id AS "shopProductId",
      COALESCE(m.shop_product_name, s.shop_product_name) AS "shopProductName",
      s.last_observed_on AS "lastObservedOn",
      s.fact_count AS "factCount",
      (
        SELECT COUNT(*)::int FROM content_videos v
        WHERE v.status <> 'archived' AND v.product_id IS NULL AND EXISTS (
          SELECT 1 FROM content_analysis_facts f
          WHERE ${confirmedCurrentFactPredicate('f')}
            AND f.entity_kind='video'
            AND f.entity_key = $1 || v.id
            AND f.dimensions_json->>'productId' = s.shop_product_id
        )
      ) AS "unlinkedVideoCount",
      m.product_id AS "productId",
      p.product_name AS "productName",
      CASE WHEN m.product_id IS NULL THEN 'unmapped' ELSE 'confirmed' END AS status
    FROM (${seenShopProductSql}) s
    LEFT JOIN content_shop_product_maps m ON m.shop_product_id=s.shop_product_id
    LEFT JOIN products p ON p.product_id=m.product_id
    ORDER BY (m.product_id IS NULL) DESC, s.last_observed_on DESC NULLS LAST, s.shop_product_id ASC
    LIMIT ${listLimit}`, [videoEntityKeyPrefix]);
  const count = await queryOne<{ total: number }>(database, `SELECT COUNT(*)::int AS total FROM (${seenShopProductSql}) counted`);
  return { total: count?.total ?? 0, rows };
}

async function latestShopProductName(database: PostgresExecutor, shopProductId: string) {
  return queryOne<{ shop_product_name: string | null }>(database, `SELECT shop_product_name FROM (${seenShopProductSql}) seen WHERE shop_product_id=$1`, [shopProductId]);
}

export async function getContentProductWorkbench(database: StagingDatabase, input: Record<string, unknown>) {
  const productId = stringValue(input.productId, 120);
  let product: { productId: string; productCode: string; productName: string } | null = null;
  if (productId) {
    const found = await activeProduct(database, productId);
    if (!found) {
      throw new ContentProductWorkbenchError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。');
    }
    product = { productId: found.product_id, productCode: found.product_code, productName: found.product_name };
  }

  const [products, videos, materials, plans, queueVideos, queueMaterials, queuePlans, shopProducts] = await Promise.all([
    listCatalogProducts(database),
    product ? videoPane(database, product.productId) : Promise.resolve({ total: 0, rows: [] }),
    product ? objectPane(database, 'material', product.productId, false) : Promise.resolve({ total: 0, rows: [] }),
    product ? objectPane(database, 'plan', product.productId, false) : Promise.resolve({ total: 0, rows: [] }),
    unlinkedVideos(database),
    objectPane(database, 'material', null, true),
    objectPane(database, 'plan', null, true),
    listShopProducts(database)
  ]);

  return {
    product,
    products,
    panes: { videos, materials, plans },
    queue: { videos: queueVideos, materials: queueMaterials, plans: queuePlans },
    shopProducts
  };
}

export async function updateContentShopProductMap(
  database: StagingDatabase,
  input: Record<string, unknown>,
  actor: string
) {
  for (const key of Object.keys(input)) {
    if (!['shopProductId', 'productId'].includes(key)) {
      throw new ContentProductWorkbenchError(422, 'CONTENT_SHOP_PRODUCT_FIELD_UNKNOWN', `不支持字段 ${key}。`);
    }
  }
  const shopProductId = stringValue(input.shopProductId, 120);
  if (!shopProductId) {
    throw new ContentProductWorkbenchError(422, 'CONTENT_SHOP_PRODUCT_ID_REQUIRED', '缺少店铺商品 ID。');
  }
  if (!('productId' in input)) {
    throw new ContentProductWorkbenchError(422, 'CONTENT_SHOP_PRODUCT_REQUIRED', '请选择产品，或明确设为待关联。');
  }
  const productId = input.productId == null || input.productId === ''
    ? null
    : stringValue(input.productId, 120) || null;
  if (input.productId != null && input.productId !== '' && !productId) {
    throw new ContentProductWorkbenchError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。');
  }

  return database.transaction(async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `content-shop-product-map:${shopProductId}`
    ]);
    const seen = await latestShopProductName(transaction, shopProductId);
    if (!seen) {
      throw new ContentProductWorkbenchError(422, 'CONTENT_SHOP_PRODUCT_NOT_FOUND', '该店铺商品尚未出现在已确认的来源事实中。');
    }
    if (productId) {
      const product = await queryOne<{ product_id: string }>(
        transaction,
        "SELECT product_id FROM products WHERE product_id=$1 AND status NOT IN ($2, $3)",
        [productId, 'archived', '已归档']
      );
      if (!product) {
        throw new ContentProductWorkbenchError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。');
      }
    }
    const existing = await queryOne<{ id: string; product_id: string | null }>(
      transaction,
      'SELECT id, product_id FROM content_shop_product_maps WHERE shop_product_id=$1 FOR UPDATE',
      [shopProductId]
    );
    const before = existing?.product_id ?? null;
    const shopProductName = seen.shop_product_name;
    const confirmedAt = productId ? new Date().toISOString() : null;
    const confirmedBy = productId ? actor : null;
    if (!existing) {
      await transaction.query(
        `INSERT INTO content_shop_product_maps(id, shop_product_id, shop_product_name, product_id, confirmed_by, confirmed_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [`CSPM-${randomUUID()}`, shopProductId, shopProductName, productId, confirmedBy, confirmedAt]
      );
    } else {
      await transaction.query(
        `UPDATE content_shop_product_maps
         SET shop_product_name=COALESCE($1, shop_product_name), product_id=$2, confirmed_by=$3, confirmed_at=$4, updated_at=CURRENT_TIMESTAMP
         WHERE id=$5`,
        [shopProductName, productId, confirmedBy, confirmedAt, existing.id]
      );
    }
    const productName = productId
      ? (await queryOne<{ product_name: string }>(transaction, 'SELECT product_name FROM products WHERE product_id=$1', [productId]))?.product_name ?? null
      : null;
    return {
      shopProductId,
      shopProductName,
      productId,
      productIdBefore: before,
      productName,
      status: productId ? 'confirmed' as const : 'unmapped' as const
    };
  });
}
