export const priceCalendarSchemaSql = [
  `CREATE TABLE IF NOT EXISTS price_calendar_plans (
    shop_id TEXT NOT NULL REFERENCES platform_shops(id), version INTEGER NOT NULL CHECK (version > 0),
    data_json JSONB NOT NULL, actor_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (shop_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS price_calendar_product_links (
    shop_id TEXT NOT NULL REFERENCES platform_shops(id), product_id TEXT NOT NULL REFERENCES products(product_id),
    PRIMARY KEY (shop_id, product_id)
  )`
];
