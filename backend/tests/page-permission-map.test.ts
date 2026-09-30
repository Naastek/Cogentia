import { describe, expect, it } from 'vitest';
import { auditActionDisplayLabel, effectivePermissionsForPages, missingPermissionDependencies, pagePermissionMap, permissionDependencies, permissionMetadata, resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { listPermissions, roles } from '../src/data/seed.js';
describe('page permission suppression map', () => {
    it('binds sales approval permissions to the sales statistics page rather than assessments', () => {
        const permissions = ['salesApproval.view', 'salesApproval.amount.field.view', 'salesApproval.submit', 'salesApproval.submitForOthers'];
        expect(effectivePermissionsForPages(permissions, ['sales.sales-monthly-stats'])).toEqual(permissions);
        expect(effectivePermissionsForPages(permissions, ['assessment.documents'])).toEqual([]);
    });
    it('keeps mapped page keys well-formed and mapped permissions aligned with seeded permissions', () => {
        const seededPermissions = new Set(listPermissions());
        const allowedFrontendOnlyPermissions = new Set(['dashboard.view']);
        for (const [permission, pageKeys] of Object.entries(pagePermissionMap)) {
            expect(seededPermissions.has(permission) || allowedFrontendOnlyPermissions.has(permission), `Unexpected mapped permission: ${permission}`).toBe(true);
            expect(new Set(pageKeys).size).toBe(pageKeys.length);
            expect(pageKeys).not.toContain('system.permissions');
            for (const pageKey of pageKeys) {
                expect(pageKey).toMatch(/^[a-z0-9-]+\.[a-z0-9-]+$/);
            }
        }
    });
    it('never adds permissions and preserves only unmapped permissions and their required reads', () => {
        const assignedPermissions = ['role.manage', 'system.view', 'sales.import', 'sales.view', 'product.view', 'product.field.view'];
        const effective = effectivePermissionsForPages(assignedPermissions, []);
        expect(effective).toEqual(['sales.import', 'sales.view']);
        expect(effective.every((permission) => assignedPermissions.includes(permission))).toBe(true);
        expect(effectivePermissionsForPages(assignedPermissions, null)).toEqual(assignedPermissions);
        expect(effectivePermissionsForPages(['commission.preview'], null)).toEqual([]);
        expect(effectivePermissionsForPages(['performance.view', 'commission.preview'], null)).toEqual([
            'performance.view',
            'commission.preview'
        ]);
    });
    it('keeps store management owned by the sales center across permission mappings', () => {
        expect(pagePermissionMap['sales.view']).toContain('sales.sales-volume');
        expect(pagePermissionMap['sales.view']).toContain('sales.sales-shops');
        expect(pagePermissionMap['platformShop.manage']).toContain('sales.sales-shops');
        expect(pagePermissionMap['inventory.manage']).toContain('sales.sales-shops');
        expect(Object.values(pagePermissionMap).flat()).not.toContain('inventory.sales-shops');
        expect(effectivePermissionsForPages(['sales.view', 'platformShop.manage'], ['inventory.sales-shops'])).toEqual([
            'sales.view',
            'platformShop.manage'
        ]);
    });
    it('normalizes the retired sales dashboard visibility key to the unified volume workspace', () => {
        expect(effectivePermissionsForPages(['sales.view'], ['sales.sales-dashboard'])).toEqual(['sales.view']);
        expect(effectivePermissionsForPages(['sales.view'], ['sales.sales-data-import'])).toEqual([]);
    });
    it('keeps the retired integration key assigned to the external API module', () => {
        expect(effectivePermissionsForPages(['api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'], ['integration.api-keys'])).toEqual([
            'api.view',
            'api.manage',
            'api.salesAmount.field.view',
            'api.inventoryValue.field.view'
        ]);
    });
    it('maps the consolidated content data center to its current pages', () => {
        expect(pagePermissionMap['content.view']).toEqual([
            'content.content-overview',
            'content.content-products',
            'content.content-videos',
            'content.content-accounts',
            'content.content-imports'
        ]);
        expect(effectivePermissionsForPages(['content.view', 'content.metrics.field.view'], ['content.content-overview'])).toEqual([
            'content.view',
            'content.metrics.field.view'
        ]);
        expect(pagePermissionMap['content.manage']).toEqual([
            'content.content-products',
            'content.content-videos',
            'content.content-accounts',
            'content.content-imports'
        ]);
        expect(resolveAuditActionPage('content.video.updated')).toEqual({ pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' });
        expect(resolveAuditActionPage('content.object-classification.updated')).toEqual({ pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' });
        expect(resolveAuditActionPage('content.shop-product-map.updated')).toEqual({ pageKey: 'content.content-products', fallbackLabel: '内容管理·产品工作台' });
        expect(resolveAuditActionPage('content.account-group.updated')).toEqual({ pageKey: 'content.content-accounts', fallbackLabel: '内容管理·账号与达人' });
    });
    it('registers sales data, exception, and refund pages with separate read and write permissions', () => {
        expect(pagePermissionMap['salesData.view']).toEqual([
            'sales.sales-data-import',
            'sales.sales-exceptions',
            'sales.sales-refunds',
            'sales.sales-volume'
        ]);
        expect(pagePermissionMap['salesData.import']).toEqual(['sales.sales-data-import', 'sales.sales-exceptions', 'sales.sales-volume']);
        expect(pagePermissionMap['inventory.manage']).toContain('sales.sales-volume');
        expect(pagePermissionMap['inventory.manage']).not.toContain('sales.sales-reconciliation');
        expect(pagePermissionMap['export.excel']).not.toContain('sales.sales-reconciliation');
        for (const permission of ['reconciliation.view', 'reconciliation.source.field.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export'] as const) {
            expect(pagePermissionMap[permission]).toEqual(['sales.sales-reconciliation']);
        }
        expect(effectivePermissionsForPages(['salesData.view', 'salesData.import'], ['inventory.outbound-dashboard'])).toEqual([
            'salesData.view',
            'salesData.import'
        ]);
        expect(effectivePermissionsForPages(['outbound.view'], ['sales.sales-data-import'])).toEqual(['outbound.view']);
        expect(pagePermissionMap['dealerPrice.manage']).toContain('sales.sales-data-import');
        expect(pagePermissionMap['salesRefund.manage']).toEqual(['sales.sales-refunds']);
        expect(pagePermissionMap['salesRefund.approve']).toEqual(['sales.sales-refunds']);
        expect(pagePermissionMap['salesException.manage']).toEqual(['sales.sales-exceptions']);
        expect(listPermissions()).toEqual(expect.arrayContaining([
            'salesData.view',
            'salesData.import',
            'dealerPrice.manage',
            'salesRefund.manage',
            'salesRefund.approve',
            'salesException.manage',
            'salesMonthlyStats.view',
            'salesMonthlyStats.manage'
        ]));
        expect(pagePermissionMap['salesMonthlyStats.view']).toEqual(['sales.sales-monthly-stats']);
        expect(pagePermissionMap['salesMonthlyStats.manage']).toEqual(['sales.sales-monthly-stats']);
        expect(resolveAuditActionPage('确认销售月度统计导入')).toEqual({ pageKey: 'sales.sales-monthly-stats', fallbackLabel: '销售业绩统计与流程' });
    });
    it('owns outbound import audit activity under sales volume while preserving task labels', () => {
        for (const action of ['预览仓库出库导入', '检查仓库出库文件', '重新检查仓库出库文件', '确认仓库出库导入']) {
            expect(resolveAuditActionPage(action)).toEqual({ pageKey: 'sales.sales-volume', fallbackLabel: '销售数据' });
        }
        expect(auditActionDisplayLabel('预览仓库出库导入')).toBe('检查仓库出库文件');
        expect(resolveAuditActionPage('导入经销商价格')).toEqual({ pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' });
        expect(resolveAuditActionPage('重新计算经销商销售订单')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
        expect(resolveAuditActionPage('确认经销商销售入账')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
        expect(resolveAuditActionPage('创建历史销售来源调整请求')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
    });
    it('owns outbound line reconciliation audits under the dedicated reconciliation page', () => {
        for (const action of ['创建出库备注选项', '更新出库行备注', '清除出库行备注']) {
            expect(resolveAuditActionPage(action)).toEqual({ pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' });
        }
    });
    it('maps both current and historical goods-number import audits to sales data import', () => {
        for (const action of ['确认货品编号导入', '确认销售单元仓库编码导入']) {
            expect(resolveAuditActionPage(action)).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
        }
    });
    it('owns manual exception recalculation under the sales exception page', () => {
        expect(resolveAuditActionPage('重新计算销售异常').pageKey).toBe('sales.sales-exceptions');
    });
    it('owns platform connection and maintenance audit actions under their real pages', () => {
        for (const action of ['创建平台连接草稿', '保存平台接入草稿', '保存平台授权凭证', '更新平台人工授权步骤']) {
            expect(resolveAuditActionPage(action)).toEqual({
                pageKey: 'integration.integration-connectors',
                fallbackLabel: '平台连接中心'
            });
        }
        expect(resolveAuditActionPage('授予平台连接权限')).toEqual({
            pageKey: 'system.system-roles',
            fallbackLabel: '角色权限'
        });
    });
    it('registers every dependency against known permissions and reports missing views', () => {
        const seededPermissions = new Set(listPermissions());
        for (const [permission, dependencies] of Object.entries(permissionDependencies)) {
            expect(seededPermissions.has(permission), `Unknown write permission dependency key: ${permission}`).toBe(true);
            expect(permissionMetadata).toHaveProperty(permission);
            for (const dependency of dependencies) {
                expect(seededPermissions.has(dependency), `Unknown dependency ${dependency} for ${permission}`).toBe(true);
                expect(permissionMetadata).toHaveProperty(dependency);
            }
        }
        expect(permissionDependencies).toMatchObject({
            'product.edit': ['product.view'],
            'product.field.view': ['product.view'],
            'quote.create': ['quote.view', 'salesUnit.view'],
            'quote.field.view': ['quote.view'],
            'profit.expense.edit': ['profit.view'],
            'profit.field.view': ['profit.view'],
            'api.manage': ['api.view'],
            'user.manage': ['system.view'],
            'role.manage': ['system.view']
        });
        expect(permissionDependencies).toMatchObject({
            'salesData.import': ['salesData.view'],
            'dealerPrice.manage': ['salesData.view', 'salesUnit.view'],
            'salesRefund.manage': ['salesData.view'],
            'salesRefund.approve': ['salesData.view', 'salesRefund.manage'],
            'salesException.manage': ['salesData.view']
        });
        expect(missingPermissionDependencies(['product.edit', 'dashboard.view'])).toEqual([
            { permission: 'product.edit', requires: ['product.view'], missing: ['product.view'] }
        ]);
        expect(missingPermissionDependencies(['product.view', 'product.edit'])).toEqual([]);
        for (const role of roles) {
            expect(missingPermissionDependencies(role.permissions), `Seed role ${role.id} has incomplete dependencies`).toEqual([]);
        }
    });
});
