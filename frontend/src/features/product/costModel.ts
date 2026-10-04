export const costSheetCellKeys = [
  'innerMaterialCost',
  'processingCost',
  'innerPackagingCost',
  'otherCost',
  'minimumUnitCost',
  'quantitySpec',
  'innerBoxCost',
  'shippingBoxCost',
  'otherPackagingCost',
  'packagingCost',
  'expressCost',
  'factoryCost',
  'onlineCost'
] as const;

export type CostSheetCellKey = (typeof costSheetCellKeys)[number];
export type CostSheetCellInputs = Record<CostSheetCellKey, string>;
export type CostSheetCellValues = Record<CostSheetCellKey, number | null>;
export type CostSheetFormulaKey = 'minimumUnitCost' | 'packagingCost' | 'factoryCost' | 'onlineCost';

export type FormulaBareInputMode = 'arithmetic' | 'literal';

export type FormulaEvaluationOptions = {
  bareInput?: FormulaBareInputMode;
};

export const costSheetColumnByCell: Record<CostSheetCellKey, string> = {
  innerMaterialCost: 'E',
  processingCost: 'F',
  innerPackagingCost: 'G',
  otherCost: 'H',
  minimumUnitCost: 'I',
  quantitySpec: 'J',
  innerBoxCost: 'K',
  shippingBoxCost: 'L',
  otherPackagingCost: 'M',
  packagingCost: 'N',
  expressCost: 'O',
  factoryCost: 'P',
  onlineCost: 'Q'
};

export const defaultCostSheetFormulas: Record<CostSheetFormulaKey, string> = {
  minimumUnitCost: '=E+F+G+H',
  packagingCost: '=K+L+M',
  factoryCost: '=I*J+N',
  onlineCost: '=P+O'
};

export type CostSheetCalculation = {
  values: CostSheetCellValues;
  status: '待维护' | '已维护' | '金额异常';
};

export function roundFinalCost(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const zeroDefaultCellKeys = new Set<CostSheetCellKey>([
  'innerMaterialCost',
  'processingCost',
  'innerPackagingCost',
  'otherCost',
  'innerBoxCost',
  'shippingBoxCost',
  'otherPackagingCost',
  'expressCost'
]);

function parseFormulaLiteral(value: string) {
  const normalized = value.trim().replace(/[¥,]/g, '');
  if (!normalized) {
    return null;
  }
  const isPercent = normalized.endsWith('%');
  const parsed = Number(normalized.replace(/%$/, ''));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return isPercent ? parsed / 100 : parsed;
}

function splitFormulaArgs(input: string) {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if ((char === '"' || char === "'") && input[index - 1] !== '\\') {
      quote = quote === char ? null : quote ?? char;
      continue;
    }
    if (quote) {
      continue;
    }
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      args.push(input.slice(start, index).trim());
      start = index + 1;
    }
  }
  args.push(input.slice(start).trim());
  return args;
}

