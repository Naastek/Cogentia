import { describe, expect, it } from "vitest";
import {
  normalizeHiddenColumnKeys,
  normalizePinnedColumns,
  type Column,
} from "./types";

type Row = Record<string, unknown> & {
  sku: string;
  status: string;
  quantity: number;
  action: string;
};

const columns: Array<Column<Row>> = [
  { key: "sku", title: "SKU", columnGroup: "identity" },
  { key: "status", title: "状态", columnGroup: "identity" },
  { key: "quantity", title: "数量" },
  { key: "action", title: "操作" },
];

describe("normalizePinnedColumns", () => {
  it("keeps requested group order while emitting each group atomically", () => {
    expect(
      normalizePinnedColumns(columns, ["quantity", "status", "sku"]),
    ).toEqual(["quantity", "sku", "status"]);
  });

  it("drops duplicates, unknown keys, and non-reorderable operation columns", () => {
    expect(
      normalizePinnedColumns(columns, [
        "action",
        "missing",
        "status",
        "status",
      ]),
    ).toEqual(["sku", "status"]);
  });
});

describe("normalizeHiddenColumnKeys", () => {
  it("repairs legacy single-member requests by hiding the whole group", () => {
    expect(normalizeHiddenColumnKeys(columns, ["status"])).toEqual([
      "sku",
      "status",
    ]);
  });

  it("keeps a complete business group visible when every business column is requested", () => {
    expect(
      normalizeHiddenColumnKeys(columns, ["sku", "quantity"]),
    ).toEqual(["quantity"]);
  });

  it("does not hide a group with a non-hideable member", () => {
    expect(
      normalizeHiddenColumnKeys(
        columns.map((column) =>
          column.key === "status" ? { ...column, hideable: false } : column,
        ),
        ["sku"],
      ),
    ).toEqual([]);
  });
});
