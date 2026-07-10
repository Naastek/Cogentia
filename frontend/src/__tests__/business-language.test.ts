import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const businessSourceFiles = [
  '../features/inventory/OutboundImportPage.tsx',
  '../features/inventory/OutboundImportConflictPage.tsx',
  '../features/core/CorePages.tsx',
  '../features/product/ProductDetailPage.tsx',
  '../features/profit/ProfitDashboardPage.tsx',
  '../features/sales-ops/DataImportSettingsPage.tsx'
];

const forbiddenUserFacingPhrases = [
  '生成预览',
  '重新预览',
  '后端预览',
  '等待出库预览',
  '预览通过',
  '请先生成可确认预览'
];

describe('business interface language', () => {
  it('uses user task language instead of import implementation language', () => {
    const offenders = businessSourceFiles.flatMap((relativePath) => {
      const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
      return forbiddenUserFacingPhrases
        .filter((phrase) => source.includes(phrase))
        .map((phrase) => `${relativePath}: ${phrase}`);
    });

    expect(offenders).toEqual([]);
  });
});