function evaluateArithmeticExpression(expression: string, cells: Record<string, number | null>) {
  type Token = { type: 'number'; value: number } | { type: 'operator' | 'paren'; value: string };
  const tokens: Token[] = [];
  const source = expression.replace(/\$/g, '');
  let cursor = 0;

  while (cursor < source.length) {
    const char = source[cursor];
    if (/\s/.test(char)) {
      cursor += 1;
      continue;
    }
    if ('+-*/()'.includes(char)) {
      tokens.push({ type: char === '(' || char === ')' ? 'paren' : 'operator', value: char });
      cursor += 1;
      continue;
    }
    const numberMatch = source.slice(cursor).match(/^\d+(?:\.\d+)?%?/);
    if (numberMatch) {
      const raw = numberMatch[0];
      const isPercent = raw.endsWith('%');
      const parsed = Number(raw.replace(/%$/, ''));
      if (!Number.isFinite(parsed)) {
        return null;
      }
      tokens.push({ type: 'number', value: isPercent ? parsed / 100 : parsed });
      cursor += raw.length;
      continue;
    }
    const cellMatch = source.slice(cursor).match(/^([A-Z]+)(\d+)?\b/);
    if (cellMatch) {
      const column = cellMatch[1] ?? '';
      const value = cells[column];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }
      tokens.push({ type: 'number', value });
      cursor += cellMatch[0].length;
      continue;
    }
    return null;
  }

  let index = 0;
  const peek = () => tokens[index];
  const consume = () => tokens[index++];

  const parseFactor = (): number | null => {
    const token = peek();
    if (!token) {
      return null;
    }
    if (token.type === 'operator' && (token.value === '+' || token.value === '-')) {
      consume();
      const value = parseFactor();
      return value === null ? null : token.value === '-' ? -value : value;
    }
    if (token.type === 'number') {
      consume();
      return token.value;
    }
    if (token.type === 'paren' && token.value === '(') {
      consume();
      const value = parseExpression();
      const close = consume();
      return close?.type === 'paren' && close.value === ')' ? value : null;
    }
    return null;
  };

  const parseTerm = (): number | null => {
    let value = parseFactor();
    while (value !== null && peek()?.type === 'operator' && (peek()?.value === '*' || peek()?.value === '/')) {
      const operator = consume().value;
      const right = parseFactor();
      if (right === null) {
        return null;
      }
      value = operator === '*' ? value * right : value / right;
      if (!Number.isFinite(value)) {
        return null;
      }
    }
    return value;
  };

  function parseExpression(): number | null {
    let value = parseTerm();
    while (value !== null && peek()?.type === 'operator' && (peek()?.value === '+' || peek()?.value === '-')) {
      const operator = consume().value;
      const right = parseTerm();
      if (right === null) {
        return null;
      }
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = parseExpression();
  if (result === null || index !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

export function evaluateCostFormula(
  input: string,
  cells: Record<string, number | null>,
  { bareInput = 'arithmetic' }: FormulaEvaluationOptions = {}
): number | null {
  const normalized = input.trim();
  if (!normalized) {
    return null;
  }
  if (!normalized.startsWith('=')) {
    const literal = parseFormulaLiteral(normalized);
    return literal ?? (bareInput === 'arithmetic' ? evaluateArithmeticExpression(normalized, cells) : null);
  }

  const expression = normalized.slice(1).trim();
  const roundMatch = expression.match(/^ROUND\((.*)\)$/i);
  if (roundMatch) {
    const [valueExpression, precisionExpression = '0'] = splitFormulaArgs(roundMatch[1] ?? '');
    const value = evaluateCostFormula(`=${valueExpression}`, cells, { bareInput });
    const precision = evaluateCostFormula(`=${precisionExpression}`, cells, { bareInput });
    if (typeof value !== 'number' || typeof precision !== 'number') {
      return null;
    }
    const factor = 10 ** Math.trunc(precision);
    return Math.round(value * factor) / factor;
  }

  return evaluateArithmeticExpression(expression, cells);
}

export function calculateCostSheetRow(
  inputs: Partial<CostSheetCellInputs>,
  formulas: Record<CostSheetFormulaKey, string> = defaultCostSheetFormulas
): CostSheetCalculation {
  const cells: Record<string, number | null> = {};
  const values = costSheetCellKeys.reduce<CostSheetCellValues>((record, key) => {
    const input = inputs[key]?.trim() ?? '';
    const fallbackFormula = key in formulas ? formulas[key as CostSheetFormulaKey] : '';
    const value = evaluateCostFormula(input || fallbackFormula, cells) ?? (!input && zeroDefaultCellKeys.has(key) ? 0 : null);
    record[key] = value;
    cells[costSheetColumnByCell[key]] = value;
    return record;
  }, {} as CostSheetCellValues);

  for (const key of ['factoryCost', 'onlineCost'] as const) {
    const value = values[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      values[key] = roundFinalCost(value);
    }
  }

  const hasAnyInput = costSheetCellKeys.some((key) => Boolean(inputs[key]?.trim()));
  const hasFactoryCost = typeof values.factoryCost === 'number' && Number.isFinite(values.factoryCost);
  const hasOnlineCost = typeof values.onlineCost === 'number' && Number.isFinite(values.onlineCost);
  const status = !hasAnyInput ? '待维护' : hasFactoryCost || hasOnlineCost ? '已维护' : '金额异常';

  return { values, status };
}
