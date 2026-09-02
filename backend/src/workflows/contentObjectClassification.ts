import { randomUUID } from 'node:crypto';
import { queryOne, type StagingDatabase } from '../db/connection.js';

export class ContentObjectClassificationError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export const CONTENT_OBJECT_KINDS = ['material', 'plan'] as const;
export type ContentObjectKind = typeof CONTENT_OBJECT_KINDS[number];

function stringValue(value: unknown, max = 240) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function isObjectKind(value: string): value is ContentObjectKind {
  return (CONTENT_OBJECT_KINDS as readonly string[]).includes(value);
}

function confirmedCurrentObjectPredicate(alias = 'f') {
  return `${alias}.is_current=true AND EXISTS (
    SELECT 1 FROM content_import_batches b
    WHERE b.id=${alias}.batch_id AND b.status='confirmed'
  )`;
}

export async function updateContentObjectClassification(
  database: StagingDatabase,
  input: Record<string, unknown>,
  actor: string
) {
  for (const key of Object.keys(input)) {
    if (!['objectKind', 'objectKey', 'productId'].includes(key)) {
      throw new ContentObjectClassificationError(422, 'CONTENT_OBJECT_FIELD_UNKNOWN', `不支持字段 ${key}。`);
    }
  }
  const objectKind = stringValue(input.objectKind, 32);
  const objectKey = stringValue(input.objectKey, 500);
  if (!isObjectKind(objectKind)) {
    throw new ContentObjectClassificationError(422, 'CONTENT_OBJECT_KIND_INVALID', '只能为素材或投放计划标注产品。');
  }
  if (!objectKey) {
    throw new ContentObjectClassificationError(422, 'CONTENT_OBJECT_KEY_REQUIRED', '缺少要标注的素材或计划。');
  }
  if (!('productId' in input)) {
    throw new ContentObjectClassificationError(422, 'CONTENT_OBJECT_PRODUCT_REQUIRED', '请选择产品，或明确设为待关联。');
  }
  const productId = input.productId == null || input.productId === ''
    ? null
    : stringValue(input.productId, 120) || null;
  if (input.productId != null && input.productId !== '' && !productId) {
    throw new ContentObjectClassificationError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。');
  }

  return database.transaction(async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `content-object-classification:${objectKind}:${objectKey}`
    ]);
    const seen = await queryOne<{ entity_key: string }>(transaction, `SELECT f.entity_key
      FROM content_analysis_facts f
      WHERE f.entity_kind=$1 AND f.entity_key=$2 AND ${confirmedCurrentObjectPredicate('f')}
      LIMIT 1`, [objectKind, objectKey]);
    if (!seen) {
      throw new ContentObjectClassificationError(422, 'CONTENT_OBJECT_NOT_FOUND', '该素材或计划尚未出现在已确认的来源事实中。');
    }
    if (productId) {
      const product = await queryOne<{ product_id: string }>(
        transaction,
        "SELECT product_id FROM products WHERE product_id=$1 AND status NOT IN ($2, $3)",
        [productId, 'archived', '已归档']
      );
      if (!product) {
        throw new ContentObjectClassificationError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。');
      }
    }
    const existing = await queryOne<{ id: string; product_id: string | null }>(
      transaction,
      'SELECT id, product_id FROM content_object_classifications WHERE object_kind=$1 AND object_key=$2 FOR UPDATE',
      [objectKind, objectKey]
    );
    const before = existing?.product_id ?? null;
    if (!existing) {
      await transaction.query(
        'INSERT INTO content_object_classifications(id, object_kind, object_key, product_id) VALUES ($1,$2,$3,$4)',
        [`COC-${randomUUID()}`, objectKind, objectKey, productId]
      );
    } else if (before !== productId) {
      await transaction.query(
        'UPDATE content_object_classifications SET product_id=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
        [productId, existing.id]
      );
    }
    const productName = productId
      ? (await queryOne<{ product_name: string }>(transaction, 'SELECT product_name FROM products WHERE product_id=$1', [productId]))?.product_name ?? null
      : null;
    await transaction.query(
      'INSERT INTO content_object_change_logs(id, object_kind, object_key, action, actor_name, summary_json) VALUES ($1,$2,$3,$4,$5,$6)',
      [
        randomUUID(),
        objectKind,
        objectKey,
        'content.object-classification.updated',
        actor,
        JSON.stringify({ productId: { before, after: productId } })
      ]
    );
    return { objectKind, objectKey, productId, productName };
  });
}
