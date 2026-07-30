#!/usr/bin/env node

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceExtensions = new Set(['.js', '.jsx', '.mjs', '.ts', '.tsx']);
const stylesheetExtensions = new Set(['.css']);
const tableAllowances = new Map([
  [
    'frontend/src/features/product/ProductDetailPage.tsx',
    {
      maximum: 2,
      reason: 'The product cost and price sheets are editable matrix grids, not business list tables.'
    }
  ]
]);

function slash(value) {
  return value.split(path.sep).join('/');
}

function productionSource(relativePath) {
  return (
    (sourceExtensions.has(path.extname(relativePath)) || stylesheetExtensions.has(path.extname(relativePath))) &&
    !relativePath.includes('/__tests__/') &&
    !/\.test\.[^.]+$/.test(relativePath) &&
    !/\.spec\.[^.]+$/.test(relativePath)
  );
}

function stylesheet(relativePath) {
  return stylesheetExtensions.has(path.extname(relativePath));
}

async function listFiles(root, directory) {
  const absoluteDirectory = path.join(root, directory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relativePath = slash(path.join(directory, entry.name));
    if (entry.isDirectory()) {
      files.push(...(await listFiles(root, relativePath)));
    } else if (entry.isFile() && productionSource(relativePath)) {
      files.push(relativePath);
    }
  }
  return files;
}

function lineNumber(source, index) {
  return source.slice(0, index).split('\n').length;
}

