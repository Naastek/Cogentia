/** Audit fallback policy. Explicit endpoint field contracts may be more specific. */
export type SensitiveFieldClass = 'credential' | 'productCost' | 'productPrice' | 'quoteAmount' | 'profit' | 'financialIdentity' | 'permissions';

// These are identifiers/configuration, never credential material. Keep exact names:
// a suffix-wide `*key` exemption would accidentally expose future signing keys.
export const publicSensitiveFieldExceptions: Readonly<Record<string, string>> = {
  id: 'Opaque business identifier',
  key: 'Generic object/configuration lookup key',
  entitykey: 'Entity lookup identity',
  logicalfactkey: 'Business fact deduplication identity',
  objectkey: 'Object lookup identity',
  orderkey: 'Order grouping identity',
  relationkey: 'Relation lookup identity',
  sourcekey: 'Source system lookup identity',
  sourcelinekey: 'Source row lookup identity',
  tablekey: 'Table lookup identity',
  templatekey: 'Template lookup identity',
  apikeyid: 'API credential record ID, not credential material',
  keyname: 'Human-readable credential label',
  keyversion: 'Encryption format version, not key material',
  keyword: 'Search text'
};

export function normalizeSensitiveFieldKey(key: string) {
  return key.replace(/[^a-z0-9]/gi, '').toLowerCase();
}

export function classifySensitiveField(key: string): SensitiveFieldClass | undefined {
  const normalized = normalizeSensitiveFieldKey(key);
  if (Object.hasOwn(publicSensitiveFieldExceptions, normalized)) return undefined;
  if (/password|passwd|secret|token|hash|credential|privatekey|publickey|apikey|accesskey|signingkey|encryptionkey|aeskey/.test(normalized)
      || normalized.startsWith('key') || normalized.endsWith('key')) return 'credential';
  if (/bank|tax/.test(normalized)) return 'financialIdentity';
  if (/profit|commission|salary|wage|expense|fee|royalty|margin/.test(normalized)) return 'profit';
  if (/amount|quote|reconcil/.test(normalized)) return 'quoteAmount';
  if (/cost/.test(normalized)) return 'productCost';
  if (/price|msrp/.test(normalized)) return 'productPrice';
  if (normalized === 'permissions' || normalized === 'permissionsjson') return 'permissions';
  return undefined;
}

const requiredPermission = {
  productCost: 'product.field.view',
  productPrice: 'product.field.view',
  quoteAmount: 'quote.field.view',
  profit: 'profit.field.view',
  financialIdentity: 'profit.field.view',
  permissions: 'role.manage'
} as const;

export function canViewSensitiveField(key: string, hasPermission: (permission: string) => boolean): boolean {
  const category = classifySensitiveField(key);
  if (!category) return true;
  if (category === 'credential') return false; // Even administrators must never receive secrets in audit payloads.
  return hasPermission(requiredPermission[category]);
}
