#!/usr/bin/env node

import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceExtensions = new Set(['.cjs', '.cts', '.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx']);
const runtimeToSourceExtensions = {
  '.cjs': ['.cts', '.cjs'],
  '.js': ['.ts', '.tsx', '.js', '.jsx'],
  '.jsx': ['.tsx', '.jsx'],
  '.mjs': ['.mts', '.mjs']
};
const requireFromFrontend = createRequire(new URL('../frontend/package.json', import.meta.url));
const ts = requireFromFrontend('typescript');

const trackedExceptions = [];

function slash(value) {
  return value.split(path.sep).join('/');
}

function isProductionSource(relativePath) {
  return (
    sourceExtensions.has(path.extname(relativePath)) &&
    !relativePath.includes('/__tests__/') &&
    !/\.test\.[^.]+$/.test(relativePath) &&
    !/\.spec\.[^.]+$/.test(relativePath)
  );
}

async function listSourceFiles(root, relativeDirectory) {
  const absoluteDirectory = path.join(root, relativeDirectory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relativePath = slash(path.join(relativeDirectory, entry.name));
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(root, relativePath)));
    } else if (entry.isFile() && isProductionSource(relativePath)) {
      files.push(relativePath);
    }
  }
  return files;
}

function resolveTarget(importer, specifier) {
  if (specifier.startsWith('.')) {
    return slash(path.normalize(path.join(path.dirname(importer), specifier)));
  }
  const aliases = {
    '@bc': 'frontend/src/business-components',
    '@ds': 'frontend/src/design-system',
    '@lib': 'frontend/src/lib',
    '@types': 'frontend/src/types'
  };
  const alias = Object.keys(aliases).find((candidate) => specifier === candidate || specifier.startsWith(`${candidate}/`));
  if (alias) {
    return `${aliases[alias]}${specifier.slice(alias.length)}`;
  }
  if (specifier.startsWith('frontend/') || specifier.startsWith('backend/')) {
    return slash(path.normalize(specifier));
  }
  return null;
}

function lineNumber(source, index) {
  return source.slice(0, index).split('\n').length;
}

