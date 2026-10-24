#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromFrontend = createRequire(new URL('../frontend/package.json', import.meta.url));
const postcss = requireFromFrontend('postcss');
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const tokenCss = 'frontend/src/design-system/tokens/tokens.css';
const stylesCss = 'frontend/src/design-system/styles.css';
const runtimeJson = 'frontend/src/design-system/tokens/tokens.json';
const docsJson = 'docs/design/tokens.json';
const mapJson = 'frontend/src/design-system/tokens/token-map.json';
const minimumVisibleFontSizePx = 12;

function verifyFontSizeMinimum(value, identity, errors) {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(String(value).trim());
  if (!match) {
    errors.push(`${identity}: font size must resolve to a px value so the ${minimumVisibleFontSizePx}px minimum can be verified (${value})`);
  } else if (Number(match[1]) < minimumVisibleFontSizePx) {
    errors.push(`${identity}: font size ${value} is below the ${minimumVisibleFontSizePx}px minimum`);
  }
}

function isFontSizeToken(token) {
  return /^typography\.fontSize\.[^.]+$/.test(token)
    || /^typography\.role\.[^.]+\.fontSize$/.test(token)
    || /^tableDensity\.[^.]+\.fontSize$/.test(token);
}

function isFontSizeCustomProperty(property) {
  return /^--(?:font-size(?:-|$)|.*-font-size(?:-|$))/.test(property);
}

function leaves(value, prefix = '', result = new Map()) {
  if (Array.isArray(value)) {
    if (value.length === 0) result.set(prefix, value);
    value.forEach((child, index) => leaves(child, `${prefix}.${index}`, result));
    return result;
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (Object.keys(value).length === 0) result.set(prefix, value);
    for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, result);
  } else {
    result.set(prefix, value);
  }
  return result;
}

