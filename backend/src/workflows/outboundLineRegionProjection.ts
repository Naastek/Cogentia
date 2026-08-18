import type { StagingDatabase } from '../db/connection.js';

export async function persistOutboundLineRegionProjection(db: StagingDatabase, batchId: string) {
    await db.query(`WITH source AS MATERIALIZED (
        SELECT id AS line_id, data_json -> 'region' AS region_json
        FROM warehouse_outbound_lines
        WHERE batch_id = $1
      )
      INSERT INTO warehouse_outbound_line_regions
        (line_id, province_code, province_name, city_code, city_name, district_code, district_name)
      SELECT line_id,
        NULLIF(region_json ->> 'provinceCode', ''),
        NULLIF(region_json ->> 'provinceName', ''),
        NULLIF(region_json ->> 'cityCode', ''),
        NULLIF(region_json ->> 'cityName', ''),
        NULLIF(region_json ->> 'districtCode', ''),
        NULLIF(region_json ->> 'districtName', '')
      FROM source
      ON CONFLICT (line_id) DO UPDATE SET
        province_code = EXCLUDED.province_code,
        province_name = EXCLUDED.province_name,
        city_code = EXCLUDED.city_code,
        city_name = EXCLUDED.city_name,
        district_code = EXCLUDED.district_code,
        district_name = EXCLUDED.district_name`, [batchId]);
}
