import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import type { StagingDatabase } from '../db/connection.js';
import { WorkflowError } from './trialWorkflows.js';

type JsonRow = { data_json: string | Record<string, unknown> };
type CorrectionTaskRow = JsonRow & {
    id: string;
    task_type: 'goods_correction' | 'product_creation';
    parent_task_id: string | null;
    source_goods_id: string | null;
    source_batch_id: string | null;
    product_id: string | null;
    status: string;
    assignee_role: string;
    requested_by: string;
    created_at: string;
    updated_at: string;
    completed_at: string | null;
};
type DraftProductComponent = {
    kind: 'product';
    productId: string;
    productCode: string;
    productName: string;
    quantity: number;
};
type DraftRequestComponent = {
    kind: 'product_request';
    requestId: string;
    requestedName: string;
    quantity: number;
};
type DraftComponent = DraftProductComponent | DraftRequestComponent;
type ProductCreator = (input: Record<string, unknown>, operator: string) => Promise<{
    productId?: unknown;
    productCode?: unknown;
    productName?: unknown;
}>;
type GoodsUpdater = (goodsId: string, input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown> | undefined>;

function fail(statusCode: number, code: string, message: string): never {
    throw new WorkflowError(statusCode, code, message);
}
function text(value: unknown, fallback = '') {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
function json(value: unknown) {
    return JSON.stringify(value);
}
function jsonValue<T>(value: string | Record<string, unknown>): T {
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
function nowIso() {
    return new Date().toISOString();
}
function taskId(prefix: 'GCT' | 'PCR') {
    return `${prefix}-${randomUUID().slice(0, 10).toUpperCase()}`;
}
function positiveInteger(value: unknown) {
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(number) && number > 0 ? number : undefined;
}
function taskData(row: CorrectionTaskRow | JsonRow | undefined) {
    return row ? jsonValue<Record<string, unknown>>(row.data_json) : {};
}
function draftComponents(data: Record<string, unknown>) {
    return Array.isArray(data.components) ? data.components as DraftComponent[] : [];
}
async function correctionTaskForUpdate(db: StagingDatabase, id: string) {
    return db.database.prepare(`SELECT id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id,
      status, assignee_role, requested_by, data_json, created_at, updated_at, completed_at
      FROM master_data_correction_tasks WHERE id = ? FOR UPDATE`).get(id) as Promise<CorrectionTaskRow | undefined>;
}
async function correctionTaskById(db: StagingDatabase, id: string) {
    return db.database.prepare(`SELECT id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id,
      status, assignee_role, requested_by, data_json, created_at, updated_at, completed_at
      FROM master_data_correction_tasks WHERE id = ?`).get(id) as Promise<CorrectionTaskRow | undefined>;
}
async function optionalGoodsForUpdate(db: StagingDatabase, goodsId: string) {
    return db.database.prepare(`SELECT id, sales_unit_code, data_json
      FROM sales_units_optional WHERE id = ? FOR UPDATE`).get(goodsId) as Promise<{ id: string; sales_unit_code: string; data_json: string } | undefined>;
}
async function formalGoodsForUpdate(db: StagingDatabase, goodsId: string) {
    return db.database.prepare(`SELECT id, sales_unit_code, data_json
      FROM sales_units WHERE id = ? FOR UPDATE`).get(goodsId) as Promise<{ id: string; sales_unit_code: string; data_json: string } | undefined>;
}
async function formalGoodsComponents(db: StagingDatabase, goodsId: string): Promise<DraftProductComponent[]> {
    const rows = await db.database.prepare(`SELECT component.product_id, component.quantity, product.product_code, product.product_name
      FROM sales_unit_components component
      JOIN products product ON product.product_id = component.product_id
      WHERE component.sales_unit_id = ?
      ORDER BY component.id`).all(goodsId) as Array<{
        product_id: string;
        quantity: number;
        product_code: string;
        product_name: string;
    }>;
    return rows.map((row) => ({
        kind: 'product',
        productId: row.product_id,
        productCode: row.product_code,
        productName: row.product_name,
        quantity: row.quantity
    }));
}
async function lockGoodsCorrection(db: StagingDatabase, goodsId: string) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${goodsId}`]);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`goods-correction:${goodsId}`]);
}
async function activeTaskByGoods(db: StagingDatabase, goodsId: string) {
    return db.database.prepare(`SELECT id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id,
      status, assignee_role, requested_by, data_json, created_at, updated_at, completed_at
      FROM master_data_correction_tasks
      WHERE task_type = 'goods_correction' AND source_goods_id = ? AND status IN ('pending', 'blocked', 'ready')
      ORDER BY created_at DESC LIMIT 1`).get(goodsId) as Promise<CorrectionTaskRow | undefined>;
}

export async function ensureGoodsCorrectionTask(db: StagingDatabase, input: {
    goodsId: string;
    sourceBatchId?: string;
    goodsCode?: string;
    goodsName?: string;
    requestedBy: string;
}) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`goods-correction:${input.goodsId}`]);
    const existing = await activeTaskByGoods(db, input.goodsId);
    if (existing) return existing;
    const optionalGoods = await optionalGoodsForUpdate(db, input.goodsId);
    const formalGoods = optionalGoods ? undefined : await formalGoodsForUpdate(db, input.goodsId);
    const goods = optionalGoods ?? formalGoods;
    if (!goods) fail(404, 'PENDING_GOODS_NOT_FOUND', '待校正货品不存在或已经完成校正。');
    const goodsData = jsonValue<Record<string, unknown>>(goods.data_json);
    const components = formalGoods ? await formalGoodsComponents(db, goods.id) : [];
    const createdAt = nowIso();
    const row = {
        taskId: taskId('GCT'),
        goodsId: goods.id,
        goodsCode: text(input.goodsCode, text(goodsData.salesUnitCode, goods.sales_unit_code)),
        goodsName: text(input.goodsName, text(goodsData.name, goods.sales_unit_code)),
        components,
        sourceBatchId: text(input.sourceBatchId),
        status: 'pending',
        assigneeRole: 'ecommerce_manager',
        requestedBy: input.requestedBy,
        createdAt,
        updatedAt: createdAt
    };
    await db.database.prepare(`INSERT INTO master_data_correction_tasks
      (id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id, status, assignee_role, requested_by, data_json, created_at, updated_at)
      VALUES (?, 'goods_correction', NULL, ?, ?, NULL, 'pending', 'ecommerce_manager', ?, ?, ?, ?)`)
        .run(row.taskId, goods.id, row.sourceBatchId || null, input.requestedBy, json(row), createdAt, createdAt);
    await insertAuditLog(db, input.requestedBy, '创建货品校正任务', `货品 ${goods.id}`, {
        taskId: row.taskId,
        goodsId: goods.id,
        sourceBatchId: row.sourceBatchId
    });
    return await activeTaskByGoods(db, input.goodsId) as CorrectionTaskRow;
}

async function productRequestsForParents(db: StagingDatabase, parentIds: string[]) {
    if (parentIds.length === 0) return [];
    const placeholders = parentIds.map(() => '?').join(', ');
    return db.database.prepare(`SELECT id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id,
      status, assignee_role, requested_by, data_json, created_at, updated_at, completed_at
      FROM master_data_correction_tasks
      WHERE task_type = 'product_creation' AND parent_task_id IN (${placeholders})
      ORDER BY created_at, id`).all(...parentIds) as Promise<CorrectionTaskRow[]>;
}

export async function listGoodsCorrectionTasks(db: StagingDatabase) {
    const rows = await db.database.prepare(`SELECT goods.id AS goods_id, goods.sales_unit_code, goods.data_json AS goods_data_json,
      task.id, task.task_type, task.parent_task_id, task.source_goods_id, task.source_batch_id, task.product_id,
      task.status, task.assignee_role, task.requested_by, task.data_json, task.created_at, task.updated_at, task.completed_at
      FROM (
        SELECT id, sales_unit_code, status, data_json, created_at,
          COALESCE(data_json ->> 'codeReviewStatus', 'pending') AS code_review_status
        FROM sales_units_optional
        UNION ALL
        SELECT id, sales_unit_code, status, data_json, created_at,
          COALESCE(data_json ->> 'codeReviewStatus', 'confirmed') AS code_review_status
        FROM sales_units
      ) goods
      LEFT JOIN master_data_correction_tasks task
        ON task.source_goods_id = goods.id
       AND task.task_type = 'goods_correction'
       AND task.status IN ('pending', 'blocked', 'ready')
      WHERE goods.status <> 'archived' AND goods.status <> '已归档'
        AND goods.code_review_status = 'pending'
      ORDER BY goods.created_at, goods.id`).all() as Array<CorrectionTaskRow & {
        goods_id: string;
        sales_unit_code: string;
        goods_data_json: string;
    }>;
    const persistedParentIds = rows.map((row) => row.id).filter(Boolean);
    const childRows = await productRequestsForParents(db, persistedParentIds);
    const childrenByParent = new Map<string, CorrectionTaskRow[]>();
    for (const child of childRows) {
        const children = childrenByParent.get(child.parent_task_id ?? '') ?? [];
        children.push(child);
        childrenByParent.set(child.parent_task_id ?? '', children);
    }
    return rows.map((row) => {
        const goodsData = jsonValue<Record<string, unknown>>(row.goods_data_json);
        const data = row.id ? taskData(row) : {};
        const requests = row.id ? childrenByParent.get(row.id) ?? [] : [];
        return {
            taskId: row.id || '',
            persisted: Boolean(row.id),
            goodsId: row.goods_id,
            goodsCode: text(data.goodsCode, text(goodsData.salesUnitCode, row.sales_unit_code)),
            goodsName: text(data.goodsName, text(goodsData.name, row.sales_unit_code)),
            sourceBatchId: text(row.source_batch_id, text(data.sourceBatchId)),
            status: text(row.status, 'pending'),
            assigneeRole: text(row.assignee_role, 'ecommerce_manager'),
            components: draftComponents(data),
            productRequests: requests.map((request) => ({
                requestId: request.id,
                status: request.status,
                productId: text(request.product_id),
                ...taskData(request)
            })),
            createdAt: row.created_at ?? text(goodsData.createdAt),
            updatedAt: row.updated_at ?? text(goodsData.updatedAt)
        };
    });
}

async function normalizeDraftComponents(db: StagingDatabase, parentTaskId: string, value: unknown) {
    if (!Array.isArray(value)) fail(400, 'INVALID_GOODS_CORRECTION_COMPONENTS', '组成产品必须是数组。');
    const normalized: DraftComponent[] = [];
    const identities = new Set<string>();
    for (const item of value) {
        const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        const quantity = positiveInteger(record.quantity);
        if (!quantity) fail(400, 'INVALID_GOODS_CORRECTION_QUANTITY', '组成数量必须是正整数。');
        if (record.kind === 'product_request') {
            const requestId = text(record.requestId);
            const request = requestId ? await correctionTaskForUpdate(db, requestId) : undefined;
            if (!request || request.task_type !== 'product_creation' || request.parent_task_id !== parentTaskId || request.status === 'completed') {
                fail(400, 'INVALID_PRODUCT_CREATION_REQUEST', '待创建产品申请不存在或已经完成。');
            }
            const identity = `request:${requestId}`;
            if (identities.has(identity)) fail(400, 'DUPLICATE_GOODS_CORRECTION_COMPONENT', '同一组成项不能重复添加。');
            identities.add(identity);
            normalized.push({ kind: 'product_request', requestId, requestedName: text(taskData(request).requestedName, requestId), quantity });
            continue;
        }
        const productId = text(record.productId);
        const product = productId ? await db.database.prepare(`SELECT product_id, product_code, product_name, status
          FROM products WHERE product_id = ?`).get(productId) as { product_id: string; product_code: string; product_name: string; status: string } | undefined : undefined;
        if (!product || product.status === 'archived' || product.status === '已归档') {
            fail(400, 'INVALID_GOODS_CORRECTION_PRODUCT', '组成产品不存在或已经归档。');
        }
        const identity = `product:${productId}`;
        if (identities.has(identity)) fail(400, 'DUPLICATE_GOODS_CORRECTION_COMPONENT', '同一组成项不能重复添加。');
        identities.add(identity);
        normalized.push({ kind: 'product', productId, productCode: product.product_code, productName: product.product_name, quantity });
    }
    return normalized;
}

export async function saveGoodsCorrectionTask(db: StagingDatabase, goodsId: string, input: Record<string, unknown>, operator: string, updateGoods: GoodsUpdater) {
    return db.transaction(async () => {
        await lockGoodsCorrection(db, goodsId);
        const ensured = await ensureGoodsCorrectionTask(db, { goodsId, requestedBy: operator });
        const task = await correctionTaskForUpdate(db, ensured.id);
        if (!task || task.status === 'completed') fail(409, 'GOODS_CORRECTION_ALREADY_COMPLETED', '该货品校正任务已经完成。');
        const data = taskData(task);
        const goodsName = text(input.goodsName, text(data.goodsName));
        if (!goodsName) fail(400, 'GOODS_NAME_REQUIRED', '货品名称为必填项。');
        const components = await normalizeDraftComponents(db, task.id, input.components);
        const unresolved = components.filter((component) => component.kind === 'product_request');
        const requestedComplete = input.complete === true;
        if (requestedComplete && components.length === 0) fail(400, 'GOODS_COMPONENTS_REQUIRED', '完成校正前必须至少设置一个组成产品。');
        if (requestedComplete && unresolved.length > 0) fail(409, 'GOODS_CORRECTION_PRODUCT_PENDING', '仍有产品中心待校正的产品申请，暂时不能完成货品校正。');
        const updatedAt = nowIso();
        const nextStatus = unresolved.length > 0 ? 'blocked' : components.length > 0 ? 'ready' : 'pending';
        const nextData = { ...data, goodsName, components, status: requestedComplete ? 'completed' : nextStatus, updatedAt };
        if (requestedComplete) {
            const updated = await updateGoods(goodsId, {
                name: goodsName,
                components: components.map((component) => ({ productId: (component as DraftProductComponent).productId, quantity: component.quantity })),
                codeReviewStatus: 'confirmed'
            }, operator);
            if (!updated) fail(404, 'PENDING_GOODS_NOT_FOUND', '待校正货品不存在或已经完成校正。');
            await db.database.prepare(`UPDATE master_data_correction_tasks
              SET status = 'completed', data_json = ?, updated_at = ?, completed_at = ? WHERE id = ?`)
                .run(json(nextData), updatedAt, updatedAt, task.id);
            await insertAuditLog(db, operator, '完成货品校正任务', `货品 ${goodsId}`, { taskId: task.id, components });
            return { completed: true, goods: updated };
        }
        await db.database.prepare(`UPDATE master_data_correction_tasks
          SET status = ?, data_json = ?, updated_at = ? WHERE id = ?`)
            .run(nextStatus, json(nextData), updatedAt, task.id);
        await insertAuditLog(db, operator, '保存货品校正草稿', `货品 ${goodsId}`, { taskId: task.id, componentCount: components.length });
        return { completed: false, task: nextData };
    });
}

export async function createProductCreationRequest(db: StagingDatabase, goodsId: string, input: Record<string, unknown>, operator: string, updateGoods: GoodsUpdater) {
    return db.transaction(async () => {
        await lockGoodsCorrection(db, goodsId);
        const parent = await ensureGoodsCorrectionTask(db, { goodsId, requestedBy: operator });
        const lockedParent = await correctionTaskForUpdate(db, parent.id);
        if (!lockedParent || lockedParent.status === 'completed') fail(409, 'GOODS_CORRECTION_ALREADY_COMPLETED', '该货品校正任务已经完成。');
        const requestedName = text(input.requestedName);
        if (!requestedName) fail(400, 'PRODUCT_REQUEST_NAME_REQUIRED', '请填写拟创建的产品名称。');
        const quantity = positiveInteger(input.quantity);
        if (!quantity) fail(400, 'INVALID_GOODS_CORRECTION_QUANTITY', '组成数量必须是正整数。');
        const parentData = taskData(lockedParent);
        const currentComponents = draftComponents(parentData);
        const submittedComponents = Object.prototype.hasOwnProperty.call(input, 'components')
            ? await normalizeDraftComponents(db, lockedParent.id, input.components)
            : currentComponents;
        const productComponents = submittedComponents.filter((component): component is DraftProductComponent => component.kind === 'product');
        const existingRequests = currentComponents.filter((component): component is DraftRequestComponent => component.kind === 'product_request');
        const goodsName = text(input.goodsName, text(parentData.goodsName));
        if (!goodsName) fail(400, 'GOODS_NAME_REQUIRED', '货品名称为必填项。');
        const id = taskId('PCR');
        const createdAt = nowIso();
        const requestData = {
            requestId: id,
            requestedName,
            quantity,
            sourceGoodsId: goodsId,
            status: 'pending',
            assigneeRole: 'product_manager',
            requestedBy: operator,
            createdAt,
            updatedAt: createdAt
        };
        await db.database.prepare(`INSERT INTO master_data_correction_tasks
          (id, task_type, parent_task_id, source_goods_id, source_batch_id, product_id, status, assignee_role, requested_by, data_json, created_at, updated_at)
          VALUES (?, 'product_creation', ?, ?, ?, NULL, 'pending', 'product_manager', ?, ?, ?, ?)`)
            .run(id, lockedParent.id, goodsId, lockedParent.source_batch_id, operator, json(requestData), createdAt, createdAt);
        const components: DraftComponent[] = [...productComponents, ...existingRequests];
        components.push({ kind: 'product_request', requestId: id, requestedName, quantity });
        const nextParentData = { ...parentData, goodsName, components, status: 'blocked', updatedAt: createdAt };
        await db.database.prepare(`UPDATE master_data_correction_tasks SET status = 'blocked', data_json = ?, updated_at = ? WHERE id = ?`)
            .run(json(nextParentData), createdAt, lockedParent.id);
        const goodsUpdate: Record<string, unknown> = {
            name: goodsName,
            components: productComponents.map((component) => ({ productId: component.productId, quantity: component.quantity })),
            codeReviewStatus: 'pending'
        };
        if (Object.prototype.hasOwnProperty.call(input, 'goodsCode')) goodsUpdate.salesUnitCode = input.goodsCode;
        if (Object.prototype.hasOwnProperty.call(input, 'owner')) goodsUpdate.owner = input.owner;
        if (Object.prototype.hasOwnProperty.call(input, 'listingStatus')) goodsUpdate.listingStatus = input.listingStatus;
        if (Object.prototype.hasOwnProperty.call(input, 'goodsStatus')) goodsUpdate.status = input.goodsStatus;
        const updatedGoods = await updateGoods(goodsId, goodsUpdate, operator);
        if (!updatedGoods) fail(404, 'PENDING_GOODS_NOT_FOUND', '货品不存在或已经归档。');
        await insertAuditLog(db, operator, '申请创建产品', `产品申请 ${id}`, { requestId: id, goodsId, requestedName, quantity });
        return { ...requestData, goods: updatedGoods };
    });
}

export async function listProductCreationRequests(db: StagingDatabase) {
    const rows = await db.database.prepare(`SELECT request.id, request.task_type, request.parent_task_id, request.source_goods_id,
      request.source_batch_id, request.product_id, request.status, request.assignee_role, request.requested_by,
      request.data_json, request.created_at, request.updated_at, request.completed_at,
      COALESCE(optional.sales_unit_code, formal.sales_unit_code, request.source_goods_id) AS goods_code,
      COALESCE(optional.data_json ->> 'name', formal.data_json ->> 'name', request.source_goods_id) AS goods_name
      FROM master_data_correction_tasks request
      LEFT JOIN sales_units_optional optional ON optional.id = request.source_goods_id
      LEFT JOIN sales_units formal ON formal.id = request.source_goods_id
      WHERE request.task_type = 'product_creation' AND request.status = 'pending'
      ORDER BY request.created_at, request.id`).all() as Array<CorrectionTaskRow & { goods_code: string; goods_name: string }>;
    return rows.map((row) => ({
        requestId: row.id,
        parentTaskId: row.parent_task_id,
        goodsId: row.source_goods_id,
        goodsCode: row.goods_code,
        goodsName: row.goods_name,
        sourceBatchId: text(row.source_batch_id),
        status: row.status,
        assigneeRole: row.assignee_role,
        requestedBy: row.requested_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...taskData(row)
    }));
}

export async function completeProductCreationRequest(db: StagingDatabase, requestId: string, input: Record<string, unknown>, operator: string, createProduct: ProductCreator, updateGoods: GoodsUpdater) {
    return db.transaction(async () => {
        const requestSnapshot = await correctionTaskById(db, requestId);
        if (!requestSnapshot || requestSnapshot.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        const goodsId = text(requestSnapshot.source_goods_id);
        await lockGoodsCorrection(db, goodsId);
        const parent = requestSnapshot.parent_task_id ? await correctionTaskForUpdate(db, requestSnapshot.parent_task_id) : undefined;
        const request = await correctionTaskForUpdate(db, requestId);
        if (!request || request.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        if (request.status !== 'pending') fail(409, 'PRODUCT_CREATION_REQUEST_NOT_PENDING', '该产品申请已经处理，不能重复提交。');
        if (!parent || parent.status === 'completed') fail(409, 'GOODS_CORRECTION_ALREADY_COMPLETED', '关联的货品校正任务已经完成。');
        const product = await createProduct(input, operator);
        const productId = text(product.productId);
        if (!productId) fail(500, 'PRODUCT_CREATION_FAILED', '产品创建失败，请稍后重试。');
        const completedAt = nowIso();
        const requestData = { ...taskData(request), status: 'completed', productId, completedAt, completedBy: operator, updatedAt: completedAt };
        await db.database.prepare(`UPDATE master_data_correction_tasks
          SET product_id = ?, status = 'completed', data_json = ?, updated_at = ?, completed_at = ? WHERE id = ?`)
            .run(productId, json(requestData), completedAt, completedAt, request.id);
        const parentData = taskData(parent);
        const components = draftComponents(parentData).map((component): DraftComponent => component.kind === 'product_request' && component.requestId === request.id
            ? {
                kind: 'product',
                productId,
                productCode: text(product.productCode),
                productName: text(product.productName),
                quantity: component.quantity
            }
            : component);
        const unresolved = components.filter((component) => component.kind === 'product_request');
        const parentStatus = unresolved.length > 0 ? 'blocked' : 'completed';
        const nextParentData = { ...parentData, components, status: parentStatus, updatedAt: completedAt };
        let goods: Record<string, unknown> | undefined;
        if (unresolved.length === 0) {
            goods = await updateGoods(text(parent.source_goods_id), {
                name: text(parentData.goodsName),
                components: components.map((component) => ({ productId: (component as DraftProductComponent).productId, quantity: component.quantity })),
                codeReviewStatus: 'confirmed'
            }, operator);
            if (!goods) fail(404, 'PENDING_GOODS_NOT_FOUND', '待校正货品不存在或已经完成校正。');
        }
        await db.database.prepare(`UPDATE master_data_correction_tasks
          SET status = ?, data_json = ?, updated_at = ?, completed_at = ? WHERE id = ?`)
            .run(parentStatus, json(nextParentData), completedAt, unresolved.length === 0 ? completedAt : null, parent.id);
        await insertAuditLog(db, operator, '完成待校正产品', `产品申请 ${request.id}`, {
            requestId: request.id,
            productId,
            goodsId: parent.source_goods_id,
            goodsCorrectionCompleted: unresolved.length === 0
        });
        return { product, goods, goodsCorrectionCompleted: unresolved.length === 0 };
    });
}

export async function rejectProductCreationRequest(db: StagingDatabase, requestId: string, reason: string, operator: string) {
    return db.transaction(async () => {
        const requestSnapshot = await correctionTaskById(db, requestId);
        if (!requestSnapshot || requestSnapshot.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        await lockGoodsCorrection(db, text(requestSnapshot.source_goods_id));
        const parent = requestSnapshot.parent_task_id ? await correctionTaskForUpdate(db, requestSnapshot.parent_task_id) : undefined;
        const request = await correctionTaskForUpdate(db, requestId);
        if (!request || request.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        if (request.status !== 'pending') fail(409, 'PRODUCT_CREATION_REQUEST_NOT_PENDING', '该产品申请已经处理，不能重复提交。');
        const rejectionReason = text(reason);
        if (!rejectionReason) fail(400, 'PRODUCT_CREATION_REJECTION_REASON_REQUIRED', '请填写退回原因。');
        const updatedAt = nowIso();
        const data = { ...taskData(request), status: 'rejected', rejectionReason, rejectedBy: operator, rejectedAt: updatedAt, updatedAt };
        await db.database.prepare(`UPDATE master_data_correction_tasks SET status = 'rejected', data_json = ?, updated_at = ?, completed_at = ? WHERE id = ?`)
            .run(json(data), updatedAt, updatedAt, request.id);
        if (request.parent_task_id) {
            if (parent && parent.status !== 'completed') {
                const parentData = { ...taskData(parent), status: 'blocked', updatedAt };
                await db.database.prepare(`UPDATE master_data_correction_tasks SET status = 'blocked', data_json = ?, updated_at = ? WHERE id = ?`)
                    .run(json(parentData), updatedAt, parent.id);
            }
        }
        await insertAuditLog(db, operator, '退回待校正产品', `产品申请 ${request.id}`, { requestId: request.id, rejectionReason });
        return data;
    });
}

export async function deleteProductCreationRequest(db: StagingDatabase, requestId: string, operator: string) {
    return db.transaction(async () => {
        const requestSnapshot = await correctionTaskById(db, requestId);
        if (!requestSnapshot || requestSnapshot.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        await lockGoodsCorrection(db, text(requestSnapshot.source_goods_id));
        const parent = requestSnapshot.parent_task_id ? await correctionTaskForUpdate(db, requestSnapshot.parent_task_id) : undefined;
        const request = await correctionTaskForUpdate(db, requestId);
        if (!request || request.task_type !== 'product_creation') fail(404, 'PRODUCT_CREATION_REQUEST_NOT_FOUND', '待校正产品申请不存在。');
        if (request.status !== 'pending') fail(409, 'PRODUCT_CREATION_REQUEST_NOT_PENDING', '只有待校正的产品申请可以删除。');
        if (!parent || parent.status === 'completed') fail(409, 'PRODUCT_CREATION_REQUEST_HAS_REFERENCES', '关联的货品校正任务不存在或已经完成，不能删除该申请。');

        const updatedAt = nowIso();
        const parentData = taskData(parent);
        const components = draftComponents(parentData).filter((component) =>
            component.kind !== 'product_request' || component.requestId !== request.id
        );
        const unresolved = components.some((component) => component.kind === 'product_request');
        const nextStatus = unresolved ? 'blocked' : components.length > 0 ? 'ready' : 'pending';
        const nextParentData = { ...parentData, components, status: nextStatus, updatedAt };
        await db.database.prepare(`UPDATE master_data_correction_tasks
          SET status = ?, data_json = ?, updated_at = ? WHERE id = ?`)
            .run(nextStatus, json(nextParentData), updatedAt, parent.id);
        await db.database.prepare('DELETE FROM master_data_correction_tasks WHERE id = ?').run(request.id);
        await insertAuditLog(db, operator, '删除待校正产品申请', `产品申请 ${request.id}`, {
            requestId: request.id,
            goodsId: request.source_goods_id,
            requestedName: text(taskData(request).requestedName),
            goodsCorrectionStatus: nextStatus
        });
        return { requestId: request.id, deleted: true, goodsCorrectionStatus: nextStatus };
    });
}
