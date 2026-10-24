#!/usr/bin/env node

import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDesignTokens } from './verify-design-tokens.mjs';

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
const requireFromFrontend = createRequire(new URL('../frontend/package.json', import.meta.url));
const ts = requireFromFrontend('typescript');
const fieldControls = new Set(['Select', 'MultiSelect', 'Input', 'Textarea', 'DatePicker', 'Combobox', 'FilePicker']);

export function fieldWrapperInventory(relativePath, source) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const controls = new Set(fieldControls);
  for (const statement of ast.statements) {
    if (ts.isImportDeclaration(statement) && statement.moduleSpecifier.text === '@ds') {
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        for (const control of fieldControls) controls.add(`${bindings.name.text}.${control}`);
      }
      for (const binding of statement.importClause?.namedBindings?.elements ?? []) {
        if (fieldControls.has((binding.propertyName ?? binding.name).text)) controls.add(binding.name.text);
      }
    }
  }
  const entries = [];
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'label') {
      let ownsControl = false;
      function findControl(child) {
        if ((ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) && controls.has(child.tagName.getText(ast))) ownsControl = true;
        ts.forEachChild(child, findControl);
      }
      findControl(node);
      if (ownsControl) {
        entries.push({ line: lineNumber(source, node.getStart(ast)) });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return entries;
}

function scanFieldWrappers({ relativePath, source, violations }) {
  for (const entry of fieldWrapperInventory(relativePath, source)) {
    violations.push({ file: relativePath, line: entry.line, rule: 'feature-owned-field-wrapper', message: 'Use FormField around shared controls. Native field wrappers have no legacy exemptions.' });
  }
}

function scanNumericVisualFontSizes({ relativePath, source, violations }) {
  if (!['.ts', '.tsx'].includes(path.extname(relativePath))) return;
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const usesEChart = ast.statements.some((statement) =>
    ts.isImportDeclaration(statement) && statement.moduleSpecifier.text === '@ds'
    && statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)
    && statement.importClause.namedBindings.elements.some((binding) => (binding.propertyName ?? binding.name).text === 'EChart')
  );
  const chartTextObjects = new Set(['label', 'axisLabel', 'textStyle', 'nameTextStyle']);
  const propertyName = (name) => ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
  const unwrappedParent = (node) => {
    let current = node;
    while (ts.isParenthesizedExpression(current.parent) || ts.isAsExpression(current.parent) || ts.isTypeAssertionExpression(current.parent)) current = current.parent;
    return current.parent;
  };
  function visit(node) {
    if (ts.isPropertyAssignment(node) && propertyName(node.name) === 'fontSize') {
      const value = ts.isNumericLiteral(node.initializer) ? Number(node.initializer.text)
        : ts.isPrefixUnaryExpression(node.initializer) && node.initializer.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.initializer.operand)
          ? -Number(node.initializer.operand.text) : undefined;
      if (value !== undefined && value < 12) {
        const object = node.parent;
        const parent = unwrappedParent(object);
        const chartText = usesEChart && ts.isPropertyAssignment(parent)
          && chartTextObjects.has(propertyName(parent.name));
        const inlineStyle = ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)
          && parent.parent.name.getText(ast) === 'style';
        if (chartText || inlineStyle) violations.push({
          file: relativePath,
          line: lineNumber(source, node.getStart(ast)),
          rule: 'visual-font-size-minimum',
          message: 'Chart text and inline styles must use a fontSize of at least 12px.'
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

// Read JSX syntax, not text up to the next `>`: event callbacks, multiple classes
// and conditional class names must not bypass the shared-control boundary.
function scanSharedControls({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(ast);
      if (tag === 'details' || tag === 'summary') {
        violations.push({ file: relativePath, line: lineNumber(source, node.getStart(ast)), rule: 'native-disclosure', message: 'Use the public Disclosure component for expandable secondary content and filters.' });
      }
      if (['button', 'input', 'select', 'textarea'].includes(tag)) {
        const attribute = node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(ast) === 'className');
        if (attribute?.initializer && /\bds-(?:button|input|select|chip)(?:\b|--)/.test(attribute.initializer.getText(ast))) {
          violations.push({ file: relativePath, line: lineNumber(source, node.getStart(ast)), rule: 'native-design-system-class', message: 'Do not imitate a Design System control with ds-* classes; use the public Button, Input, Select, Textarea or Chip component.' });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function jsxAttribute(element, name) {
  return element.attributes.properties.find((property) =>
    ts.isJsxAttribute(property) && property.name.getText() === name
  );
}

function staticJsxText(initializer) {
  if (!initializer) return undefined;
  if (ts.isStringLiteralLike(initializer) || ts.isNoSubstitutionTemplateLiteral(initializer)) return initializer.text;
  if (ts.isJsxExpression(initializer) && initializer.expression) return staticExpressionText(initializer.expression);
  return undefined;
}

function staticExpressionText(expression) {
  if (ts.isStringLiteralLike(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text;
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression)) {
    return staticExpressionText(expression.expression);
  }
  return undefined;
}

function expressionStringValues(expression) {
  const value = staticExpressionText(expression);
  if (value !== undefined) return [value];
  if (ts.isConditionalExpression(expression)) {
    return [...expressionStringValues(expression.whenTrue), ...expressionStringValues(expression.whenFalse)];
  }
  if (ts.isBinaryExpression(expression) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(expression.operatorToken.kind)) {
    return [...expressionStringValues(expression.left), ...expressionStringValues(expression.right)];
  }
  return [];
}

function scanNativeFieldControls({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const aliases = new Map();
  function collectAliases(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && node.parent.flags & ts.NodeFlags.Const) {
      const tag = staticExpressionText(node.initializer)?.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') aliases.set(node.name.text, tag);
    }
    ts.forEachChild(node, collectAliases);
  }
  collectAliases(ast);
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = aliases.get(node.tagName.getText(ast)) ?? node.tagName.getText(ast);
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        const typeIndex = node.attributes.properties.findIndex((property) =>
          ts.isJsxAttribute(property) && property.name.getText() === 'type'
        );
        const type = typeIndex >= 0 ? staticJsxText(node.attributes.properties[typeIndex].initializer)?.toLowerCase() : undefined;
        const canOverrideType = typeIndex >= 0 && node.attributes.properties.slice(typeIndex + 1).some(ts.isJsxSpreadAttribute);
        if (!(tag === 'input' && type === 'hidden' && !canOverrideType)) {
          violations.push({
            file: relativePath,
            line: lineNumber(source, node.getStart(ast)),
            rule: 'native-form-control',
            message: 'Business surfaces must use the public Input, Select, Textarea, Checkbox or FilePicker component. Only a semantic input type="hidden" may remain as native markup.'
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function designSystemInputBindings(ast) {
  const direct = new Set();
  const namespaces = new Set();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== '@ds') continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    for (const binding of bindings?.elements ?? []) {
      if ((binding.propertyName ?? binding.name).text === 'Input') direct.add(binding.name.text);
    }
  }
  return { direct, namespaces };
}

function isDesignSystemInput(element, bindings) {
  if (ts.isIdentifier(element.tagName)) return bindings.direct.has(element.tagName.text);
  return ts.isPropertyAccessExpression(element.tagName) && ts.isIdentifier(element.tagName.expression)
    && bindings.namespaces.has(element.tagName.expression.text) && element.tagName.name.text === 'Input';
}

function scanDesignSystemInputTypes({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bindings = designSystemInputBindings(ast);
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && isDesignSystemInput(node, bindings)) {
      const type = staticJsxText(jsxAttribute(node, 'type')?.initializer)?.toLowerCase();
      if (type === 'file' || type === 'checkbox') {
        violations.push({
          file: relativePath,
          line: lineNumber(source, node.getStart(ast)),
          rule: 'design-system-input-native-type',
          message: `Use ${type === 'file' ? 'FilePicker' : 'Checkbox'} instead of Input type="${type}"; these browser-native control shapes require their dedicated public Design System component.`
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function feedbackNoticeBindings(ast) {
  const direct = new Set(['FeedbackNotice']);
  const namespaces = new Set();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== '@ds') continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    for (const binding of bindings?.elements ?? []) {
      if ((binding.propertyName ?? binding.name).text === 'FeedbackNotice') direct.add(binding.name.text);
    }
  }
  return { direct, namespaces };
}

function isFeedbackNotice(element, bindings, ast) {
  const tag = element.tagName;
  if (ts.isIdentifier(tag)) return bindings.direct.has(tag.text);
  return ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression)
    && bindings.namespaces.has(tag.expression.text) && tag.name.text === 'FeedbackNotice';
}

function feedbackVisibleText(element) {
  const result = [];
  function visit(node) {
    if (ts.isJsxText(node)) result.push(node.text);
    if (ts.isJsxExpression(node) && node.expression) result.push(...expressionStringValues(node.expression));
    ts.forEachChild(node, visit);
  }
  for (const child of element.children) visit(child);
  return result;
}

function scanFeedbackNotice({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bindings = feedbackNoticeBindings(ast);
  const operationSuccess = /(?:\b(?:saved|success|completed|done)(?=$|[.!;\s])|(?:^|[\s，。；：])(?:[\u4e00-\u9fa5]{0,12})?(?:已保存|已提交|已完成|保存成功|提交成功|操作成功|导入成功|同步成功)(?=$|[。；！\s]))/i;
  const operationLoading = /(?:\b(?:saving|loading|submitting|syncing)\b|正在(?:保存|加载|提交|导入|同步)|(?:保存|加载|提交|导入|同步)中)/i;
  const lifecycleState = /\b(?:saved|saving|success|completed|done|loading)\b/i;
  function report(node, rule, message) {
    violations.push({ file: relativePath, line: lineNumber(source, node.getStart(ast)), rule, message });
  }
  function visit(node) {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && isFeedbackNotice(ts.isJsxElement(node) ? node.openingElement : node, bindings, ast)) {
      const openingElement = ts.isJsxElement(node) ? node.openingElement : node;
      const tone = jsxAttribute(openingElement, 'tone');
      if (jsxAttribute(openingElement, 'progress')) {
        report(node, 'feedback-notice-progress', 'FeedbackNotice does not represent operation progress. Use LoadingState, Button loading state or floating notification progress instead.');
      }
      const tones = tone?.initializer && ts.isJsxExpression(tone.initializer) && tone.initializer.expression
        ? expressionStringValues(tone.initializer.expression)
        : [staticJsxText(tone?.initializer)].filter((value) => value !== undefined);
      const children = ts.isJsxElement(node) ? feedbackVisibleText(node) : [];
      const title = staticJsxText(jsxAttribute(openingElement, 'title')?.initializer);
      const visibleCopy = title === undefined ? children : [title, ...children];
      const expressionBodies = ts.isJsxElement(node)
        ? node.children.filter((child) => ts.isJsxExpression(child) && child.expression).map((child) => child.expression)
        : [];
      const hasLifecycleExpression = expressionBodies.some((expression) => lifecycleState.test(expression.getText(ast)));
      if (hasLifecycleExpression) {
        report(node, 'mixed-operation-feedback-state', 'Do not switch a page-local FeedbackNotice between saving/saved/completed states. Drive one floating notification through its loading and terminal states, and keep only persistent recovery conditions inline.');
      } else {
        if (tones.includes('success') || visibleCopy.some((text) => operationSuccess.test(text))) {
          report(node, 'inline-success-feedback', 'A successful operation belongs in the floating notification layer. If this is a lasting current state, use StatusBadge with ordinary content instead of a success FeedbackNotice.');
        }
        if (tones.includes('loading') || visibleCopy.some((text) => operationLoading.test(text))) {
          report(node, 'inline-loading-feedback', 'Use LoadingState for in-place loading. FeedbackNotice is reserved for persistent business conditions, recovery guidance and permission limits.');
        }
      }
      const hasGenericOperationMessage = expressionBodies.some((expression) => {
        if (!ts.isIdentifier(expression)) return false;
        const stateName = expression.text;
        const genericName = stateName === 'message' || /(?:Message|Error|Notice|Feedback|Alert|Banner|Status|Result)$/.test(stateName);
        const persistentName = /(?:persistent|condition|validation|readOnly|blocker|issue|reason)/i.test(stateName);
        return genericName && !persistentName;
      });
      const hasRecoveryAction = jsxAttribute(openingElement, 'action') !== undefined;
      if (hasGenericOperationMessage && !hasRecoveryAction) {
        report(node, 'page-local-operation-feedback', 'Do not render generic operation message state through FeedbackNotice. Use notification for brief results, acknowledgement for must-read outcomes, or a specifically named persistent condition for inline recovery.');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function scanVisibleCopy({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const internalImplementationCopy = /敏感(?:字段|信息).{0,40}(?:还需|仍需|需要).{0,24}页面.{0,16}接口.{0,16}(?:校验|验证)/;
  const normalize = (text) => text.replace(/[\s，。；、：“”"'()（）]/g, '');
  function report(node, rule, message) {
    violations.push({ file: relativePath, line: lineNumber(source, node.getStart(ast)), rule, message });
  }
  function inspectCopy(node, text) {
    if (internalImplementationCopy.test(text.replace(/\s+/g, ''))) {
      report(node, 'internal-implementation-copy', 'Describe the user-visible access state and next action. Do not permanently explain that a field also depends on page and interface checks.');
    }
  }
  function visit(node) {
    if (ts.isJsxText(node)) inspectCopy(node, node.text);
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const text = staticExpressionText(node.expression);
      if (text !== undefined) inspectCopy(node, text);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      for (const name of ['title', 'description', 'label']) {
        const text = staticJsxText(jsxAttribute(node, name)?.initializer);
        if (text !== undefined) inspectCopy(node, text);
      }
      const tag = node.tagName.getText(ast);
      if (tag === 'LoadingState' || tag === 'EmptyState') {
        const title = staticJsxText(jsxAttribute(node, tag === 'LoadingState' ? 'label' : 'title')?.initializer);
        const description = staticJsxText(jsxAttribute(node, 'description')?.initializer);
        if (title && description && normalize(title) === normalize(description)) {
          report(node, 'redundant-state-description', 'LoadingState and EmptyState descriptions must add a recovery step, scope or missing-data meaning instead of repeating the title.');
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function scanIconImports({ relativePath, source, violations }) {
  const ast = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node) {
    let module;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) module = node.moduleSpecifier;
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(ast) === 'require')) module = node.arguments[0];
    if (module && ts.isStringLiteralLike(module)) {
      const name = module.text;
      const legacy = name === 'lucide-react' || name.startsWith('lucide-react/');
      const phosphor = name === '@phosphor-icons/react' || name.startsWith('@phosphor-icons/react/');
      if (legacy || (phosphor && !relativePath.startsWith('frontend/src/design-system/icons/'))) {
        violations.push({ file: relativePath, line: lineNumber(source, module.getStart(ast)), rule: 'private-icon-catalog', message: 'Use the shared Icons catalog; third-party SVG imports belong only in design-system/icons.' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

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

function scanStylesheet({ relativePath, source, customProperties, designSystemRootClasses, violations }) {
  const css = stripCssComments(source);
  if (relativePath.startsWith('frontend/src/design-system/')) {
    for (const match of matches(css, /(?:^|[;{])\s*(?:font-size|--(?:font-size(?:-[\w-]+)?|[\w-]+-font-size(?:-[\w-]+)?))\s*:\s*([^;{}]+)/gm)) {
      if ([...match[1].matchAll(/(\d+(?:\.\d+)?)px\b/g)].some((size) => Number(size[1]) < 12)) {
        violations.push({
          file: relativePath,
          line: lineNumber(css, match.index ?? 0),
          rule: 'design-system-font-size-minimum',
          message: 'Design System font-size declarations, custom properties and fallbacks must not render below 12px.'
        });
      }
    }
  }
  if (relativePath.startsWith('frontend/src/features/') || relativePath.startsWith('frontend/src/business-components/')) {
    for (const match of matches(css, /([^{}]+)\{([^{}]*)\}/g)) {
      const [, selectors, declarations] = match;
      if (/\.ds-field(?:--[\w-]+)?\s*>?\s*label\b/.test(selectors)
        && /(?:^|;)\s*(?:font(?:-[\w-]+)?|line-height|display|position|order|align-[\w-]+|margin(?:-[\w-]+)?|padding(?:-[\w-]+)?)\s*:/.test(declarations)) {
        violations.push({ file: relativePath, line: lineNumber(css, match.index ?? 0), rule: 'feature-field-label-override', message: 'FormField owns label typography, order and spacing. Use its shared layout API instead of feature-owned label styles.' });
      }
    }
  }
  const sharedScrollbarStyles = relativePath === 'frontend/src/design-system/styles.css';
  for (const match of matches(css, /::-(?:webkit|ms)-scrollbar[\w-]*|\bscrollbar-(?:width|color|gutter)\s*:\s*[^;{}]+/g)) {
    const allowed = sharedScrollbarStyles
      ? /^(?:::-(?:webkit|ms)-scrollbar|scrollbar-width\s*:\s*none|scrollbar-gutter\s*:\s*auto)\s*$/.test(match[0])
      : relativePath.startsWith('frontend/src/design-system/') && /^scrollbar-gutter\s*:\s*auto\s*$/.test(match[0]);
    if (!allowed) violations.push({
      file: relativePath,
      line: lineNumber(css, match.index ?? 0),
      rule: 'native-scrollbar-ui',
      message: 'Use ds-scrollarea and the shared custom scrollbar controller; native scrollbar UI and feature-owned scrollbar styling are forbidden.'
    });
  }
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

  if (relativePath.startsWith('frontend/src/features/')) {    for (const match of matches(css, /([^{}]+)\{([^{}]*)\}/g)) {
      const [, selectorList, declarations] = match;
      if (!/(?:^|;)\s*(?:color|fill|stroke)\s*:/m.test(declarations)) {
        continue;
      }
      for (const selector of selectorList.split(',')) {
        const normalized = selector.replace(/\s+/g, ' ').trim();
        let designSystemRootLeak = false;
        for (const className of designSystemRootClasses) {
          const escapedClassName = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const classPattern = new RegExp(`\\.${escapedClassName}(?=[.:\\[\\s>+~),]|$)`);
          if (!classPattern.test(normalized)) {
            continue;
          }
          const nativeLabelPattern = new RegExp(`(?:^|[\\s>+~,(])label\\.${escapedClassName}(?=[.:\\[\\s>+~),]|$)`);
          if (nativeLabelPattern.test(normalized)) {
            continue;
          }
          violations.push({
            file: relativePath,
            line: lineNumber(css, (match.index ?? 0) + selectorList.indexOf(selector)),
            message: `The .${className} class is attached to a Design System FormField root; feature CSS must not recolor its label, hint or error descendants.`,
            rule: 'feature-design-system-root-color-override'
          });
          designSystemRootLeak = true;
          break;
        }
        if (designSystemRootLeak) {
          continue;
        }
        if (/(?:^|[^A-Za-z0-9_-])\.ds-[A-Za-z0-9_-]+/.test(normalized)) {
          violations.push({
            file: relativePath,
            line: lineNumber(css, (match.index ?? 0) + selectorList.indexOf(selector)),
            message: 'Feature CSS must not change color, fill or stroke through a Design System class; the component owns its foreground/background pairing.',
            rule: 'feature-design-system-color-override'
          });
          continue;
        }
        if (!/(?:^|\s)(?:span|svg|path)(?=[.:\[]|\s|$)/.test(normalized)) {
          continue;
        }
        const target = normalized.match(/(?:^|\s)((?:span|svg|path)(?:[.:\[][\w\W]*)?)$/)?.[1];
        if (!target) {
          continue;
        }
        const targetClasses = [...target.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)].map((classMatch) => classMatch[1]);
        if (targetClasses.some((className) => !className.startsWith('ds-'))) {
          continue;
        }
        const targetIndex = normalized.lastIndexOf(target);
        if (normalized.slice(0, targetIndex).trimEnd().endsWith('>')) {
          continue;
        }
        violations.push({
          file: relativePath,
          line: lineNumber(css, (match.index ?? 0) + selectorList.indexOf(selector)),
          message: 'Feature CSS must target a direct child or a feature-owned class before changing text or icon color; broad descendant selectors can recolor Design System internals.',
          rule: 'feature-descendant-color-leak'
        });
      }
    }
  }
}

const colorValueProperties = /^(?:color|background|background-color|fill|stroke|border-color|border-(?:top|right|bottom|left)-color|outline-color)$/;
const hardcodedColorValue = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;
const motionProperties = /^(?:transition|transition-duration|transition-timing-function|animation|animation-duration|animation-timing-function)$/;
const motionLiteralValue = /\d+(?:\.\d+)?m?s\b|\bease(?:-in-out|-in|-out)?\b|\blinear\b|cubic-bezier\(/;
const shellLayoutClasses = /\.(?:ds-app-shell|ds-sidebar|ds-app-content)\b/;

function stripReducedMotionBlocks(css) {
  return css.replace(/@media\s*\(prefers-reduced-motion[^)]*\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
}

function stripVarReferences(value) {
  let result = value;
  let previous;
  do {
    previous = result;
    result = result.replace(/var\([^()]*\)/g, '');
  } while (result !== previous);
  return result;
}

function splitSelectorList(selectorList) {
  const placeholder = '\u0001';
  const protectedList = selectorList.replace(/\(([^()]*)\)/g, (group) => group.replace(/,/g, placeholder));
  return protectedList.split(',').map((selector) => selector.replaceAll(placeholder, ','));
}

function scanFeatureSurfaceStylesheet({ relativePath, source, violations }) {
  const css = stripReducedMotionBlocks(stripCssComments(source));
  for (const match of matches(css, /([^{}]+)\{([^{}]*)\}/g)) {
    const [, selectorList, declarations] = match;
    const ruleOffset = match.index ?? 0;

    for (const selector of splitSelectorList(selectorList)) {
      const normalized = selector.replace(/\s+/g, ' ').trim();
      if (!normalized || normalized.startsWith('@')) {
        continue;
      }
      if (shellLayoutClasses.test(normalized)) {
        violations.push({
          file: relativePath,
          line: lineNumber(css, ruleOffset + selectorList.indexOf(selector)),
          message: 'App Shell layout (sidebar, content frame, shell grid) is owned by Design System; feature CSS must not restyle .ds-app-shell, .ds-sidebar or .ds-app-content.',
          rule: 'feature-shell-layout-override'
        });
        continue;
      }
      if (
        /(?:^|[^A-Za-z0-9_-])\.ds-segmented-control(?:__item)?(?=[.:\[\s>+~),]|$)/.test(normalized) &&
        /(?:^|;)\s*(?:border-radius|border-(?:top|right|bottom|left)-(?:left|right)-radius|border-(?:start|end)-(?:start|end)-radius)\s*:/m.test(declarations)
      ) {
        violations.push({
          file: relativePath,
          line: lineNumber(css, ruleOffset + selectorList.indexOf(selector)),
          message: 'SegmentedControl rounded geometry is owned by Design System; feature CSS must not override its track or item radius.',
          rule: 'feature-design-system-radius-override'
        });
        continue;
      }
      const firstCompound = normalized.split(/[\s>+~]/)[0] ?? '';
      if (/^\.ds-[A-Za-z0-9_-]+/.test(firstCompound)) {
        violations.push({
          file: relativePath,
          line: lineNumber(css, ruleOffset + selectorList.indexOf(selector)),
          message: 'Scope overrides of Design System classes under a feature-owned class; a root-level .ds-* selector leaks to every instance app-wide.',
          rule: 'feature-unscoped-design-system-class'
        });
      }
    }

    for (const declaration of declarations.split(';')) {
      const colonIndex = declaration.indexOf(':');
      if (colonIndex < 0) {
        continue;
      }
      const property = declaration.slice(0, colonIndex).trim().toLowerCase();
      const value = declaration.slice(colonIndex + 1).trim();
      if (!property || !value) {
        continue;
      }
      const declarationLine = lineNumber(css, ruleOffset + selectorList.length + 1 + declarations.indexOf(declaration));

      if (colorValueProperties.test(property) && hardcodedColorValue.test(value)) {
        violations.push({
          file: relativePath,
          line: declarationLine,
          message: 'Use a color token (or a declared chart/status custom property) instead of a hard-coded color value so both themes stay in sync.',
          rule: 'feature-hardcoded-color'
        });
        continue;
      }
      if (property === 'font-size' && /\d+(?:\.\d+)?px\b/.test(stripVarReferences(value))) {
        violations.push({
          file: relativePath,
          line: declarationLine,
          message: 'Use a --font-size-* token instead of a hard-coded px font size.',
          rule: 'feature-raw-font-size'
        });
        continue;
      }
      if (motionProperties.test(property) && motionLiteralValue.test(stripVarReferences(value))) {
        violations.push({
          file: relativePath,
          line: declarationLine,
          message: 'Use --motion-duration-*/--motion-easing-* tokens instead of hard-coded timing values; reduced-motion is handled globally.',
          rule: 'feature-motion-literal'
        });
        continue;
      }
      if (property === 'z-index') {
        const withoutVariables = stripVarReferences(value).replace(/!important/g, '').trim();
        const varFallbackLiteral = /\bvar\(\s*--[A-Za-z0-9_-]+\s*,[^)]*\d/.test(value);
        const literalMatch = withoutVariables.match(/-?\d+/);
        if (varFallbackLiteral || (literalMatch && Math.abs(Number(literalMatch[0])) >= 10)) {
          violations.push({
            file: relativePath,
            line: declarationLine,
            message: 'Use the --z-* layering scale for z-index; single-digit literals are reserved for local stacking inside one component.',
            rule: 'feature-z-index-scale'
          });
        }
      }
    }
  }
}

export async function scanUiContract({ root }) {  const files = (await listFiles(root, 'frontend/src')).sort();
  const violations = [];
  const trackedDebt = [];
  const sources = new Map(
    await Promise.all(
      files.map(async (relativePath) => [relativePath, await readFile(path.join(root, relativePath), 'utf8')])
    )
  );
  const designSystemRootClasses = new Set();
  for (const [relativePath, source] of sources) {
    if (stylesheet(relativePath)) {
      continue;
    }
    for (const match of matches(source, /<FormField\b[^>]*\bclassName\s*=\s*["']([^"']+)["'][^>]*>/g)) {
      for (const className of match[1].split(/\s+/).filter(Boolean)) {
        designSystemRootClasses.add(className);
      }
    }
  }
  const customProperties = new Set();
  for (const relativePath of files.filter(stylesheet)) {
    for (const property of declaredCustomProperties(stripCssComments(sources.get(relativePath)))) {
      customProperties.add(property);
    }
  }

  for (const relativePath of files) {
    const source = sources.get(relativePath);
    if (stylesheet(relativePath)) {
      scanStylesheet({ relativePath, source, customProperties, designSystemRootClasses, violations });
      if (relativePath.startsWith('frontend/src/features/') || relativePath.startsWith('frontend/src/business-components/')) {
        scanFeatureSurfaceStylesheet({ relativePath, source, violations });
      }
      continue;
    }
    scanIconImports({ relativePath, source, violations });
    scanNumericVisualFontSizes({ relativePath, source, violations });
    const outsideDesignSystem = !relativePath.startsWith('frontend/src/design-system/');
    if (!outsideDesignSystem) {
      continue;
    }
    scanSharedControls({ relativePath, source, violations });
    scanNativeFieldControls({ relativePath, source, violations });
    scanDesignSystemInputTypes({ relativePath, source, violations });
    scanFeedbackNotice({ relativePath, source, violations });
    scanVisibleCopy({ relativePath, source, violations });
    scanFieldWrappers({ relativePath, source, violations });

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
      },
      {
        id: 'feature-owned-navigation-item',
        pattern: /<button\b[^>]*\bclassName\s*=\s*["'][^"']*__[A-Za-z0-9_-]*nav-item(?:\s|["'])[^>]*>/g,
        message: 'Use SectionNav through the public Design System interface so navigation alignment, selection and focus behavior stay centralized.'
      },
      {
        id: 'feature-owned-section-header',
        pattern: /<(?:div|header)\b[^>]*\bclassName\s*=\s*["'][^"']*__(?:section|panel)-header(?:\s|["'])[^>]*>|\bclassName\s*=\s*["'][^"']*\bds-heading-with-help\b[^"']*["']/g,
        message: 'Use the public SectionHeader so title help, metadata and hug-content actions keep one layout contract.'
      },
      {
        id: 'feature-button-mode-switch',
        pattern: /<Button\b(?=[^>]*\bvariant\s*=\s*\{[^}]*\?\s*["'](?:primary|secondary)["']\s*:\s*["'](?:primary|secondary)["'][^}]*\})[^>]*>[\s\S]{0,240}?<\/Button>\s*<Button\b(?=[^>]*\bvariant\s*=\s*\{[^}]*\?\s*["'](?:primary|secondary)["']\s*:\s*["'](?:primary|secondary)["'][^}]*\})[^>]*>/g,
        message: 'Use SegmentedControl for adjacent mutually exclusive modes instead of changing paired Button primary/secondary variants from selection state.'
      },
      {
        id: 'redundant-update-summary-copy',
        pattern: /<(?:span|small)\b[^>]*>\s*更新状态\s*<\/(?:span|small)>\s*<(?:strong|span)\b[^>]*>[^<]{0,160}已更新至/g,
        message: 'State the update context once: pair a concise label with the date, then group timestamp and actor values without repeating update field prefixes.'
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
    `UI contract verification passed: ${result.filesScanned} production frontend files, ${result.trackedDebt.length} bounded debt allowance(s).`
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const result = await scanUiContract({ root });
  print(result);
  const tokens = await verifyDesignTokens({ root });
  for (const error of tokens.errors) console.error(`[design-tokens] ${error}`);
  if (tokens.errors.length === 0) console.log(`Design tokens verified: ${tokens.declarations} CSS declarations, ${tokens.consumerDeclarations} DataTable consumer declarations, ${tokens.jsonLeaves} JSON leaves.`);
  if (result.violations.length > 0 || tokens.errors.length > 0) {
    process.exitCode = 1;
  }
}
