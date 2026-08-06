import { readdirSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(import.meta.dirname, '..');
const featuresRoot = resolve(sourceRoot, 'features');

function featureSourceFiles(directory = featuresRoot): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      return featureSourceFiles(absolutePath);
    }
    if (!['.ts', '.tsx'].includes(extname(entry.name)) || entry.name.includes('.test.') || entry.name.includes('.spec.')) {
      return [];
    }
    return [absolutePath];
  });
}

describe('table personalization policy', () => {
  it('gives every business DataTable an explicit stable preference identity', () => {
    const offenders: string[] = [];

    for (const filePath of featureSourceFiles()) {
      const source = readFileSync(filePath, 'utf8');
      const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tagName = node.tagName.getText(sourceFile);
          if (tagName === 'DataTable' && !node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === 'preferenceKey')) {
            const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
            offenders.push(`${relative(sourceRoot, filePath)}:${line}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(offenders).toEqual([]);
  });

  it('keeps the outbound conflict processing column fixed at the right edge', () => {
    const source = readFileSync(resolve(featuresRoot, 'inventory/OutboundImportConflictPage.tsx'), 'utf8');
    expect(source).toMatch(/key:\s*'actions',[\s\S]*?reorderable:\s*false,[\s\S]*?title:\s*'处理'/);
    expect(source).toMatch(/key:\s*'actions',[\s\S]*?width:\s*700/);
  });

  it('keeps the outbound shop selector wide enough to identify platform, shop, and code', () => {
    const styles = readFileSync(resolve(featuresRoot, 'inventory/OutboundPages.css'), 'utf8');
    expect(styles).toMatch(/\.outbound-conflict-page__shop-actions\s*\{[^}]*grid-template-columns:\s*minmax\(440px,\s*1fr\)\s+auto\s+auto;/);
  });
});
