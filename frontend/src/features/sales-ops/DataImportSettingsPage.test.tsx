import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setRuntimePermissions } from '../../lib/permission';
import { DataImportSettingsPage } from './DataImportSettingsPage';

describe('DataImportSettingsPage', () => {
  it('shows import field settings outside the upload workflow', () => {
    setRuntimePermissions(['api.view']);

    render(
      <DataImportSettingsPage
        route={{
          centerId: 'integration',
          id: 'integration-import-templates',
          pageId: 'integration-import-templates',
          path: '/integration/import-templates',
          type: 'settings',
          title: '数据导入设置'
        }}
      />
    );

    expect(screen.getByRole('heading', { name: '数据导入设置' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '字段识别规则' })).toBeInTheDocument();
    expect(screen.getByText('商品/销售单元编码')).toBeInTheDocument();
    expect(screen.getByText('platform_sku / item_code / outer_id / sku_id')).toBeInTheDocument();
    expect(screen.getByText('店铺名称')).toBeInTheDocument();
    expect(screen.queryByText('数据导入设置 暂未开放')).not.toBeInTheDocument();
  });
});
