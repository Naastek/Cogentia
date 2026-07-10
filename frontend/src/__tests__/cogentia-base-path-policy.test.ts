import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendRoot = join(__dirname, '..', '..');
const repositoryRoot = join(frontendRoot, '..');

function walkFiles(root: string): string[] {
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root).flatMap((entry) => {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      return walkFiles(path);
    }
    return [path];
  });
}

describe('shared-origin base path policy', () => {
  it('renders all app shells with explicit base-path-aware navigation models', () => {
    const shellUsages = walkFiles(join(frontendRoot, 'src'))
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => !file.endsWith(join('design-system', 'layout', 'AppShell', 'Component.tsx')))
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        return [...source.matchAll(/<AppShell\b[\s\S]*?>/g)]
          .filter((match) => !match[0].includes('navModel='))
          .map((match) => `${relative(repositoryRoot, file)}: ${match[0].replace(/\s+/g, ' ')}`);
      });

    expect(shellUsages).toEqual([]);
  });

  it('keeps staging frontend build argument defaults generic', () => {
    const compose = readFileSync(join(repositoryRoot, 'docker-compose.staging.yml'), 'utf8');

    expect(compose).toContain('VITE_API_BASE_URL: ${VITE_API_BASE_URL:-/api}');
    expect(compose).toContain('VITE_APP_BASE_PATH: ${VITE_APP_BASE_PATH:-}');
    expect(compose).toContain('VITE_ASSET_BASE: ${VITE_ASSET_BASE:-/}');
  });

  it('copies public runtime assets into the container build before Vite runs', () => {
    const dockerfile = readFileSync(join(frontendRoot, 'Dockerfile'), 'utf8');
    const publicCopy = dockerfile.indexOf('COPY public ./public');
    const viteBuild = dockerfile.indexOf('RUN npm run build');

    expect(publicCopy).toBeGreaterThan(-1);
    expect(publicCopy).toBeLessThan(viteBuild);
  });
});
