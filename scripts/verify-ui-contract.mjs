#!/usr/bin/env node

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceExtensions = new Set(['.js', '.jsx', '.mjs', '.ts', '.tsx']);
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
    sourceExtensions.has(path.extname(relativePath)) &&
    !relativePath.includes('/__tests__/') &&
    !/\.test\.[^.]+$/.test(relativePath) &&
    !/\.spec\.[^.]+$/.test(relativePath)
  );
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

export async function scanUiContract({ root }) {
  const files = (await listFiles(root, 'frontend/src')).sort();
  const violations = [];
  const trackedDebt = [];

  for (const relativePath of files) {
    const source = await readFile(path.join(root, relativePath), 'utf8');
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
