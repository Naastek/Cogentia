import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { INPUT_GROUPS, IMPLICIT_CONTRACTS, TASK_DEFINITION_VERSION, classifyInputPath, taskDefinitions } from './verification-tasks.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-verification-tasks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file(path, content = '') {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  } };
}

function byId(root) {
  return new Map(taskDefinitions(root).map(task => [task.id, task]));
}

test('task definitions dynamically register all supported script test extensions and keep canonical fields', t => {
  const f = fixture(t);
  for (const path of [
    'package.json', 'frontend/package.json', 'backend/package.json',
    'scripts/verify-architecture.mjs', 'scripts/verify-ui-contract.mjs',
    'scripts/verify-architecture.spec.mjs', 'scripts/verify-ui-contract.test.mjs', 'scripts/verify-design-tokens.mjs', 'scripts/verify-design-tokens.test.mjs',
    'scripts/future-regression.spec.cjs', 'scripts/portable.test.js', 'scripts/a/new.spec.mjs',
    'scripts/dependency-security-regressions.test.mjs', 'scripts/dependency-advisories-security.test.mjs', 'scripts/china-geo.test.mjs'
  ]) f.file(path, '{}');
  const tasks = taskDefinitions(f.root);
  const ids = tasks.map(task => task.id);
  assert.equal(TASK_DEFINITION_VERSION, 4);
  assert.ok(ids.includes('future-regression-tests'));
  assert.ok(ids.includes('portable-tests'));
  assert.ok(ids.includes('a.new-tests'));
  assert.equal(ids.some(id => id.includes('.test') || id.includes('.spec')), false);
  for (const item of tasks) {
    assert.deepEqual(Object.keys(item).sort(), ['command', 'cwd', 'dependsOn', 'environment', 'executionPolicy', 'id', 'inputGroups', 'kind', 'live', 'name', 'outputs', 'project', 'target']);
    assert.equal(item.name, item.id);
    assert.ok(Array.isArray(item.dependsOn));
    assert.ok(Array.isArray(item.inputGroups));
  }
  const definitions = byId(f.root);
  assert.deepEqual(definitions.get('verify-architecture-tests').command, ['node', '--test', 'scripts/verify-architecture.spec.mjs']);
  const tokenTests = definitions.get('verify-design-tokens-tests');
  assert.deepEqual(tokenTests.command, ['node', '--test', 'scripts/verify-design-tokens.test.mjs']);
  assert.ok(tokenTests.inputGroups.includes('design-token-contract'));
  assert.ok(tokenTests.inputGroups.includes('frontend-dependencies'));
  assert.ok(tokenTests.environment.includes('frontend-dependencies'));
  for (const id of ['dependency-security-regressions-tests', 'dependency-advisories-security-tests']) {
    const securityTests = definitions.get(id);
    for (const group of ['root-dependencies', 'frontend-dependencies', 'backend-dependencies']) {
      assert.ok(securityTests.environment.includes(group), `${id} needs ${group} in environment`);
      assert.ok(securityTests.inputGroups.includes(group), `${id} needs ${group} in inputs`);
    }
    for (const path of ['package-lock.json', 'frontend/package-lock.json', 'backend/package-lock.json']) {
      assert.notDeepEqual(taskInputHits(securityTests, path), [], `${path} must invalidate ${id}`);
    }
  }
  assert.ok(definitions.get('verify-ui-contract').inputGroups.includes('frontend-production'));
  for (const definition of tasks.filter(task => !task.live)) {
    for (const group of ['verification-execution', 'root-policy', 'root-dependencies']) assert.ok(definition.inputGroups.includes(group), `${definition.id} needs ${group}`);
  }
  assert.deepEqual(definitions.get('frontend-build').command, ['npm', 'run', 'bundle']);
  assert.equal(definitions.get('frontend-build').inputGroups.includes('frontend-test'), false);
  assert.equal(definitions.get('frontend-build').outputs.includes('frontend/public/geo'), true);
  assert.equal(definitions.get('backend-build').inputGroups.includes('backend-test'), false);
  assert.equal(definitions.get('frontend-build').environment.includes('backend-dependencies'), false);
  assert.equal(definitions.get('backend-build').environment.includes('frontend-dependencies'), false);
  assert.equal(definitions.get('frontend-typecheck').inputGroups.includes('backend-production'), false);
  assert.equal(definitions.get('backend-typecheck').inputGroups.includes('frontend-api'), false);
  assert.equal(definitions.get('backend-test').inputGroups.includes('scripts-production'), true);
  assert.equal(definitions.get('root-audit').dependsOn.includes('root-install'), true);
  assert.equal(definitions.get('frontend-typecheck').dependsOn.includes('frontend-install'), true);
  assert.deepEqual(definitions.get('frontend-typecheck').dependsOn, ['frontend-install']);
  assert.ok(definitions.get('china-geo-tests').inputGroups.includes('frontend-scripts-tool'));
  for (const id of ['frontend-audit', 'backend-audit', 'frontend-test', 'backend-test']) {
    assert.deepEqual(definitions.get(id).dependsOn, [id.split('-')[0] + '-install']);
  }
  for (const task of tasks.filter(task => task.kind === 'script-test')) assert.deepEqual(task.dependsOn, []);
  assert.deepEqual(definitions.get('frontend-build').dependsOn, ['frontend-install', 'frontend-typecheck']);
  assert.deepEqual(definitions.get('frontend-e2e').dependsOn, ['frontend-install', 'frontend-build'], 'build and dev-server geo preparation must not race');
  assert.ok(ids.indexOf('backend-test') < ids.indexOf('frontend-test'));
  assert.ok(ids.indexOf('frontend-test') < ids.indexOf('future-regression-tests'));
  assert.equal(definitions.get('backend-typecheck').dependsOn.includes('backend-install'), true);
});

