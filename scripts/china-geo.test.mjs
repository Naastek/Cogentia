import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { prepareChinaGeo } from '../frontend/scripts/prepare-china-geo.mjs';

test('geography preparation keeps exact national sources and license and partitions unchanged geometry by parent', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cogentia-geo-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source'), target = join(root, 'generated');
  await mkdir(source);
  const feature = gb => ({ type: 'Feature', properties: { gb, full_name: gb }, geometry: { type: 'Polygon', coordinates: [[[1, 2], [3, 4], [1, 2]]] } });
  const collection = { type: 'FeatureCollection', metadata: { source: 'synthetic' }, features: [feature('156110101'), feature('156330102'), feature('156330203'), feature('156710101')] };
  const original = JSON.stringify(collection, null, 2);
  for (const level of [1,2,3]) await writeFile(join(source, `chn-level-${level}.json`), original);
  const license = join(root, 'LICENSE');
  await writeFile(license, 'synthetic license');
  await prepareChinaGeo(source, target, license);
  assert.equal(await readFile(join(target, 'chn-level-3.json'), 'utf8'), original);
  assert.equal(await readFile(join(target, 'LICENSE.chinese-global-compliant-geodata.txt'), 'utf8'), 'synthetic license');
  for (const [level, parent, expected] of [[2,'11',[0]], [2,'33',[1,2]], [2,'71',[3]], [3,'1101',[0]], [3,'3301',[1]], [3,'3302',[2]], [3,'7101',[3]]]) {
    const shard = JSON.parse(await readFile(join(target, `chn-level-${level}`, `${parent}.json`), 'utf8'));
    assert.deepEqual(shard, { ...collection, features: expected.map(index => collection.features[index]) });
  }
});
