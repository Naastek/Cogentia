import type { TablePreferenceAdapter } from '@ds/components/DataTable';
import {
  deleteTablePreference,
  getTablePreference,
  saveSystemTablePreference,
  saveTablePreference
} from '../api/services/tablePreferences';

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
  }
};