function declarationKey(file, selector, property) {
  return JSON.stringify([file, selector, property]);
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPageHeaderSelector(selector) {
  return /\.ds-page-header(?=$|[^A-Za-z0-9_-]|__|--)/.test(selector);
}

function selectorAncestry(rule) {
  const selectors = [];
  for (let current = rule; current; current = current.parent) {
    if (current.type === 'rule') selectors.push(current.selector);
  }
  return selectors.reverse().join(' ');
}

function isPageHeaderRoleProperty(property) {
  return ['font', 'font-size', 'font-weight', 'line-height', 'all'].includes(property);
}

function isTableCellSelector(selector) {
  return /\.ds-table(?=$|[^A-Za-z0-9_-]|[-_])/.test(selector)
    && /(?:^|[\s>+~,(])(?:th|td)(?=$|[\s>+~.:[#,)]|::)/.test(selector);
}

function cssDeclarations(file, source, { scope = 'tokens' } = {}) {
  const ast = postcss.parse(source, { from: file });
  const declarations = new Map();
  ast.walkDecls(decl => {
    const rule = decl.parent;
    const selector = rule.type === 'rule' ? selectorAncestry(rule) : '';
    const property = decl.prop.toLowerCase();
    if (scope === 'page-header' && !(rule.type === 'rule' && isPageHeaderSelector(selector) && isPageHeaderRoleProperty(property))) return;
    if (scope === 'table-consumers' && !(rule.type === 'rule' && (decl.prop === '--table-cell-padding-x' || (/^padding(?:-|$)/.test(property) && isTableCellSelector(selector))))) return;
    if (rule.type !== 'rule') throw new Error(`${file}:${decl.source.start.line}: declaration outside a CSS rule`);
    if (rule.parent.type !== 'root') throw new Error(`${file}:${decl.source.start.line}: at-rule scoped ${scope} declaration is not mapped`);
    if (decl.important) throw new Error(`${file}:${decl.source.start.line}: !important token declaration is not mapped`);
    const key = declarationKey(file, rule.selector, decl.prop);
    if (declarations.has(key)) throw new Error(`${file}:${decl.source.start.line}: duplicate declaration ${rule.selector} ${decl.prop}`);
    declarations.set(key, { file, selector: rule.selector, property: decl.prop, value: decl.value, line: decl.source.start.line });
  });
  return declarations;
}

function themeOf(selector) {
  return selector.includes("data-theme='dark'") ? 'dark' : 'light';
}

function resolveVars(value, selector, declarations, stack = []) {
  // var() references in token CSS are simple custom-property references.
  // Reject unsupported or missing references rather than treating them as equal text.
  const resolved = value.replace(/var\(([^()]*)\)/g, (original, inside) => {
    const match = /^\s*(--[a-zA-Z0-9_-]+)\s*$/.exec(inside);
    if (!match) throw new Error(`unsupported CSS variable expression ${original}`);
    const name = match[1];
    if (stack.includes(name)) throw new Error(`CSS variable cycle: ${[...stack, name].join(' -> ')}`);
    const file = tokenCss;
    const exact = declarations.get(declarationKey(file, selector, name));
    const themed = themeOf(selector) === 'dark' ? declarations.get(declarationKey(file, ":root[data-theme='dark']", name)) : undefined;
    const declaration = exact ?? themed ?? declarations.get(declarationKey(file, ':root', name));
    if (!declaration) throw new Error(`unknown CSS variable ${name} in ${selector}`);
    return resolveVars(declaration.value, selector, declarations, [...stack, name]);
  });
  if (resolved.includes('var(')) throw new Error(`unsupported nested CSS variable expression ${resolved}`);
  return resolved;
}

export async function verifyDesignTokens({ root = path.resolve(fileURLToPath(new URL('..', import.meta.url))) } = {}) {
  const errors = [];
  const read = async file => readFile(path.join(root, file), 'utf8');
  let map, runtime, docs, css, styles;
  try {
    [map, runtime, docs, css, styles] = await Promise.all([
      read(mapJson).then(JSON.parse), read(runtimeJson).then(JSON.parse), read(docsJson).then(JSON.parse),
      read(tokenCss), read(stylesCss)
    ]);
  } catch (error) {
    return { errors: [`Cannot read or parse design token inputs: ${error.message}`] };
  }
  if (JSON.stringify(runtime) !== JSON.stringify(docs)) errors.push(`${runtimeJson} and ${docsJson} differ`);
  if (map?.version !== 1 || !Array.isArray(map.cssFiles) || !Array.isArray(map.entries) || !Array.isArray(map.jsonOnly) || !Array.isArray(map.consumerRules)) {
    return { errors: [...errors, `${mapJson}: invalid version 1 schema`] };
  }
  if (new Set(map.cssFiles).size !== map.cssFiles.length || map.cssFiles.length !== 1 || map.cssFiles[0] !== tokenCss) {
    errors.push(`${mapJson}: cssFiles must register ${tokenCss} exactly once`);
  }
  let declarations, consumerDeclarations;
  try {
    declarations = new Map([...cssDeclarations(tokenCss, css), ...cssDeclarations(stylesCss, styles, { scope: 'page-header' })]);
    consumerDeclarations = cssDeclarations(stylesCss, styles, { scope: 'table-consumers' });
  } catch (error) {
    return { errors: [...errors, error.message] };
  }
  const jsonLeaves = leaves(runtime);
  for (const [token, value] of jsonLeaves) {
    if (!['string', 'number'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) {
      errors.push(`Unsupported JSON token value type ${token}`);
    }
    if (isFontSizeToken(token)) verifyFontSizeMinimum(value, `${runtimeJson} ${token}`, errors);
  }
  for (const declaration of declarations.values()) {
    if (!isFontSizeCustomProperty(declaration.property)) continue;
    try {
      const value = resolveVars(declaration.value, declaration.selector, declarations);
      verifyFontSizeMinimum(value, `${declaration.file}:${declaration.line} ${declaration.property}`, errors);
    } catch (error) {
      errors.push(`${declaration.file}:${declaration.line} ${declaration.property}: ${error.message}`);
    }
  }
  const listed = new Set();
  const coveredTokens = new Set();
  const entries = new Map();
  for (const entry of map.entries) {
    if (!entry || ![tokenCss, stylesCss].includes(entry.file) || !nonempty(entry.selector) || !nonempty(entry.property)) {
      errors.push('Invalid CSS mapping identity');
      continue;
    }
    const key = declarationKey(entry.file, entry.selector, entry.property);
    if (listed.has(key)) errors.push(`Duplicate CSS mapping ${key}`);
    listed.add(key);
    entries.set(key, entry);
    if (!['mapped', 'derived', 'css-only', 'legacy-alias'].includes(entry.kind)) errors.push(`Unknown mapping kind ${key}`);
    if (!nonempty(entry.owner) || !nonempty(entry.exitCondition)) errors.push(`Missing owner or exit condition ${key}`);
    if (entry.reason !== undefined && !nonempty(entry.reason)) errors.push(`Empty reason ${key}`);
    if ((entry.kind === 'css-only' || entry.kind === 'legacy-alias') && !nonempty(entry.reason)) errors.push(`Missing reason ${key}`);
    if (!declarations.has(key)) errors.push(`Missing CSS declaration ${key}`);
    if (entry.kind === 'css-only') {
      if (typeof entry.expected !== 'string' || !nonempty(entry.expected) || entry.token !== undefined) errors.push(`Invalid CSS-only mapping ${key}`);
    } else {
      if (entry.kind === 'mapped' && !nonempty(entry.token)) errors.push(`Missing mapped JSON token ${key}`);
      if (entry.token !== undefined) {
        if (!nonempty(entry.token) || !jsonLeaves.has(entry.token)) errors.push(`Unknown JSON token ${entry.token} for ${key}`);
        else coveredTokens.add(entry.token);
      } else if (['derived', 'legacy-alias'].includes(entry.kind) && !nonempty(entry.reason)) {
        errors.push(`Unbound derived or alias mapping needs a reason ${key}`);
      }
      if (entry.kind === 'mapped' && entry.expected !== undefined) errors.push(`Mapped value cannot have expected override ${key}`);
      if (['derived', 'legacy-alias'].includes(entry.kind) && !nonempty(entry.expected)) errors.push(`Missing frozen expected value ${key}`);
    }
  }
  for (const [key, declaration] of declarations) if (!listed.has(key)) errors.push(`Unregistered CSS declaration ${declaration.file}:${declaration.line} ${declaration.selector} ${declaration.property}`);
  const listedConsumers = new Set();
  for (const rule of map.consumerRules) {
    if (!rule || rule.file !== stylesCss || !nonempty(rule.selector) || !nonempty(rule.property)) {
      errors.push('Invalid DataTable consumer identity');
      continue;
    }
    const key = declarationKey(rule.file, rule.selector, rule.property);
    if (listedConsumers.has(key) || listed.has(key)) errors.push(`Duplicate DataTable consumer mapping ${key}`);
    listedConsumers.add(key);
    if (rule.kind !== 'derived') errors.push(`Unknown DataTable consumer kind ${key}`);
    if (!nonempty(rule.expected) || !nonempty(rule.reason) || !nonempty(rule.owner) || !nonempty(rule.exitCondition)) errors.push(`Incomplete DataTable consumer mapping ${key}`);
    if (rule.token !== undefined && (!nonempty(rule.token) || !jsonLeaves.has(rule.token))) errors.push(`Unknown DataTable consumer JSON token ${rule.token} for ${key}`);
    if (!consumerDeclarations.has(key)) errors.push(`Missing DataTable consumer declaration ${key}`);
    const declaration = consumerDeclarations.get(key);
    if (!declaration) continue;
    if (declaration.value !== rule.expected) errors.push(`DataTable consumer expression drift ${key}: ${declaration.value} != ${rule.expected}`);
    if (rule.token !== undefined && jsonLeaves.has(rule.token)) {
      try {
        const resolved = resolveVars(declaration.value, rule.selector, declarations);
        const jsonValue = resolveVars(String(jsonLeaves.get(rule.token)), rule.selector, declarations);
        if (resolved !== jsonValue) errors.push(`DataTable consumer value drift ${key}: ${resolved} != ${jsonValue}`);
      } catch (error) { errors.push(`${key}: ${error.message}`); }
    }
  }
  for (const [key, declaration] of consumerDeclarations) {
    if (!listedConsumers.has(key)) errors.push(`Unregistered DataTable consumer declaration ${declaration.file}:${declaration.line} ${declaration.selector} ${declaration.property}`);
  }
  for (const item of map.jsonOnly) {
    if (!item || !nonempty(item.token)) { errors.push('Invalid JSON-only identity'); continue; }
    if (coveredTokens.has(item.token)) errors.push(`JSON token both CSS-mapped and JSON-only: ${item.token}`);
    if (!['metadata', 'legacy-json', 'derived-role'].includes(item.kind)) errors.push(`Unknown JSON-only kind ${item.token}`);
    if (!nonempty(item.reason) || !nonempty(item.owner) || !nonempty(item.exitCondition)) errors.push(`Missing JSON-only reason, owner or exit condition ${item.token}`);
    if (!jsonLeaves.has(item.token)) errors.push(`Unknown JSON-only token ${item.token}`);
    if (!own(item, 'expected') || !Object.is(item.expected, jsonLeaves.get(item.token))) errors.push(`JSON-only drift ${item.token}`);
    if (coveredTokens.has(`json-only:${item.token}`)) errors.push(`Duplicate JSON-only mapping ${item.token}`);
    coveredTokens.add(`json-only:${item.token}`);
    coveredTokens.add(item.token);
  }
  for (const token of jsonLeaves.keys()) if (!coveredTokens.has(token)) errors.push(`Unregistered JSON token ${token}`);
  for (const [key, entry] of entries) {
    const decl = declarations.get(key);
    if (!decl || !['mapped', 'derived', 'css-only', 'legacy-alias'].includes(entry.kind)) continue;
    if (entry.kind === 'css-only') {
      if (decl.value !== entry.expected) errors.push(`CSS-only drift ${key}: ${decl.value} != ${entry.expected}`);
      continue;
    }
    if (entry.kind === 'mapped') {
      const jsonValue = jsonLeaves.get(entry.token);
      if (jsonValue === undefined) continue;
      if (decl.value !== String(jsonValue)) errors.push(`CSS/JSON drift ${key}: ${decl.value} != ${jsonValue}`);
      continue;
    }
    if (decl.value !== entry.expected) errors.push(`Derived or alias expression drift ${key}: ${decl.value} != ${entry.expected}`);
    if (entry.token === undefined || !jsonLeaves.has(entry.token)) continue;
    try {
      const jsonValue = jsonLeaves.get(entry.token);
      const resolvedCss = resolveVars(decl.value, entry.selector, declarations);
      const resolvedJson = resolveVars(String(jsonValue), entry.selector, declarations);
      if (resolvedCss !== resolvedJson) errors.push(`Derived or alias value drift ${key}: ${resolvedCss} != ${resolvedJson}`);
    } catch (error) { errors.push(`${key}: ${error.message}`); }
  }
  // Check every declaration, including CSS-only values, for var cycles and unknowns.
  for (const [key, declaration] of declarations) {
    if (!declaration.value.includes('var(')) continue;
    for (const selector of declaration.selector === ':root' ? [':root', ":root[data-theme='dark']"] : [declaration.selector]) {
      try { resolveVars(declaration.value, selector, declarations, [declaration.property]); }
      catch (error) { errors.push(`${key} in ${selector}: ${error.message}`); }
    }
  }
  return { errors, declarations: declarations.size, consumerDeclarations: consumerDeclarations.size, jsonLeaves: jsonLeaves.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyDesignTokens();
  if (result.errors.length) {
    for (const error of result.errors) console.error(error);
    process.exitCode = 1;
  } else console.log(`Design tokens verified: ${result.declarations} CSS declarations, ${result.consumerDeclarations} DataTable consumer declarations, ${result.jsonLeaves} JSON leaves.`);
}
