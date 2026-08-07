import { describe, expect, it } from 'vitest';
import { matchSalesRegion, SALES_REGION_DATASET_VERSION } from '../src/workflows/salesRegions.js';

describe('sales region matching', () => {
  it('matches full mainland addresses and infers a missing province from the city hierarchy', () => {
    expect(matchSalesRegion({ address: '广东省深圳市南山区科技园科苑路' })).toMatchObject({
      status: 'exact', provinceCode: '44', provinceName: '广东省', cityCode: '4403', cityName: '深圳市', districtCode: '440305', districtName: '南山区'
    });
    expect(matchSalesRegion({ address: '深圳市福田区深南大道' })).toMatchObject({
      status: 'exact', provinceCode: '44', cityCode: '4403', districtCode: '440304'
    });
  });

  it('handles municipalities and the Hong Kong supplement', () => {
    expect(matchSalesRegion({ address: '上海市浦东新区张江路' })).toMatchObject({
      status: 'exact', provinceCode: '31', cityCode: '3101', districtCode: '310115'
    });
    expect(matchSalesRegion({ address: '香港特别行政区湾仔区轩尼诗道' })).toMatchObject({
      status: 'exact', provinceCode: '81', cityCode: '8100', districtCode: '810107'
    });
  });

  it('prefers complete administrative names when a combined region also contains shorter aliases', () => {
    expect(matchSalesRegion({ address: '湖北省 武汉市 武昌区' })).toMatchObject({
      status: 'exact', provinceCode: '42', cityCode: '4201', districtCode: '420106'
    });
    expect(matchSalesRegion({ address: '河北省 承德市 双桥区' })).toMatchObject({
      status: 'exact', provinceCode: '13', cityCode: '1308', districtCode: '130802'
    });
    expect(matchSalesRegion({ address: '天津 天津市 河北区' })).toMatchObject({
      status: 'exact', provinceCode: '12', cityCode: '1201', districtCode: '120105'
    });
  });

  it('returns partial matches for a level unavailable from the source and never keeps the raw address', () => {
    const result = matchSalesRegion({ address: '台湾省台北市信义路五段' });
    expect(result).toMatchObject({ status: 'partial', provinceCode: '71', cityCode: '710009' });
    expect(result.addressFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toContain('信义路');
  });

  it('reuses only snapshots from the current dataset version', () => {
    const current = { datasetVersion: SALES_REGION_DATASET_VERSION, status: 'partial' as const, provinceCode: '44', provinceName: '广东省' };
    expect(matchSalesRegion({ snapshot: current })).toEqual(current);
    expect(matchSalesRegion({ snapshot: { ...current, datasetVersion: 'old' }, address: '北京市海淀区' })).toMatchObject({ status: 'exact', provinceCode: '11', districtCode: '110108' });
  });

  it('does not silently choose between conflicting structured and full address fields', () => {
    expect(matchSalesRegion({ province: '广东省', city: '深圳市', address: '北京市海淀区中关村大街' })).toMatchObject({
      status: 'ambiguous', reason: '结构化省市区与完整地址冲突'
    });
  });
});
