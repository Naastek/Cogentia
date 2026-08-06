import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = resolve(root, 'node_modules/chinese-global-compliant-geodata/dist/src/geojson/countries/as/chn/global');
const targetRoot = resolve(root, 'public/geo');

await mkdir(targetRoot, { recursive: true });
await Promise.all([1, 2, 3].map((level) => copyFile(
  resolve(sourceRoot, `chn-level-${level}.json`),
  resolve(targetRoot, `chn-level-${level}.json`)
)));
await copyFile(resolve(root, 'node_modules/chinese-global-compliant-geodata/LICENSE'), resolve(targetRoot, 'LICENSE.chinese-global-compliant-geodata.txt'));
