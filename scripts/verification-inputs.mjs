import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, matchesGlob, relative, resolve } from 'node:path';
import { digest, sourceManifest } from './verification-cache.mjs';
import { classifyInputPath, IMPLICIT_CONTRACTS, INPUT_GROUPS, TASK_DEFINITION_VERSION, taskDefinitions } from './verification-tasks.mjs';

function within(root, path) {
  const name = relative(root, path);
  return name !== '..' && !name.startsWith('../') && !isAbsolute(name);
}
function fileIdentity(root, path) {
  if (!within(root, path)) throw new Error('Compiler inputs outside the checkout require an explicit verification policy.');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Compiler inputs must be regular files.');
  return { executable: Boolean(stat.mode & 0o111), hash: digest(readFileSync(path)) };
}

// A production compiler can include an excluded test through an import. Resolve
// actual imports with that side's installed TypeScript and compiler options;
// unknown module loading widens the build to all files on that side.
export function productionClosure(root, side, roots, manifest) {
  const files = new Set(roots);
  const captured = {};
  const reasons = new Set();
  const sideRoot = join(root, side);
  let ts;
  try { ts = createRequire(join(sideRoot, 'package.json'))('typescript'); }
  catch { return { files: Object.keys(manifest).filter(name => name.startsWith(`${side}/`)), captured, reasons: ['typescript-unavailable: conservative whole-side inputs'] }; }
  const dependencyRoots = ['', 'frontend', 'backend'].map(folder => join(root, folder, 'node_modules'));
  const dependencyFile = path => dependencyRoots.some(directory => within(directory, path));
  const read = path => {
    if (!existsSync(path)) return undefined;
    const absolute = resolve(path);
    if (!dependencyFile(absolute)) captured[relative(root, absolute)] = fileIdentity(root, absolute);
    return readFileSync(absolute, 'utf8');
  };
  const host = { ...ts.sys, readFile: read };
  let options = { moduleResolution: ts.ModuleResolutionKind.NodeNext, module: ts.ModuleKind.NodeNext };
  const configName = side === 'frontend' ? 'tsconfig.app.json' : 'tsconfig.build.json';
  const configs = new Set([join(sideRoot, configName), ...roots.filter(name => /(?:^|\/)tsconfig[^/]*\.json$/.test(name)).map(name => join(root, name))]);
  const parsedConfigs = new Set();
  function parseConfig(path) {
    if (!existsSync(path) || parsedConfigs.has(path)) return;
    parsedConfigs.add(path);
    const config = ts.readConfigFile(path, read);
    const parsed = ts.parseJsonConfigFileContent(config.config ?? {}, host, dirname(path), undefined, path);
    if (path === join(sideRoot, configName)) options = parsed.options;
    // An empty solution config is valid; syntax or option errors are not.
    if (config.error || parsed.errors.some(error => error.code !== 18003)) reasons.add('compiler-config-unresolved: conservative whole-side inputs');
    for (const reference of parsed.projectReferences ?? []) {
      const target = reference.path.endsWith('.json') ? reference.path : join(reference.path, 'tsconfig.json');
      parseConfig(target);
    }
  }
  for (const path of configs) parseConfig(path);
  const compilerFiles = Object.keys(captured);
  const pending = [...files];
  const visited = new Set();
  while (pending.length) {
    const name = pending.pop();
    if (visited.has(name)) continue;
    visited.add(name);
    const path = join(root, name);
    if (!/\.[cm]?[jt]sx?$/.test(name) || !existsSync(path)) continue;
    const text = read(path);
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    function include(specifier) {
      if (specifier.startsWith('node:')) return;
      const module = ts.resolveModuleName(specifier, path, options, host).resolvedModule;
      let target = module?.resolvedFileName;
      if (!target && (specifier.startsWith('.') || isAbsolute(specifier))) {
        const candidate = resolve(dirname(path), specifier.split('?')[0]);
        if (existsSync(candidate) && lstatSync(candidate).isFile()) target = candidate;
        else reasons.add(`unresolved-local-import: ${name}`);
      }
      if (!target) {
        const aliases = Object.keys(options.paths ?? {});
        if (aliases.some(alias => matchesGlob(specifier, alias))) reasons.add(`unresolved-alias: ${name}`);
        return; // External package bytes are covered by dependency receipts.
      }
      target = resolve(target);
      if (dependencyFile(target)) return;
      const key = relative(root, target);
      captured[key] = fileIdentity(root, target);
      files.add(key); pending.push(key);
    }
    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) include(node.moduleSpecifier.text);
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) include(node.argument.literal.text);
      if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && node.moduleReference.expression && ts.isStringLiteralLike(node.moduleReference.expression)) include(node.moduleReference.expression.text);
      if (ts.isCallExpression(node)) {
        const dynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const requireCall = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        const glob = ts.isPropertyAccessExpression(node.expression) && ['glob', 'globEager'].includes(node.expression.name.text);
        if (dynamicImport || requireCall) {
          if (node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) include(node.arguments[0].text);
          else reasons.add(`dynamic-module-loading: ${name}`);
        }
        if (glob) reasons.add(`module-glob: ${name}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  if (reasons.size) for (const name of Object.keys(manifest)) if (name.startsWith(`${side}/`)) files.add(name);
  for (const name of Object.keys(captured)) files.add(name);
  return { files: [...files].sort(), captured, compilerFiles, reasons: [...reasons].sort() };
}

export function createInputSnapshot(root, { manifest = sourceManifest(root), runtime = null, dependencies = {}, docker = null } = {}) {
  root = realpathSync(root);
  const files = { ...manifest };
  const classifications = new Map(Object.keys(files).map(name => [name, classifyInputPath(name)]));
  const groupsFor = name => {
    if (!classifications.has(name)) classifications.set(name, classifyInputPath(name));
    return classifications.get(name);
  };
  const definitions = taskDefinitions(root);
  const taskFiles = new Map();
  const conservative = new Map();
  const compilerFiles = new Map();
  for (const task of definitions) {
    const groups = new Set(task.inputGroups);
    for (const contract of IMPLICIT_CONTRACTS) if (contract.consumers.includes(task.id)) for (const group of contract.groups) groups.add(group);
    let names = Object.keys(files).filter(name => {
      const matches = groupsFor(name);
      return matches.length === 0 || matches.some(group => groups.has(group));
    });
    if (task.id === 'frontend-build' || task.id === 'backend-build') {
      const closure = productionClosure(root, task.cwd, names.filter(name => name.startsWith(`${task.cwd}/`)), files);
      Object.assign(files, closure.captured);
      compilerFiles.set(task.cwd, closure.compilerFiles ?? []);
      names = [...new Set([...names, ...closure.files])];
      conservative.set(task.id, closure.reasons);
    }
    taskFiles.set(task.id, names);
  }
  const unknown = Object.keys(files).filter(name => groupsFor(name).length === 0).sort();
  const tasks = Object.fromEntries(definitions.map(task => {
    const names = [...new Set([...taskFiles.get(task.id), ...(compilerFiles.get(task.cwd) ?? []), ...unknown])].sort();
    const domains = [...new Set(['root', ...(task.cwd === '.' ? [] : [task.cwd]),
      ...task.environment.filter(value => value.endsWith('-dependencies')).map(value => value.slice(0, -'-dependencies'.length))])].sort();
    const identity = Object.fromEntries(names.map(name => [name, files[name]]));
    const definition = digest(JSON.stringify([TASK_DEFINITION_VERSION, task, task.inputGroups.map(group => [group, INPUT_GROUPS[group]]), IMPLICIT_CONTRACTS.filter(contract => contract.consumers.includes(task.id))]));
    const key = digest(JSON.stringify({ definition, files: identity, runtime,
      dependencies: Object.fromEntries(domains.map(domain => [domain, dependencies[domain] ?? null])),
      ...(task.cwd === 'backend' && task.kind === 'test' ? { docker } : {}) }));
    return [task.id, { definition, key, files: names, unknownFiles: unknown, conservativeReasons: conservative.get(task.id) ?? [], dependencyDomains: domains }];
  }));
  return { version: 1, definitionVersion: TASK_DEFINITION_VERSION,
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))), tasks };
}

export function changedInputFiles(previous, current) {
  return [...new Set([...Object.keys(previous ?? {}), ...Object.keys(current ?? {})])].sort()
    .filter(name => JSON.stringify(previous?.[name]) !== JSON.stringify(current?.[name]));
}
