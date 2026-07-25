import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scanArchitecture } from './verify-architecture.mjs';

async function fixture(files) {
  const root = await mkdtemp(path.join(tmpdir(), 'cogentia-architecture-'));
  await Promise.all(
    ['frontend/src', 'backend/src'].map((directory) => mkdir(path.join(root, directory), { recursive: true }))
  );
  for (const [relativePath, source] of Object.entries(files)) {
    const absolutePath = path.join(root, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, source);
  }
  return root;
}

test('accepts imports through the intended module seams', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/Button.tsx': "import type { ReactNode } from 'react';\nexport type Props = { children: ReactNode };\n",
    'frontend/src/business-components/Summary.tsx':
      "// import { Forbidden } from '../features/product/Page';\nconst example = \"export { Forbidden } from '../features/product/Page'\";\nimport { Button } from '@ds/Button';\nexport { Button, example };\n",
    'frontend/src/features/product/Page.tsx': "import { Summary } from '@bc/Summary';\nexport { Summary };\n",
    'backend/src/workflows/product.ts': "import type { RepositoryBundle } from '../db/types.js';\nexport type Input = RepositoryBundle;\n",
    'backend/src/db/types.ts': 'export type RepositoryBundle = Record<string, unknown>;\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanArchitecture({ root });

  assert.equal(result.filesScanned, 5);
  assert.deepEqual(result.violations, []);
});

test('reports each protected architecture direction with file and line evidence', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/Widget.tsx': "import { Page } from '../features/product/Page';\nimport { routes } from '../app/routes';\n",
    'frontend/src/design-system/Table.tsx': "export const load = () => import('../api/tablePreferences');\n",
    'frontend/src/api/tablePreferences.ts': 'export const load = true;\n',
    'frontend/src/business-components/Summary.tsx': "export { Page } from '../features/sales/Page';\n",
    'frontend/src/features/core/Page.tsx': "import { ProductPage } from '../product/Page';\n",
    'frontend/src/features/product/Page.tsx': "import type { Secret } from '../../../../backend/src/types';\n",
    'backend/src/types.ts': 'export type Secret = string;\n',
    'backend/src/bridge.ts': "export const product = require('../../frontend/src/features/product/Page');\n",
    'backend/src/workflows/order.ts': "import type { Request } from 'express';\nexport type Input = Request;\n",
    'backend/src/db/repositories/orders.ts': "import { requestContext } from '../../middleware/requestContext.js';\nexport { requestContext };\n",
    'backend/src/middleware/requestContext.ts': 'export const requestContext = true;\n',
    'frontend/src/lib/cycleA.ts': "import { cycleB } from './cycleB.js';\nexport const cycleA = cycleB;\n",
    'frontend/src/lib/cycleB.ts': "import { cycleA } from './cycleA.js';\nexport const cycleB = cycleA;\n"
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanArchitecture({ root });
  const rules = result.violations.map((violation) => violation.rule).sort();

  assert.deepEqual(rules, [
    'backend-frontend-import',
    'backend-http-leak',
    'business-component-feature-import',
    'cross-feature-deep-import',
    'dependency-cycle',
    'design-system-application-import',
    'design-system-composition-import',
    'design-system-feature-import',
    'frontend-backend-import',
    'repository-application-import'
  ]);
  assert.ok(result.violations.every((violation) => violation.line >= 1));
});

test('rejects former Design System debt paths without exceptions', async (t) => {
  const root = await fixture({
    'frontend/src/design-system/layout/Sidebar/Component.tsx':
      "import { withAppBasePath } from '../../../app/basePath';\nimport { routes } from '../../../app/routes';\n",
    'frontend/src/design-system/components/DataTable/useTablePreferences.ts':
      "import { load } from '../../../api/services/tablePreferences';\nexport { load };\n",
    'frontend/src/api/services/tablePreferences.ts': 'export const load = true;\n',
    'frontend/src/app/basePath.ts': 'export const withAppBasePath = (value) => value;\n',
    'frontend/src/app/routes.ts': 'export const routes = [];\n'
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await scanArchitecture({ root });

  assert.deepEqual(
    result.violations.map((violation) => violation.rule).sort(),
    [
      'design-system-application-import',
      'design-system-composition-import',
      'design-system-composition-import'
    ]
  );
  assert.deepEqual(result.trackedExceptions, []);
});