test('input groups classify overlaps, exclude production tests, and leave unregistered paths unknown', () => {
  const categories = new Set(Object.values(INPUT_GROUPS).map(group => group.category));
  for (const category of ['production', 'test', 'fixture', 'tool-config', 'build-config', 'dependency', 'environment', 'documentation', 'unknown']) assert.ok(categories.has(category), category);
  assert.deepEqual(classifyInputPath('frontend/src/api/services/orders.ts').sort(), ['frontend-api', 'frontend-production', 'frontend-verification-tree']);
  assert.equal(classifyInputPath('frontend/src/api/services/orders.test.ts').includes('frontend-production'), false);
  assert.equal(classifyInputPath('frontend/src/api/services/orders.test.ts').includes('frontend-test'), true);
  assert.equal(classifyInputPath('backend/src/auth/pagePermissionMap.ts').includes('backend-auth'), true);
  assert.equal(classifyInputPath('docs/architecture.md').includes('root-policy'), true);
  assert.deepEqual(classifyInputPath('unregistered/generated.data'), []);
  assert.deepEqual(classifyInputPath('../outside.ts'), []);
});

test('implicit contracts expose the client/server permission seam only to test consumers', () => {
  const contract = IMPLICIT_CONTRACTS.find(item => item.id === 'frontend-backend-api-permission-contract');
  assert.ok(contract);
  for (const group of ['frontend-api', 'frontend-routes', 'frontend-permissions', 'frontend-types', 'backend-app', 'backend-auth', 'backend-middleware', 'backend-repository-projections']) assert.ok(contract.groups.includes(group), group);
  assert.deepEqual(contract.consumers, ['frontend-test', 'backend-test']);
  const tokenContract = IMPLICIT_CONTRACTS.find(item => item.id === 'design-token-json-css-contract');
  assert.deepEqual(tokenContract.consumers, ['verify-ui-contract', 'verify-design-tokens-tests']);
  for (const path of ['frontend/src/design-system/tokens/tokens.css', 'frontend/src/design-system/styles.css', 'frontend/src/design-system/tokens/tokens.json', 'frontend/src/design-system/tokens/token-map.json', 'docs/design/tokens.json']) {
    assert.ok(classifyInputPath(path).includes('design-token-contract'), path);
  }
});


function taskInputHits(definition, path) {
  return classifyInputPath(path).filter(group => definition.inputGroups.includes(group));
}

function contractInputHits(taskId, path) {
  const groups = new Set(IMPLICIT_CONTRACTS.filter(contract => contract.consumers.includes(taskId)).flatMap(contract => contract.groups));
  return classifyInputPath(path).filter(group => groups.has(group));
}

test('input rules isolate cross-side checks and never route test files into production builds', t => {
  const f = fixture(t);
  for (const path of ['package.json', 'frontend/package.json', 'backend/package.json', 'scripts/verify-architecture.mjs', 'scripts/verify-ui-contract.mjs']) f.file(path, '{}');
  const tasks = byId(f.root);
  const frontendBuild = tasks.get('frontend-build');
  const backendBuild = tasks.get('backend-build');
  const backendTest = tasks.get('backend-test');

  const normalFrontendPage = 'frontend/src/features/core/NormalPage.tsx';
  assert.deepEqual(taskInputHits(backendTest, normalFrontendPage), []);
  assert.deepEqual(contractInputHits('backend-test', normalFrontendPage), []);

  for (const path of [
    'frontend/src/app/Permission.test.tsx',
    'backend/src/auth/session.spec.ts',
    'backend/scripts/repair.test.mjs'
  ]) {
    assert.deepEqual(taskInputHits(path.startsWith('frontend') ? frontendBuild : backendBuild, path), [], `${path} must not invalidate its production build`);
  }

  for (const path of ['.env.new', 'frontend/.env.added', 'backend/.env.deleted']) {
    assert.notDeepEqual(classifyInputPath(path), [], `${path} must be classified even when it is newly added or deleted`);
  }
});
