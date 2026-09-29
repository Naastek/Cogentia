import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..', '..');
const repositoryRoot = join(projectRoot, '..');
const forbiddenSourceKind = ['mo', 'ck'].join('');

function parseNginxSizeToBytes(value: string): number {
  const match = value.trim().match(/^(\d+)([kKmMgG])?$/);
  if (!match) {
    return Number.NaN;
  }

  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase() ?? '';
  const multiplier = unit === 'g' ? 1024 * 1024 * 1024 : unit === 'm' ? 1024 * 1024 : unit === 'k' ? 1024 : 1;

  return amount * multiplier;
}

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

describe('runtime data source policy', () => {
  it('keeps Docker dependency installation separate from the explicit bounded audit gate', () => {
    const dockerfile = readFileSync(join(projectRoot, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('npm ci --no-audit');
  });
  it('ships only the backend data source in production code', () => {
    const sourceFiles = [
      ...walkFiles(join(projectRoot, 'src')).filter((path) => !path.includes('__tests__')),
      join(projectRoot, 'vite.config.ts'),
      join(projectRoot, 'tsconfig.app.json'),
      join(projectRoot, 'vitest.config.ts'),
      join(repositoryRoot, 'README.md'),
      join(repositoryRoot, 'docs', 'api', 'README.md'),
      join(repositoryRoot, 'docs', 'api', 'openapi.yaml')
    ];

    const patterns = [
      new RegExp(`\\bApiMode\\s*=\\s*['"]${forbiddenSourceKind}['"]`),
      new RegExp(`mode:\\s*['"]${forbiddenSourceKind}['"]`),
      new RegExp(['VITE_API', 'MODE'].join('_')),
      new RegExp(`${forbiddenSourceKind}Response`),
      new RegExp(`${forbiddenSourceKind}Data`),
      new RegExp(`@${forbiddenSourceKind}`),
      new RegExp(`src\\/${forbiddenSourceKind}`),
      new RegExp(`getActive${forbiddenSourceKind[0].toUpperCase()}${forbiddenSourceKind.slice(1)}User`),
      new RegExp(`activate${forbiddenSourceKind[0].toUpperCase()}${forbiddenSourceKind.slice(1)}Role`),
      new RegExp(`set${forbiddenSourceKind[0].toUpperCase()}${forbiddenSourceKind.slice(1)}Permissions`),
      new RegExp(['模', '拟'].join(''))
    ];

    const violations = sourceFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return patterns.filter((pattern) => pattern.test(source)).map((pattern) => `${relative(repositoryRoot, file)} contains ${pattern}`);
    });

    expect(violations).toEqual([]);
    expect(existsSync(join(projectRoot, 'src', forbiddenSourceKind))).toBe(false);
  });

  it('keeps local validation output free of known toolchain warnings', () => {
    const viteConfig = readFileSync(join(projectRoot, 'vite.config.ts'), 'utf8');
    const vitestConfig = readFileSync(join(projectRoot, 'vitest.config.ts'), 'utf8');

    expect(vitestConfig).toContain('environmentOptions');
    expect(vitestConfig).toContain("url: 'http://127.0.0.1:5173/'");
    expect(viteConfig).toContain('manualChunks');
  });

  it('blocks unmocked test requests to the live backend', async () => {
    await expect(fetch('http://127.0.0.1:8787/api/products')).rejects.toThrow(/Blocked unmocked test fetch to live backend/);
  });

  it('ships staging Nginx with baseline browser security headers and Node LTS build image', () => {
    const nginxConfig = readFileSync(join(projectRoot, 'nginx.conf'), 'utf8');
    const dockerfile = readFileSync(join(projectRoot, 'Dockerfile'), 'utf8');

    for (const header of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
      expect(nginxConfig).toContain(header);
    }
    expect(nginxConfig).toMatch(/resolver\s+127\.0\.0\.11\s+valid=5s\s+ipv6=off;/);
    expect(nginxConfig).toContain('set $backend_origin http://backend:8787;');
    expect(nginxConfig).toMatch(/location\s+=\s+\/live\s*\{[^}]*proxy_pass\s+\$backend_origin\$request_uri;/s);
    expect(nginxConfig).not.toMatch(/proxy_pass\s+http:\/\/backend:/);
    expect(dockerfile).toContain('FROM node:24-slim AS build');
    expect(dockerfile).not.toContain('node:25');
  });

  it('gives versioned assets durable caching without weakening HTML, GeoJSON, or 404 behavior', () => {
    const nginxConfig = readFileSync(join(projectRoot, 'nginx.conf'), 'utf8');

    expect(nginxConfig).toMatch(/map\s+"\$status:\$uri"\s+\$cogentia_cache_control\s*\{/);
    expect(nginxConfig).toContain('~^[45][0-9][0-9]: "no-store";');
    expect(nginxConfig).toContain('"~^[23][0-9][0-9]:/assets/[^/]+-[A-Za-z0-9_-]{8}\\\\.(?:js|css)$"');
    expect(nginxConfig).toContain('~^[23][0-9][0-9]:/geo/');
    expect(nginxConfig).toContain('max-age=31536000, immutable');
    expect(nginxConfig).toContain('max-age=86400, must-revalidate');
    expect(nginxConfig).toContain('~^[23][0-9][0-9]:/index\\.html$ "no-cache";');
    expect(nginxConfig).toContain('add_header Cache-Control $cogentia_cache_control always;');
    expect(nginxConfig).toMatch(/location\s+\^~\s+\/api\/\s*\{[^}]*proxy_pass\s+\$backend_origin\$request_uri;/s);
    expect(nginxConfig).toMatch(/location ~\* \\\.\(\?:css\|js\|mjs\|map\|json\|png[\s\S]*?try_files \$uri =404;/);
    expect(nginxConfig).not.toMatch(/location\s+[^{}]+\{[^}]*add_header/s);
  });

  it('allows outbound workbook uploads to reach backend payload validation', () => {
    const nginxConfig = readFileSync(join(projectRoot, 'nginx.conf'), 'utf8');
    const maxBodySize = nginxConfig.match(/\bclient_max_body_size\s+([^;]+);/)?.[1];

    expect(maxBodySize).toBeDefined();
    expect(parseNginxSizeToBytes(maxBodySize ?? '')).toBeGreaterThan(20 * 1024 * 1024);
  });
});
