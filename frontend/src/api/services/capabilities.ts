import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export interface CapabilitiesDto {
  futureWriteApis: boolean;
  integrationWrites: boolean;
}

export const futureWritesReadOnlyMessage = '当前仅支持查看，编辑功能尚未开放。';

export function getCapabilities(): Promise<ApiResponse<CapabilitiesDto>> {
  return apiGet('/capabilities');
}
