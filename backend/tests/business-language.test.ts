import { readdirSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(import.meta.dirname, '..', 'src');
const retiredIdentifierTerms = [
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
    '商品名称',
    '正式商品',
    'SKU 价格',
    'SKU 映射数',
    'SKU 行金额',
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
const allowedHistoricalLiterals = new Set([
    '确认销售单元仓库编码导入',
    '创建渠道报价'
]);

function sourceFiles(directory = sourceRoot): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const absolutePath = resolve(directory, entry.name);
        if (entry.isDirectory())
            return sourceFiles(absolutePath);
        if (!['.ts', '.tsx'].includes(extname(entry.name)) || entry.name.includes('.test.') || entry.name.includes('.spec.'))
            return [];
        return [absolutePath];
    });
}

function literalTexts(filePath: string) {
    const source = readFileSync(filePath, 'utf8');
    const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const texts: string[] = [];
    const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) ||
            node.kind === ts.SyntaxKind.TemplateHead ||
            node.kind === ts.SyntaxKind.TemplateMiddle ||
            node.kind === ts.SyntaxKind.TemplateTail) {
            texts.push((node as ts.StringLiteralLike).text);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return texts;
}

describe('backend business interface language', () => {
    it('uses 货品编号 for the shared warehouse combination identifier', () => {
        const offenders = sourceFiles().flatMap((filePath) =>
            literalTexts(filePath).filter((text) => !allowedHistoricalLiterals.has(text)).flatMap((text) =>
                retiredIdentifierTerms
                    .filter((term) => text.includes(term))
                    .map((term) => `${relative(sourceRoot, filePath)}: ${term}`)
            )
        );

        expect(offenders).toEqual([]);
    });
});
