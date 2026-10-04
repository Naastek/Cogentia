// Match the NFKC/trim/case folding used by outboundPackageIdentity. Applying
// this to both sides also supports legacy rows with no normalized_order_no.
export function outboundPackageIdentitySql(alias: string) {
  const trimCharacters = '\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  const normalized = (field: string) => `lower(btrim(normalize(COALESCE(${alias}.${field}, ''), NFKC), '${trimCharacters}'))`;
  return [...['warehouse_id', 'shop_id', 'order_no', 'express_no'].map(normalized), `left(${alias}.outbound_date, 7)`];
}
