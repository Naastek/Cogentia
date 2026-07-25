import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export interface CapabilitiesDto {
  futureWriteApis: boolean;
  integrationWrites: boolean;
}

export const futureWritesReadOnlyMessage = '当前环境未开放未来写入接口，本页仅显示已接入的真实只读数据。';

export function getCapabilities(): Promise<ApiResponse<CapabilitiesDto>> {
  return apiGet('/capabilities');
}
