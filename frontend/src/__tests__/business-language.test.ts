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
  '请先生成可确认预览'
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
});
