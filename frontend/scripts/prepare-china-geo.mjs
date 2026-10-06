import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function prepareChinaGeo(sourceRoot, targetRoot, licensePath) {
  await mkdir(targetRoot, { recursive: true });
  for (const level of [1, 2, 3]) {
    const filename = `chn-level-${level}.json`;
    // Retain the exact source for national views and rolling-deployment fallback.
    await copyFile(resolve(sourceRoot, filename), resolve(targetRoot, filename));
    if (level === 1) continue;
    const collection = JSON.parse(await readFile(resolve(sourceRoot, filename), 'utf8'));
    const groups = new Map();
    for (const feature of collection.features) {
      if (!feature.properties?.gb) continue;
      const code = String(feature.properties.gb).replace(/^156/, '').padStart(6, '0');
      if (!/^\d{6}$/.test(code)) continue;
      const parent = code.slice(0, level === 2 ? 2 : 4);
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(feature);
    }
    const directory = resolve(targetRoot, `chn-level-${level}`);
    await mkdir(directory, { recursive: true });
    for (const [parent, features] of groups) {
      // No coordinate simplification or boundary changes; only select features.
      await writeFile(resolve(directory, `${parent}.json`), JSON.stringify({ ...collection, features }));
    }
  }
  await copyFile(licensePath, resolve(targetRoot, 'LICENSE.chinese-global-compliant-geodata.txt'));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const packageRoot = resolve(root, 'node_modules/chinese-global-compliant-geodata');
  await prepareChinaGeo(resolve(packageRoot, 'dist/src/geojson/countries/as/chn/global'), resolve(root, 'public/geo'), resolve(packageRoot, 'LICENSE'));
}
