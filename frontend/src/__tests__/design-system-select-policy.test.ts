import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

function walkSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const fullPath = path.join(dir, entry);
    const stats = statSync(fullPath);

    if (stats.isDirectory()) {
      if (entry === '__tests__') {
        return [];
      }
      return walkSourceFiles(fullPath);
    }

    return fullPath.endsWith('.tsx') ? [fullPath] : [];
  });
}

describe('design-system select policy', () => {
  it('routes JSX dropdowns through the shared Select module instead of native select elements', () => {
    const srcRoot = path.resolve(__dirname, '..');
    const offenders = walkSourceFiles(srcRoot).filter((filePath) => {
      const source = readFileSync(filePath, 'utf8');
      return /<\/?select[\s>]/.test(source);
    });

    expect(offenders.map((filePath) => path.relative(srcRoot, filePath))).toEqual([]);
  });
});
