import type { TablePreferenceAdapter } from '@ds';
import {
  deleteTablePreference,
  getTablePreference,
  saveSystemTablePreference,
  saveTablePreference
} from '../api/services/tablePreferences';
import { createTableView, deleteTableView, listTableViews, setPreferredTableView, updateTableView } from '../api/services/tableViews';

export const tablePreferenceAdapter: TablePreferenceAdapter = {
  async load(tableKey) {
    return (await getTablePreference(tableKey)).data.value;
  },
  async reset(tableKey) {
    return (await deleteTablePreference(tableKey)).data.value;
  },
  async save(tableKey, value, scope) {
    const response =
      scope === 'system'
        ? await saveSystemTablePreference(tableKey, value)
        : await saveTablePreference(tableKey, value);
    return response.data.value;
  },
  async listViews(tableKey) {
    const response = await listTableViews(tableKey);
    return response.data;
  },
  async createView(tableKey, input) {
    return (await createTableView(tableKey, input)).data;
  },
  async updateView(tableKey, viewId, input) {
    return (await updateTableView(tableKey, viewId, input)).data;
  },
  async deleteView(tableKey, viewId, version) {
    await deleteTableView(tableKey, viewId, version);
  },
  async setPreferredView(tableKey, viewId) {
    return (await setPreferredTableView(tableKey, viewId)).data;
  }
};
