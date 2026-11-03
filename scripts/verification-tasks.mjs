import { existsSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { testInventory } from './verification-files.mjs';

export const TASK_DEFINITION_VERSION = 4;

const TEST_SUFFIX = /\.(?:test|spec)\.[cm]?js$/;
const taskIdPattern = /^[a-z][a-z0-9.-]{0,79}$/;

const TEST_EXTENSIONS = Object.freeze(['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts']);
const TEST_NAMES = Object.freeze(['test', 'spec']);

function testPathPatterns(prefix) {
  return [
    ...TEST_NAMES.flatMap(name => TEST_EXTENSIONS.map(extension => `${prefix}/**/*.${name}.${extension}`)),
    `${prefix}/**/__tests__/**`,
    `${prefix}/**/tests/**`
  ];
}

const scriptTestPatterns = testPathPatterns('scripts');
const frontendTestPatterns = testPathPatterns('frontend');
const backendTestPatterns = testPathPatterns('backend');

/**
 * Stable input vocabulary for the verification planner. Patterns use the
 * node:path.matchesGlob syntax and are workspace-relative POSIX paths.
 */
export const INPUT_GROUPS = Object.freeze({
  'root-policy': Object.freeze({
    patterns: ['AGENTS.md', 'CLAUDE.md', 'UI_SYSTEM_CONTRACT.md', 'docs/development-standards.md', 'docs/architecture.md'],
    category: 'documentation', description: '全任务必须遵守的工程、架构与 UI 规范。'
  }),
  'verification-execution': Object.freeze({
    patterns: ['scripts/check-all.sh', 'scripts/check-all.mjs', 'scripts/verification-ci.mjs', 'scripts/verification-files.mjs', 'scripts/verification-inventory.mjs', 'scripts/verification-tasks.mjs', 'scripts/verification-inputs.mjs', 'scripts/verification-plan.mjs', 'scripts/verification-cache.mjs', 'scripts/verification-diagnostics.mjs', 'scripts/verification-task-cache.mjs', 'scripts/nx-projects.mjs', 'scripts/nx-task.mjs', 'scripts/nx-plugin.cjs', 'nx.json', 'nx-projects.json', 'package.json', 'package-lock.json'],
    category: 'tool-config', description: '验证执行器、输入计划、收据和 Nx 编排的公共事实来源。'
  }),
  'root-tool-config': Object.freeze({
    patterns: ['nx.json', 'nx-projects.json', 'scripts/nx-plugin.cjs'],
    category: 'tool-config', description: '根目录验证编排与 Nx 发现配置。'
  }),
  'root-dependencies': Object.freeze({
    patterns: ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc'],
    category: 'dependency', description: '根目录工具依赖与锁定版本。'
  }),
  'root-environment': Object.freeze({
    patterns: ['.env*', 'docker-compose*.yml', 'docker-compose*.yaml', 'Dockerfile*'],
    category: 'environment', description: '根目录环境、容器与运行时配置。'
  }),
  'scripts-production': Object.freeze({
    patterns: ['scripts/**'], exclude: scriptTestPatterns,
    category: 'production', description: '验证、发布与运营脚本的非测试实现。'
  }),
  'scripts-test': Object.freeze({
    patterns: scriptTestPatterns, category: 'test', description: 'Node 脚本的动态回归测试文件。'
  }),
  'frontend-verification-tree': Object.freeze({
    patterns: ['frontend/**'], category: 'test', description: '前端 typecheck、test 与 lint 的保守全树输入。'
  }),
  'frontend-production': Object.freeze({
    patterns: ['frontend/src/**'], exclude: frontendTestPatterns,
    category: 'production', description: '前端应用生产源码；生产构建再由 TypeScript 导入闭包收窄。'
  }),
  'frontend-api': Object.freeze({
    patterns: ['frontend/src/api/**'], exclude: frontendTestPatterns,
    category: 'production', description: '前端 HTTP 客户端、服务与公共返回值契约。'
  }),
  'frontend-routes': Object.freeze({
    patterns: ['frontend/src/app/routes.ts', 'frontend/src/app/modules.ts', 'frontend/src/app/**/route*.ts', 'frontend/src/app/**/route*.tsx'], exclude: frontendTestPatterns,
    category: 'production', description: '前端页面发布、路由和模块入口。'
  }),
  'frontend-permissions': Object.freeze({
    patterns: ['frontend/src/**/permission/**', 'frontend/src/**/*permission*.ts', 'frontend/src/**/*permission*.tsx', 'frontend/src/**/*Permission*.ts', 'frontend/src/**/*Permission*.tsx'], exclude: frontendTestPatterns,
    category: 'production', description: '前端权限门、可见性与字段展示策略。'
  }),
  'frontend-types': Object.freeze({
    patterns: ['frontend/src/types/**', 'frontend/src/**/*.d.ts', 'frontend/src/**/*types*.ts', 'frontend/src/**/*Types*.ts'], exclude: frontendTestPatterns,
    category: 'production', description: '前端公共类型与接口定义。'
  }),
  'frontend-test': Object.freeze({
    patterns: frontendTestPatterns, category: 'test', description: '前端单元、组件与策略测试。'
  }),
  'frontend-e2e': Object.freeze({
    patterns: ['frontend/e2e/**'], category: 'test', description: '浏览器金丝雀与 Playwright 测试。'
  }),
  'frontend-assets': Object.freeze({
    patterns: ['frontend/index.html', 'frontend/public/**', 'frontend/assets/**'], exclude: frontendTestPatterns,
    category: 'production', description: '前端入口与静态资源。'
  }),
  'frontend-fixtures': Object.freeze({
    patterns: ['frontend/e2e/**/fixtures/**', 'frontend/e2e/**/*fixture*'], category: 'fixture', description: '前端浏览器测试所需的合成 fixture。'
  }),
  'frontend-scripts-tool': Object.freeze({
    patterns: ['frontend/scripts/**'], exclude: frontendTestPatterns,
    category: 'tool-config', description: '前端构建、浏览器和本地验收辅助脚本。'
  }),
  'frontend-build-config': Object.freeze({
    patterns: ['frontend/tsconfig*.json', 'frontend/vite.config.js', 'frontend/vite.config.mjs', 'frontend/vite.config.ts', 'frontend/local-preview-plugin.ts', 'frontend/scripts/prepare-china-geo.mjs'],
    category: 'build-config', description: '前端编译、Vite 与构建前资源准备配置。'
  }),
  'frontend-tool-config': Object.freeze({
    patterns: ['frontend/eslint.config.js', 'frontend/playwright.config.js', 'frontend/playwright.config.ts', 'frontend/vitest.config.js', 'frontend/vitest.config.ts'],
    category: 'tool-config', description: '前端 lint、测试和浏览器工具配置。'
  }),
  'frontend-dependencies': Object.freeze({
    patterns: ['frontend/package.json', 'frontend/package-lock.json', 'frontend/npm-shrinkwrap.json', 'frontend/.npmrc'],
    category: 'dependency', description: '前端 npm 清单、锁文件和 npm 配置。'
  }),
  'design-token-contract': Object.freeze({
    patterns: ['frontend/src/design-system/tokens/tokens.css', 'frontend/src/design-system/styles.css', 'frontend/src/design-system/tokens/tokens.json', 'frontend/src/design-system/tokens/token-map.json', 'docs/design/tokens.json'],
    category: 'production', description: '设计令牌 CSS、运行时 JSON、映射及公开文档镜像的同步校验输入。'
  }),
  'frontend-environment': Object.freeze({
    patterns: ['frontend/.env*'], category: 'environment', description: '前端本地或目标环境变量文件。'
  }),
  'backend-verification-tree': Object.freeze({
    patterns: ['backend/**'], category: 'test', description: '后端 typecheck、test 与 lint 的保守全树输入。'
  }),
  'backend-production': Object.freeze({
    patterns: ['backend/src/**'], exclude: backendTestPatterns,
    category: 'production', description: '后端应用、工作流、仓储与运行时生产源码。'
  }),
  'backend-scripts-production': Object.freeze({
    patterns: ['backend/scripts/**'], exclude: backendTestPatterns,
    category: 'production', description: '后端运营、维护与本地验收脚本的非测试实现。'
  }),
  'backend-app': Object.freeze({
    patterns: ['backend/src/app.ts', 'backend/src/server.ts', 'backend/src/app/**'], exclude: backendTestPatterns,
    category: 'production', description: '后端 HTTP 应用、路由与响应边界。'
  }),
  'backend-auth': Object.freeze({
    patterns: ['backend/src/auth/**', 'backend/src/auth*.ts', 'backend/src/**/pagePermissionMap.ts'], exclude: backendTestPatterns,
    category: 'production', description: '后端身份、角色与页面权限有效投影。'
  }),
  'backend-middleware': Object.freeze({
    patterns: ['backend/src/middleware/**', 'backend/src/**/*middleware*.ts', 'backend/src/**/*Middleware*.ts'], exclude: backendTestPatterns,
    category: 'production', description: '后端鉴权、校验、脱敏和请求中间件。'
  }),
  'backend-repository-projections': Object.freeze({
    patterns: ['backend/src/db/repositories/**', 'backend/src/**/*repository*.ts', 'backend/src/**/*Repository*.ts', 'backend/src/**/*projection*.ts', 'backend/src/**/*Projection*.ts'], exclude: backendTestPatterns,
    category: 'production', description: '后端仓储查询与面向客户端的字段投影。'
  }),
  'backend-test': Object.freeze({
    patterns: backendTestPatterns, category: 'test', description: '后端 Vitest、API 与数据库回归测试。'
  }),
  'backend-fixtures': Object.freeze({
    patterns: ['backend/tests/**/fixtures/**', 'backend/tests/**/*fixture*', 'backend/scripts/seed-local-*.ts'],
    category: 'fixture', description: '后端测试和本地验收的显式合成 fixture。'
  }),
  'backend-build-config': Object.freeze({
    patterns: ['backend/tsconfig*.json'], category: 'build-config', description: '后端 TypeScript 编译边界。'
  }),
  'backend-tool-config': Object.freeze({
    patterns: ['backend/eslint.config.js', 'backend/vitest.config.js', 'backend/vitest.config.ts'],
    category: 'tool-config', description: '后端 lint 与测试工具配置。'
  }),
  'backend-dependencies': Object.freeze({
    patterns: ['backend/package.json', 'backend/package-lock.json', 'backend/npm-shrinkwrap.json', 'backend/.npmrc'],
    category: 'dependency', description: '后端 npm 清单、锁文件和 npm 配置。'
  }),
  'backend-environment': Object.freeze({
    patterns: ['backend/.env*'], category: 'environment', description: '后端本地或目标环境变量文件。'
  }),
  documentation: Object.freeze({
    patterns: ['README.md', 'docs/**', '**/README.md'], category: 'documentation', description: '说明文档；除工程规范外默认不触发执行任务。'
  }),
  unknown: Object.freeze({
    patterns: [], category: 'unknown', description: '未登记路径由输入计划器保守加入所有任务。'
  })
});

/**
 * Cross-boundary contracts intentionally consumed by tests, not production
 * builds. `groups` names the participating input groups and `consumers` names
 * canonical task ids that must include the contract in their input plan.
 */
export const IMPLICIT_CONTRACTS = Object.freeze([
  Object.freeze({
    id: 'frontend-backend-api-permission-contract',
    groups: Object.freeze(['frontend-api', 'frontend-routes', 'frontend-permissions', 'frontend-types', 'backend-app', 'backend-auth', 'backend-middleware', 'backend-repository-projections']),
    consumers: Object.freeze(['frontend-test', 'backend-test'])
  }),
  Object.freeze({
    id: 'architecture-ui-source-contract',
    groups: Object.freeze(['frontend-production', 'frontend-api', 'frontend-routes', 'frontend-types', 'frontend-scripts-tool', 'backend-production', 'backend-scripts-production', 'scripts-production']),
    consumers: Object.freeze(['verify-architecture', 'verify-ui-contract'])
  }),
  Object.freeze({
    id: 'design-token-json-css-contract',
    groups: Object.freeze(['design-token-contract', 'frontend-dependencies', 'scripts-production']),
    consumers: Object.freeze(['verify-ui-contract', 'verify-design-tokens-tests'])
  }),
  Object.freeze({
    id: 'backend-operations-script-contract',
    groups: Object.freeze(['scripts-production', 'scripts-test', 'backend-production', 'backend-scripts-production', 'backend-test', 'backend-fixtures']),
    consumers: Object.freeze(['backend-test'])
  })
]);

function normalizedPath(value) {
  if (typeof value !== 'string') return '';
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

function matches(path, patterns = []) {
  return patterns.some(pattern => matchesGlob(path, pattern));
}

/** Returns every registered input group matching a workspace-relative path. */
export function classifyInputPath(path) {
  path = normalizedPath(path);
  if (!path || path.startsWith('/') || path === '..' || path.startsWith('../')) return [];
  return Object.entries(INPUT_GROUPS)
    .filter(([id, group]) => id !== 'unknown' && matches(path, group.patterns) && !matches(path, group.exclude))
    .map(([id]) => id);
}

function scriptTestTaskId(file) {
  const relative = file.slice('scripts/'.length);
  const id = relative.replace(TEST_SUFFIX, '-tests').replaceAll('/', '.');
  if (!taskIdPattern.test(id)) throw new Error(`Verification task definitions: unsupported script test path ${file}`);
  return id;
}

function task({ id, cwd, command, project, target, dependsOn = [], live = false, kind, outputs = [], environment, inputGroups, executionPolicy }) {
  if (!taskIdPattern.test(id)) throw new Error(`Verification task definitions: invalid task id ${id}`);
  return {
    id,
    name: id,
    cwd,
    command,
    project,
    target,
    dependsOn: [...dependsOn],
    live,
    kind,
    outputs: [...outputs],
    environment: [...environment],
    inputGroups: [...inputGroups],
    executionPolicy: executionPolicy ?? (live ? 'always-execute' : 'execute-or-valid-task-receipt')
  };
}

const policy = ['root-policy', 'verification-execution', 'root-dependencies', 'root-environment'];
const frontendVerificationInputs = [
  ...policy, 'frontend-verification-tree', 'frontend-scripts-tool', 'frontend-assets',
  'frontend-build-config', 'frontend-tool-config', 'frontend-dependencies', 'frontend-environment'
];
const backendVerificationInputs = [
  ...policy, 'backend-verification-tree', 'backend-scripts-production', 'backend-fixtures',
  'backend-build-config', 'backend-tool-config', 'backend-dependencies', 'backend-environment'
];
const frontendTestInputs = [...frontendVerificationInputs, 'backend-production'];
const backendTestInputs = [
  ...backendVerificationInputs, 'scripts-production', 'scripts-test',
  'frontend-api', 'frontend-routes', 'frontend-permissions', 'frontend-types'
];

function appendTask(tasks, definition) {
  if (tasks.some(task => task.id === definition.id)) throw new Error(`Verification task definitions: duplicate task ${definition.id}`);
  // Every cacheable check is coupled to the canonical runner and its receipt
  // evidence. Keep this rule here so input planning never needs a second list.
  if (!definition.live) {
    definition.inputGroups = [...new Set(['verification-execution', 'root-policy', 'root-dependencies', ...definition.inputGroups])];
  }
  tasks.push(definition);
}

/**
 * Single canonical task and input-rule registry. Install tasks intentionally
 * remain visible in the DAG; the outer gate owns their mutation and adapters
 * filter them from executable graphs.
 */
export function taskDefinitions(root) {
  const tasks = [];
  const scripts = testInventory(root).groups.scripts;
  const scriptTests = scripts.map(file => ({ file, id: scriptTestTaskId(file) }));

  const contractNames = ['verify-architecture', 'verify-ui-contract'];
  for (const name of contractNames) {
    const contractTest = scriptTests.find(item => item.id === `${name}-tests`);
    const testId = contractTest?.id;
    if (contractTest) {
      appendTask(tasks, task({
        id: testId, cwd: '.', command: ['node', '--test', contractTest.file], project: 'verification', target: testId,
        dependsOn: [], live: false, kind: 'script-test', outputs: [],
        environment: ['node', 'platform', 'root-dependencies'], inputGroups: [...policy, 'scripts-production', 'scripts-test', 'root-dependencies', 'root-tool-config', 'root-environment']
      }));
    }
    appendTask(tasks, task({
      id: name, cwd: '.', command: ['node', `scripts/${name}.mjs`], project: 'verification', target: name,
      dependsOn: testId ? [testId] : [], live: false, kind: 'contract', outputs: [],
      environment: ['node', 'platform', 'root-dependencies', 'frontend-dependencies'], inputGroups: [...policy, 'scripts-production', 'scripts-test', 'frontend-production', 'frontend-api', 'frontend-routes', 'frontend-permissions', 'frontend-types', 'frontend-assets', 'frontend-scripts-tool', 'frontend-build-config', 'frontend-tool-config', 'frontend-dependencies', 'backend-production', 'backend-scripts-production', 'backend-app', 'backend-auth', 'backend-middleware', 'backend-repository-projections', 'backend-build-config', 'backend-tool-config']
    }));
  }

  for (const { file, id } of scriptTests.filter(item => !contractNames.some(name => item.id === `${name}-tests`)).sort((a, b) => a.id.localeCompare(b.id))) {
    const dependencyGroups = ['dependency-security-regressions-tests', 'dependency-advisories-security-tests', 'nx-minimatch-tests'].includes(id)
      ? ['frontend-dependencies', 'backend-dependencies']
      : id === 'verify-design-tokens-tests' ? ['frontend-dependencies'] : [];
    appendTask(tasks, task({
      id, cwd: '.', command: ['node', '--test', file], project: 'verification', target: id,
      dependsOn: [], live: false, kind: 'script-test', outputs: [],
      environment: ['node', 'platform', 'root-dependencies', ...dependencyGroups], inputGroups: [...policy, 'scripts-production', 'scripts-test', 'root-dependencies', 'root-tool-config', 'root-environment', ...dependencyGroups, ...(id === 'verify-design-tokens-tests' ? ['design-token-contract'] : []), ...(id === 'china-geo-tests' ? ['frontend-scripts-tool'] : [])]
    }));
  }

  for (const side of ['frontend', 'backend']) {
    if (!existsSync(`${root}/${side}/package.json`)) continue;
    const installId = `${side}-install`;
    appendTask(tasks, task({
      id: installId, cwd: side, command: ['npm', 'ci', '--no-audit'], project: side, target: 'install', dependsOn: [], live: false,
      kind: 'install', outputs: [`${side}/node_modules`], environment: ['node', 'npm', 'platform', 'root-dependencies', `${side}-dependencies`, 'npm-config', 'process-environment'],
      inputGroups: [...policy, `${side}-dependencies`, `${side}-environment`, 'root-dependencies', 'root-environment'], executionPolicy: 'verify-installed-contents-or-install'
    }));
  }
  if (existsSync(`${root}/package.json`)) {
    appendTask(tasks, task({
      id: 'root-install', cwd: '.', command: ['npm', 'ci', '--no-audit'], project: 'verification', target: 'root-install', dependsOn: [], live: false,
      kind: 'install', outputs: ['node_modules'], environment: ['node', 'npm', 'platform', 'root-dependencies', 'npm-config', 'process-environment'],
      inputGroups: [...policy, 'root-dependencies', 'root-environment'], executionPolicy: 'verify-installed-contents-or-install'
    }));
  }

  if (tasks.some(task => task.id === 'frontend-install')) {
    const stages = [
      ['frontend-typecheck', 'typecheck', ['npm', 'run', 'typecheck'], 'typecheck', [], frontendVerificationInputs],
      ['frontend-test', 'test', ['npm', 'run', 'test'], 'test', [], frontendTestInputs],
      ['frontend-build', 'build', ['npm', 'run', 'bundle'], 'build', ['frontend/dist', 'frontend/public/geo'], [...policy, 'frontend-production', 'frontend-api', 'frontend-routes', 'frontend-permissions', 'frontend-types', 'frontend-assets', 'frontend-scripts-tool', 'frontend-build-config', 'frontend-dependencies', 'frontend-environment']],
      ['frontend-lint', 'lint', ['npm', 'run', 'lint'], 'lint', [], frontendVerificationInputs],
      ['frontend-e2e', 'e2e', ['npm', 'run', 'e2e'], 'e2e', ['output/playwright'], [...frontendVerificationInputs, 'frontend-e2e', 'frontend-fixtures']],
      ['frontend-audit', 'audit', ['node', '../scripts/npm-audit.mjs'], 'audit', [], [...policy, 'frontend-dependencies', 'frontend-environment']]
    ];
    for (const [id, target, command, kind, outputs, inputGroups] of stages) {
      appendTask(tasks, task({ id, cwd: 'frontend', command, project: 'frontend', target, dependsOn: id === 'frontend-build' ? ['frontend-install', 'frontend-typecheck'] : id === 'frontend-e2e' ? ['frontend-install', 'frontend-build'] : ['frontend-install'], live: id.endsWith('-e2e') || id.endsWith('-audit'), kind, outputs, environment: id.endsWith('-audit') ? ['npm', 'registry', 'root-dependencies', 'frontend-dependencies'] : ['node', 'npm', 'platform', 'root-dependencies', 'frontend-dependencies'], inputGroups }));
    }
  }

  if (tasks.some(task => task.id === 'backend-install')) {
    const stages = [
      ['backend-typecheck', 'typecheck', ['npm', 'run', 'typecheck'], 'typecheck', [], backendVerificationInputs],
      ['backend-test', 'test', ['npm', 'run', 'test'], 'test', [], backendTestInputs],
      ['backend-build', 'build', ['npm', 'run', 'build'], 'build', ['backend/dist'], [...policy, 'backend-production', 'backend-app', 'backend-auth', 'backend-middleware', 'backend-repository-projections', 'backend-build-config', 'backend-dependencies', 'backend-environment']],
      ['backend-lint', 'lint', ['npm', 'run', 'lint'], 'lint', [], backendVerificationInputs],
      ['backend-audit', 'audit', ['node', '../scripts/npm-audit.mjs'], 'audit', [], [...policy, 'backend-dependencies', 'backend-environment']]
    ];
    for (const [id, target, command, kind, outputs, inputGroups] of stages) {
      appendTask(tasks, task({ id, cwd: 'backend', command, project: 'backend', target, dependsOn: id === 'backend-build' ? ['backend-install', 'backend-typecheck'] : ['backend-install'], live: id.endsWith('-audit'), kind, outputs, environment: id.endsWith('-audit') ? ['npm', 'registry', 'root-dependencies', 'backend-dependencies'] : ['node', 'npm', 'platform', 'root-dependencies', 'backend-dependencies', ...(id === 'backend-test' ? ['postgres'] : [])], inputGroups }));
    }
  }

  if (tasks.some(task => task.id === 'root-install')) {
    appendTask(tasks, task({
      id: 'root-audit', cwd: '.', command: ['node', 'scripts/npm-audit.mjs'], project: 'verification', target: 'root-audit', dependsOn: ['root-install'], live: true,
      kind: 'audit', outputs: [], environment: ['npm', 'registry', 'root-dependencies'], inputGroups: [...policy, 'root-dependencies', 'root-environment']
    }));
  }
  // Start audits immediately and the longest suite early. Frontend feedback
  // must not queue behind every operational-script regression. This ordering
  // is only a scheduling preference; all registered checks remain mandatory.
  const priority = task => task.kind === 'audit' ? 0
    : task.id === 'backend-test' ? 1
      : task.kind === 'typecheck' ? 2
        : task.project === 'frontend' ? 3 : 4;
  return tasks.sort((a, b) => priority(a) - priority(b));
}