function importedSpecifiers(source, fileName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const imports = [];
  const capture = (literal, node) => {
    if (literal && ts.isStringLiteralLike(literal)) {
      imports.push({
        index: node.getStart(sourceFile),
        specifier: literal.text
      });
    }
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      capture(node.moduleSpecifier, node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      capture(node.moduleReference.expression, node);
    } else if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const dynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const commonJsRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (dynamicImport || commonJsRequire) {
        capture(node.arguments[0], node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return imports;
}

function featureName(relativePath) {
  const match = /^frontend\/src\/features\/([^/]+)\//.exec(relativePath);
  return match?.[1] ?? null;
}

function exceptionFor(rule, importer, target) {
  return trackedExceptions.find(
    (exception) => exception.rule === rule && exception.importer === importer && exception.target === target
  );
}

function inspectImport(importer, specifier, target, line, usedExceptions) {
  const violations = [];
  const add = (rule, message) => {
    const exception = exceptionFor(rule, importer, target);
    if (exception) {
      usedExceptions.set(`${rule}:${importer}:${target}`, exception);
      return;
    }
    violations.push({ importer, line, message, rule, specifier, target });
  };

  if (importer.startsWith('frontend/src/') && target?.startsWith('backend/src/')) {
    add('frontend-backend-import', 'Frontend source must not import backend implementation.');
  }
  if (importer.startsWith('backend/src/') && target?.startsWith('frontend/src/')) {
    add('backend-frontend-import', 'Backend source must not import frontend implementation.');
  }

  const designSystemProduction =
    importer.startsWith('frontend/src/design-system/') &&
    !importer.startsWith('frontend/src/design-system/preview/');
  if (designSystemProduction && target?.startsWith('frontend/src/features/')) {
    add('design-system-feature-import', 'Design System must not depend on a business feature.');
  }
  if (designSystemProduction && target?.startsWith('frontend/src/app/')) {
    add('design-system-composition-import', 'Design System must not depend on application composition.');
  }
  if (designSystemProduction && target?.startsWith('frontend/src/api/')) {
    add('design-system-application-import', 'Design System must not call an application API directly.');
  }

  if (importer.startsWith('frontend/src/business-components/') && target?.startsWith('frontend/src/features/')) {
    add('business-component-feature-import', 'A shared business module must not depend on a feature implementation.');
  }

  const importerFeature = featureName(importer);
  const targetFeature = target ? featureName(target) : null;
  if (importerFeature && targetFeature && importerFeature !== targetFeature) {
    add('cross-feature-deep-import', `Feature "${importerFeature}" must not import feature "${targetFeature}" internals.`);
  }

  if (
    (importer.startsWith('backend/src/db/repositories/') || importer.startsWith('backend/src/workflows/')) &&
    (specifier === 'express' || specifier.startsWith('express/'))
  ) {
    add('backend-http-leak', 'Repository and workflow modules must not depend on Express.');
  }
  if (
    importer.startsWith('backend/src/db/repositories/') &&
    target &&
    (target.startsWith('backend/src/app') || target.startsWith('backend/src/middleware/'))
  ) {
    add('repository-application-import', 'Repository modules must not depend on app or middleware implementation.');
  }

  return violations;
}

function resolveSourceFile(target, sourceFiles) {
  if (!target) {
    return null;
  }
  if (sourceFiles.has(target)) {
    return target;
  }
  const targetExtension = path.extname(target);
  const sourceCandidates = runtimeToSourceExtensions[targetExtension];
  if (sourceCandidates) {
    const sourceBase = target.slice(0, -targetExtension.length);
    for (const extension of sourceCandidates) {
      if (sourceFiles.has(`${sourceBase}${extension}`)) {
        return `${sourceBase}${extension}`;
      }
      if (sourceFiles.has(`${sourceBase}/index${extension}`)) {
        return `${sourceBase}/index${extension}`;
      }
    }
  }
  for (const extension of sourceExtensions) {
    if (sourceFiles.has(`${target}${extension}`)) {
      return `${target}${extension}`;
    }
    if (sourceFiles.has(`${target}/index${extension}`)) {
      return `${target}/index${extension}`;
    }
  }
  return null;
}

function dependencyCycles(graph) {
  let nextIndex = 0;
  const indexes = new Map();
  const lowLinks = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];

  function connect(node) {
    indexes.set(node, nextIndex);
    lowLinks.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);

    for (const target of graph.get(node) ?? []) {
      if (!indexes.has(target)) {
        connect(target);
        lowLinks.set(node, Math.min(lowLinks.get(node), lowLinks.get(target)));
      } else if (onStack.has(target)) {
        lowLinks.set(node, Math.min(lowLinks.get(node), indexes.get(target)));
      }
    }

    if (lowLinks.get(node) !== indexes.get(node)) {
      return;
    }
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    const selfCycle = component.length === 1 && (graph.get(component[0]) ?? new Set()).has(component[0]);
    if (component.length > 1 || selfCycle) {
      cycles.push(component.sort());
    }
  }

  for (const node of graph.keys()) {
    if (!indexes.has(node)) {
      connect(node);
    }
  }
  return cycles;
}

export async function scanArchitecture({ root }) {
  const files = [
    ...(await listSourceFiles(root, 'frontend/src')),
    ...(await listSourceFiles(root, 'backend/src'))
  ].sort();
  const sourceFiles = new Set(files);
  const graph = new Map(files.map((file) => [file, new Set()]));
  const violations = [];
  const usedExceptions = new Map();
  for (const importer of files) {
    const source = await readFile(path.join(root, importer), 'utf8');
    for (const imported of importedSpecifiers(source, importer)) {
      const specifier = imported.specifier;
      const target = resolveTarget(importer, specifier);
      const resolvedSourceFile = resolveSourceFile(target, sourceFiles);
      if (resolvedSourceFile) {
        graph.get(importer).add(resolvedSourceFile);
      }
      violations.push(...inspectImport(importer, specifier, target, lineNumber(source, imported.index), usedExceptions));
    }
  }
  for (const cycle of dependencyCycles(graph)) {
    violations.push({
      importer: cycle[0],
      line: 1,
      message: `Production source dependency cycle: ${cycle.join(' -> ')}.`,
      rule: 'dependency-cycle',
      specifier: cycle.join(' -> '),
      target: cycle[0]
    });
  }
  return {
    filesScanned: files.length,
    trackedExceptions: [...usedExceptions.values()],
    violations
  };
}

async function main() {
  const scriptPath = fileURLToPath(import.meta.url);
  const root = path.resolve(path.dirname(scriptPath), '..');
  const result = await scanArchitecture({ root });
  if (result.violations.length > 0) {
    console.error(`Architecture verification failed with ${result.violations.length} violation(s):`);
    for (const violation of result.violations) {
      console.error(
        `- ${violation.importer}:${violation.line} [${violation.rule}] ${violation.message} Import: "${violation.specifier}".`
      );
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `Architecture verification passed: ${result.filesScanned} production source files, ${result.trackedExceptions.length} tracked exception(s).`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
