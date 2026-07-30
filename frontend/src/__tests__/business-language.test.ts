import { readdirSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(import.meta.dirname, '..');
const forbiddenUserFacingPhrases = [
  '生成预览',
  '重新预览',
  '后端预览',
  '等待出库预览',
  '预览通过',
  '请先生成可确认预览',
  '仓库编码',
  '货品编码',
  '仓库 SKU 编码',
  '仓库货品编码',
  '货品仓库编码',
  '发货编码',
  '出库编码',
  '销售单元编码',
  '组成货品',
  '未配置组件',
  '待完善货品',
  '费用账本',
  '渠道报价',
  '渠道贡献利润',
  '渠道费用',
  '渠道 Key',
  '导入任务',
  '导入批次',
  '任务历史',
  '审计日志'
];

function businessSourceFiles(directory = sourceRoot): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = resolve(directory, entry.name);
    const relativePath = relative(sourceRoot, absolutePath);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || relativePath === 'design-system/preview') {
        return [];
      }
      return businessSourceFiles(absolutePath);
    }
    if (!['.ts', '.tsx'].includes(extname(entry.name)) || entry.name.includes('.test.') || entry.name.includes('.spec.')) {
      return [];
    }
    return [absolutePath];
  });
}

function visibleLiteralTexts(filePath: string) {
  const source = readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const texts: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
      texts.push(node.text);
    } else if (
      node.kind === ts.SyntaxKind.TemplateHead ||
      node.kind === ts.SyntaxKind.TemplateMiddle ||
      node.kind === ts.SyntaxKind.TemplateTail
    ) {
      texts.push((node as ts.TemplateLiteralLikeNode).text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return texts;
}

describe('business interface language', () => {
  it('uses user task language in business UI literals across the repository', () => {
    const files = businessSourceFiles();
    const offenders = files.flatMap((filePath) =>
      visibleLiteralTexts(filePath).flatMap((text) =>
        forbiddenUserFacingPhrases
          .filter((phrase) => text.includes(phrase))
          .map((phrase) => `${relative(sourceRoot, filePath)}: ${phrase}`)
      )
    );

    expect(files.some((filePath) => relative(sourceRoot, filePath).startsWith('features/'))).toBe(true);
    expect(files.every((filePath) => !relative(sourceRoot, filePath).startsWith('design-system/preview'))).toBe(true);
    expect(offenders).toEqual([]);
  });

  it('keeps genuine business preview language such as gross-margin estimates', () => {
    const productDetail = resolve(sourceRoot, 'features/product/ProductDetailPage.tsx');
    expect(visibleLiteralTexts(productDetail)).toContain('毛利预览');
  });

  it('uses 货品编号 for the warehouse combination identifier and 仓库编号 for warehouses', () => {
    const corePages = visibleLiteralTexts(resolve(sourceRoot, 'features/core/CorePages.tsx'));
    expect(corePages).toContain('货品编号');
    expect(corePages).toContain('仓库编号');
    expect(corePages).toContain('维护负责人');
  });
});
