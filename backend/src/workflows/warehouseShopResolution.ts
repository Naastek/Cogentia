import type { StagingDatabase } from '../db/connection.js';

function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
export function normalizeLookupValue(value: unknown) {
    return text(value).normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase();
}
function uniqueSorted(values: string[]) { return Array.from(new Set(values.filter(Boolean))).sort(); }
function placeholders(values: unknown[]) { return values.map(() => '?').join(', '); }

/** The effective shop identity shared by imports and mapping maintenance. */
export async function resolveWarehouseShopValues(db: StagingDatabase, warehouseId: string, sourceValues: string[]) {
    const rawShopNames = uniqueSorted(sourceValues.map((value) => text(value)));
    const normalizedShopNames = uniqueSorted(rawShopNames.map(normalizeLookupValue));
    const shopIdsByRawName = new Map<string, string>();
    if (rawShopNames.length > 0 && normalizedShopNames.length > 0) {
        const rows = await db.database
            .prepare(`SELECT 'warehouse' AS match_type,
              mapping.normalized_matching_code AS lookup_key,
              mapping.shop_id
       FROM warehouse_shop_mappings mapping
       JOIN platform_shops shop ON shop.id = mapping.shop_id
       WHERE mapping.warehouse_id = ?
         AND mapping.normalized_matching_code IN (${placeholders(normalizedShopNames)})
         AND mapping.status <> 'archived'
         AND mapping.status <> '已归档'
         AND shop.status <> 'archived'
         AND shop.status <> '已归档'
       UNION ALL
       SELECT 'alias' AS match_type,
              alias.normalized_raw_shop_name AS lookup_key,
              alias.shop_id
       FROM platform_shop_aliases alias
       JOIN platform_shops shop ON shop.id = alias.shop_id
       WHERE alias.normalized_raw_shop_name IN (${placeholders(normalizedShopNames)})
         AND alias.status <> 'archived'
         AND alias.status <> '已归档'
         AND shop.status <> 'archived'
         AND shop.status <> '已归档'
       UNION ALL
       SELECT 'code' AS match_type,
              lower(regexp_replace(COALESCE(shop.data_json ->> 'shopCode', shop.id), '[[:space:]]+', '', 'g')) AS lookup_key,
              shop.id AS shop_id
       FROM platform_shops shop
       WHERE lower(regexp_replace(COALESCE(shop.data_json ->> 'shopCode', shop.id), '[[:space:]]+', '', 'g')) IN (${placeholders(normalizedShopNames)})
         AND shop.status <> 'archived'
         AND shop.status <> '已归档'
       UNION ALL
       SELECT 'exact' AS match_type,
              shop.shop AS lookup_key,
              shop.id AS shop_id
       FROM platform_shops shop
       WHERE shop.shop IN (${placeholders(rawShopNames)})
         AND shop.status <> 'archived'
         AND shop.status <> '已归档'
       ORDER BY lookup_key, shop_id`)
            .all(warehouseId, ...normalizedShopNames, ...normalizedShopNames, ...normalizedShopNames, ...rawShopNames) as Array<{
            match_type: 'warehouse' | 'alias' | 'code' | 'exact';
            lookup_key: string;
            shop_id: string;
        }>;
        const warehouseCandidatesByNormalizedName = new Map<string, string[]>();
        const aliasCandidatesByNormalizedName = new Map<string, string[]>();
        const codeCandidatesByNormalizedValue = new Map<string, string[]>();
        const exactCandidatesByRawName = new Map<string, string[]>();
        for (const row of rows) {
            if (row.match_type === 'warehouse') {
                const matches = warehouseCandidatesByNormalizedName.get(row.lookup_key) ?? [];
                matches.push(row.shop_id);
                warehouseCandidatesByNormalizedName.set(row.lookup_key, matches);
                continue;
            }
            if (row.match_type === 'alias') {
                const matches = aliasCandidatesByNormalizedName.get(row.lookup_key) ?? [];
                matches.push(row.shop_id);
                aliasCandidatesByNormalizedName.set(row.lookup_key, matches);
                continue;
            }
            const target = row.match_type === 'code' ? codeCandidatesByNormalizedValue : exactCandidatesByRawName;
            const matches = target.get(row.lookup_key) ?? [];
            matches.push(row.shop_id);
            target.set(row.lookup_key, matches);
        }
        for (const rawShopName of rawShopNames) {
            const normalizedValue = normalizeLookupValue(rawShopName);
            const warehouseMatches = uniqueSorted(warehouseCandidatesByNormalizedName.get(normalizedValue) ?? []);
            if (warehouseMatches.length === 1) {
                shopIdsByRawName.set(rawShopName, warehouseMatches[0]);
                continue;
            }
            if (warehouseMatches.length > 1) {
                continue;
            }
            const normalizedMatches = uniqueSorted([
                ...(aliasCandidatesByNormalizedName.get(normalizedValue) ?? []),
                ...(codeCandidatesByNormalizedValue.get(normalizedValue) ?? [])
            ]);
            if (normalizedMatches.length === 1) {
                shopIdsByRawName.set(rawShopName, normalizedMatches[0]);
                continue;
            }
            if (normalizedMatches.length > 1) {
                continue;
            }
            const exactMatches = uniqueSorted(exactCandidatesByRawName.get(rawShopName) ?? []);
            if (exactMatches.length === 1) {
                shopIdsByRawName.set(rawShopName, exactMatches[0]);
            }
        }
    }
    return shopIdsByRawName;
}