function matches(source, pattern) {
  return [...source.matchAll(pattern)];
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

function declaredCustomProperties(source) {
  const declarations = new Set();
  for (const match of matches(source, /(^|[;{\s])(--[A-Za-z0-9_-]+)\s*:/gm)) {
    declarations.add(match[2]);
  }
  for (const match of matches(source, /@property\s+(--[A-Za-z0-9_-]+)\b/g)) {
    declarations.add(match[1]);
  }
  return declarations;
}

function isRadiusVariable(name) {
  return /(?:^|-)radius(?:-|$)/.test(name.slice(2));
}

function containsHardCodedRadius(value) {
  const normalized = value.trim().replace(/\s*!important\s*$/i, '');
  const radiusVariables = matches(normalized, /var\(\s*(--[A-Za-z0-9_-]+)/g);
  if (radiusVariables.some((match) => !isRadiusVariable(match[1]))) {
    return true;
  }
  if (
    /(?:^|[^A-Za-z0-9_.-])[+-]?(?!(?:0+\.?0*|\.0+)(?:[a-z%]+)?(?=$|[^A-Za-z0-9_-]))(?:(?:\d*\.\d+)|(?:\d+\.?\d*))(?:[a-z%]+)(?=$|[^A-Za-z0-9_-])/i.test(
      normalized
    )
  ) {
    return true;
  }

  let withoutVariables = normalized;
  let previousValue;
  do {
    previousValue = withoutVariables;
    withoutVariables = withoutVariables.replace(/var\([^()]*\)/g, '');
  } while (withoutVariables !== previousValue);
  withoutVariables = withoutVariables.trim();
  if (!withoutVariables) {
    return false;
  }

  if (/[A-Za-z-]+\(/.test(withoutVariables)) {
    if (radiusVariables.length === 0) {
      return true;
    }
    return /(?:^|[^A-Za-z0-9_.-])[+-]?(?:(?:\d*\.\d+)|(?:\d+\.?\d*))(?:[a-z%]+)(?=$|[^A-Za-z0-9_-])/i.test(
      withoutVariables
    );
  }

  const values = withoutVariables.split(/[\s/]+/).filter(Boolean);
  return values.some(
    (item) =>
      item !== 'inherit' &&
      !/^[+-]?(?:0+\.?0*|\.0+)(?:[a-z%]+)?$/i.test(item)
  );
}

function scanStylesheet({ relativePath, source, customProperties, violations }) {
  const css = stripCssComments(source);
  for (const match of matches(css, /var\(\s*(--[A-Za-z0-9_-]+)\s*(,)?/g)) {
    const [, name, fallback] = match;
    if (customProperties.has(name) || fallback === ',') {
      continue;
    }
    violations.push({
      file: relativePath,
      line: lineNumber(css, match.index ?? 0),
      message: `Declare ${name} in production CSS or provide an explicit fallback before using it.`,
      rule: 'undeclared-custom-property'
    });
  }

  for (const match of matches(
    css,
    /\b(border-radius|border-(?:top|right|bottom|left)-(?:left|right)-radius|border-(?:start|end)-(?:start|end)-radius)\s*:\s*([^;{}]+)(?:;|(?=\}))/g
  )) {
    if (!containsHardCodedRadius(match[2])) {
      continue;
    }
    violations.push({
      file: relativePath,
      line: lineNumber(css, match.index ?? 0),
      message: 'Use a radius custom property instead of a hard-coded border-radius value.',
      rule: 'raw-border-radius'
    });
  }
}

export async function scanUiContract({ root }) {
  const files = (await listFiles(root, 'frontend/src')).sort();
  const violations = [];
  const trackedDebt = [];
  const sources = new Map(
    await Promise.all(
      files.map(async (relativePath) => [relativePath, await readFile(path.join(root, relativePath), 'utf8')])
    )
  );
  const customProperties = new Set();
  for (const relativePath of files.filter(stylesheet)) {
    for (const property of declaredCustomProperties(stripCssComments(sources.get(relativePath)))) {
      customProperties.add(property);
    }
  }

  for (const relativePath of files) {
    const source = sources.get(relativePath);
    if (stylesheet(relativePath)) {
      scanStylesheet({ relativePath, source, customProperties, violations });
      continue;
    }
    const outsideDesignSystem = !relativePath.startsWith('frontend/src/design-system/');
    if (!outsideDesignSystem) {
      continue;
    }

    const rules = [
      {
        id: 'native-browser-dialog',
        pattern: /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/g,
        message: 'Use Feedback, ConfirmDialog or PromptDialog instead of a native browser dialog.'
      },
      {
        id: 'feature-owned-portal',
        pattern: /\bcreatePortal\s*\(|<Portal(?:\s|>)/g,
        message: 'Portal ownership belongs to Design System; consume a shared Modal, Drawer, Popover, DropdownMenu or Tooltip.'
      },
      {
        id: 'toast-store-deep-import',
        pattern: /(?:from|import\s*\()\s*['"][^'"]*ToastStore(?:\.[^'"]+)?['"]/g,
        message: 'Use the public feedback controller or hook instead of importing ToastStore.'
      },
      {
        id: 'unsafe-error-message',
        pattern: /(?:error|err)\s+instanceof\s+Error\s*\?\s*(?:error|err)\.message|description=\{(?:error|err)\.message\}/g,
        message: 'Normalize unknown failures through the application feedback adapter before rendering them.'
      },
      {
        id: 'native-date-picker',
        pattern: /<(?:input|Input)\b(?=[^>]*(?:\btype\s*=\s*(?:['"](?:date|datetime-local|month|time|week)['"]|\{[^}]+\})|\{\s*\.\.\.[^}]+\}))[^>]*>/g,
        message: 'Use DatePicker for temporal values; dynamic input types and spread input props are not allowed outside Design System because they can reintroduce a browser-native picker.'
      },
      {
        id: 'design-system-deep-import',
        pattern: /(?:from|import\s*\()\s*['"]@ds\/[^'"]+['"]/g,
        message: "Consume Design System through its public '@ds' interface instead of a deep import."
      }
    ];

    for (const rule of rules) {
      for (const match of matches(source, rule.pattern)) {
        violations.push({
          file: relativePath,
          line: lineNumber(source, match.index ?? 0),
          message: rule.message,
          rule: rule.id
        });
      }
    }

    const rawTables = matches(source, /<table(?:\s|>)/g);
    if (rawTables.length === 0) {
      continue;
    }
    const allowance = tableAllowances.get(relativePath);
    if (allowance && rawTables.length <= allowance.maximum) {
      trackedDebt.push({
        file: relativePath,
        count: rawTables.length,
        maximum: allowance.maximum,
        reason: allowance.reason,
        rule: 'specialized-editable-grid'
      });
      continue;
    }
    for (const match of rawTables.slice(allowance?.maximum ?? 0)) {
      violations.push({
        file: relativePath,
        line: lineNumber(source, match.index ?? 0),
        message: 'Business lists use DataTable; extract a specialized grid into a shared business component before adding raw table markup.',
        rule: 'page-local-table'
      });
    }
  }

  return { filesScanned: files.length, trackedDebt, violations };
}

function print(result) {
  if (result.violations.length > 0) {
    for (const violation of result.violations) {
      console.error(`${violation.file}:${violation.line} [${violation.rule}] ${violation.message}`);
    }
    console.error(`UI contract verification failed with ${result.violations.length} violation(s).`);
    return;
  }

  console.log(
    `UI contract verification passed: ${result.filesScanned} production frontend files, ${result.trackedDebt.length} bounded specialized-grid allowance(s).`
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const result = await scanUiContract({ root });
  print(result);
  if (result.violations.length > 0) {
    process.exitCode = 1;
  }
}
