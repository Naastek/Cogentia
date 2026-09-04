import { act, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { setRuntimeUser } from "../../../lib/permission";
import {
  TablePreferenceContext,
  type TablePreferenceAdapter,
  type TablePreferenceValue,
} from "./TablePreferenceAdapter";
import { type Column } from "./types";
import { useTablePreferences } from "./useTablePreferences";

type Row = Record<string, unknown> & {
  id: string;
  name: string;
  late: string;
  action: string;
};

const baseColumns: Array<Column<Row>> = [
  { key: "id", title: "编号" },
  { key: "name", title: "名称" },
  { key: "action", title: "操作" },
];

const loadedValue: TablePreferenceValue = {
  columnOrder: ["id", "name", "late", "action"],
  pinnedColumns: ["late"],
  sorts: [],
};

function Harness({
  includeLate = false,
  defaultPinnedColumns = [],
}: {
  includeLate?: boolean;
  defaultPinnedColumns?: string[];
}) {
  const [pinnedColumns, setPinnedColumns] = useState<string[]>([]);
  const columns = includeLate
    ? [
        ...baseColumns.slice(0, 2),
        { key: "late", title: "延迟列" } as Column<Row>,
        baseColumns[2],
      ]
    : baseColumns;
  const [columnOrder, setColumnOrder] = useState<string[]>(() =>
    columns.map((column) => column.key),
  );
  const preferences = useTablePreferences({
    columns,
    currentColumnOrder: columnOrder,
    currentColumnWidths: {},
    currentHiddenColumnKeys: [],
    currentFrozenColumns: [],
    currentPinnedColumns: pinnedColumns,
    currentSorts: [],
    defaultColumnOrder: columns.map((column) => column.key),
    defaultColumnWidths: {},
    defaultHiddenColumnKeys: [],
    defaultFrozenColumns: [],
    defaultPinnedColumns,
    defaultSorts: [],
    onApplyColumnOrder: setColumnOrder,
    onApplyColumnWidths: () => undefined,
    onApplyHiddenColumnKeys: () => undefined,
    onApplyFrozenColumns: () => undefined,
    onApplyPinnedColumns: setPinnedColumns,
    onApplySorts: () => undefined,
    preferenceKey: "pinned-columns-test",
    rowKey: "id",
    sortMode: "multiple",
  });
  return (
    <>
      <output data-testid="pinned">{pinnedColumns.join(",")}</output>
      <button onClick={() => void preferences.savePersonal()} type="button">
        save
      </button>
      <button onClick={() => void preferences.restoreSystem()} type="button">
        restore
      </button>
    </>
  );
}

function renderWithAdapter(
  children: ReactNode,
  adapter: TablePreferenceAdapter,
) {
  return render(
    <TablePreferenceContext.Provider value={adapter}>
      {children}
    </TablePreferenceContext.Provider>,
  );
}

beforeEach(() => {
  setRuntimeUser({
    id: "U-01",
    label: "测试用户",
    name: "测试用户",
    permissions: [],
    roleId: "operator",
    source: "real",
  });
  window.history.replaceState({}, "", "/");
});

describe("useTablePreferences pinned columns", () => {
  it("restores a saved pin after its conditional column becomes available and saves it separately from base order", async () => {
    const saves: TablePreferenceValue[] = [];
    const adapter: TablePreferenceAdapter = {
      load: async () => loadedValue,
      reset: async () => null,
      save: async (_tableKey, value) => {
        saves.push(value);
        return value;
      },
    };
    const view = renderWithAdapter(<Harness />, adapter);
    await waitFor(() =>
      expect(screen.getByTestId("pinned")).toHaveTextContent(""),
    );
    view.rerender(
      <TablePreferenceContext.Provider value={adapter}>
        <Harness includeLate />
      </TablePreferenceContext.Provider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("pinned")).toHaveTextContent("late"),
    );
    await act(async () => screen.getByRole("button", { name: "save" }).click());
    expect(saves).toEqual([
      expect.objectContaining({
        columnOrder: ["id", "name", "late", "action"],
        pinnedColumns: ["late"],
        frozenColumns: [],
      }),
    ]);
  });

  it("uses a code default only for a legacy missing field, while an explicit empty array unpins", async () => {
    const adapter: TablePreferenceAdapter = {
      load: async () => ({
        columnOrder: ["id", "name", "action"],
        pinnedColumns: [],
        sorts: [],
      }),
      reset: async () => null,
      save: async (_tableKey, value) => value,
    };
    renderWithAdapter(<Harness defaultPinnedColumns={["name"]} />, adapter);
    await waitFor(() =>
      expect(screen.getByTestId("pinned")).toHaveTextContent(""),
    );
  });

  it("restores the resolved system pins and treats a legacy missing field as the code default", async () => {
    const adapter: TablePreferenceAdapter = {
      load: async () => ({ columnOrder: ["id", "name", "action"], sorts: [] }),
      reset: async () => ({
        columnOrder: ["id", "name", "action"],
        pinnedColumns: [],
        sorts: [],
      }),
      save: async (_tableKey, value) => value,
    };
    renderWithAdapter(<Harness defaultPinnedColumns={["name"]} />, adapter);
    await waitFor(() =>
      expect(screen.getByTestId("pinned")).toHaveTextContent("name"),
    );
    await act(async () =>
      screen.getByRole("button", { name: "restore" }).click(),
    );
    await waitFor(() =>
      expect(screen.getByTestId("pinned")).toHaveTextContent(""),
    );
  });
});
