import { createHash } from 'node:crypto';
import { pcaCode, VERSION as CN_DIVISION_VERSION, type PCACodeItem } from 'cn-division';

export const SALES_REGION_DATASET_VERSION = `cn-division-${CN_DIVISION_VERSION}+hmt-2024`;

export type SalesRegionMatchStatus = 'exact' | 'partial' | 'ambiguous' | 'missing' | 'unmatched';

export type SalesRegionMatch = {
  datasetVersion: string;
  status: SalesRegionMatchStatus;
  provinceCode?: string;
  provinceName?: string;
  cityCode?: string;
  cityName?: string;
  districtCode?: string;
  districtName?: string;
  addressFingerprint?: string;
  reason?: string;
};

export type SalesRegionInput = {
  address?: unknown;
  province?: unknown;
  city?: unknown;
  district?: unknown;
  snapshot?: unknown;
};

type RegionNode = {
  code: string;
  name: string;
  children: RegionNode[];
};

const taiwanCities: Array<[string, string]> = [
  ['710001', '高雄市'], ['710003', '花莲县'], ['710004', '基隆市'], ['710005', '嘉义市'],
  ['710006', '嘉义县'], ['710007', '苗栗县'], ['710008', '南投县'], ['710009', '台北市'],
  ['710010', '澎湖县'], ['710011', '屏东县'], ['710012', '新北市'], ['710013', '台东县'],
  ['710014', '台南市'], ['710016', '台中市'], ['710018', '桃园市'], ['710019', '新竹市'],
  ['710020', '新竹县'], ['710021', '宜兰县'], ['710022', '云林县'], ['710023', '彰化县']
];

const hongKongDistricts: Array<[string, string]> = [
  ['810101', '中西区'], ['810102', '东区'], ['810103', '九龙城区'], ['810104', '观塘区'],
  ['810105', '南区'], ['810106', '深水埗区'], ['810107', '湾仔区'], ['810108', '黄大仙区'],
  ['810109', '油尖旺区'], ['810110', '离岛区'], ['810111', '葵青区'], ['810112', '北区'],
  ['810113', '西贡区'], ['810114', '沙田区'], ['810115', '屯门区'], ['810116', '大埔区'],
  ['810117', '荃湾区'], ['810118', '元朗区']
];

function fromPca(item: PCACodeItem): RegionNode {
  return {
    code: String(item.c).padStart(2, '0'),
    name: item.n,
    children: (item.ch ?? []).map(fromPca)
  };
}

const regionTree: RegionNode[] = [
  ...pcaCode.map(fromPca),
  { code: '71', name: '台湾省', children: taiwanCities.map(([code, name]) => ({ code, name, children: [] })) },
  {
    code: '81', name: '香港特别行政区', children: [
      { code: '8100', name: '香港特别行政区', children: hongKongDistricts.map(([code, name]) => ({ code, name, children: [] })) }
    ]
  },
  { code: '82', name: '澳门特别行政区', children: [{ code: '8200', name: '澳门特别行政区', children: [] }] }
];

function text(value: unknown) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function compact(value: string) {
  return value.normalize('NFKC').replace(/[\s,，。;；、\\_-]+/g, '');
}

function aliases(name: string) {
  const result = new Set([compact(name)]);
  const stripped = compact(name).replace(/(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治州|地区|盟|省|市|县|区)$/u, '');
  if (stripped.length >= 2) result.add(stripped);
  if (name === '内蒙古自治区') result.add('内蒙古');
  if (name === '广西壮族自治区') result.add('广西');
  if (name === '宁夏回族自治区') result.add('宁夏');
  if (name === '新疆维吾尔自治区') result.add('新疆');
  if (name === '西藏自治区') result.add('西藏');
  if (name === '香港特别行政区') result.add('香港');
  if (name === '澳门特别行政区') result.add('澳门');
  return [...result].sort((a, b) => b.length - a.length);
}

function nameMatches(node: RegionNode, value: string) {
  const normalized = compact(value);
  return aliases(node.name).some((alias) => normalized === alias || normalized.includes(alias));
}

function containedCandidates(nodes: RegionNode[], value: string) {
  if (!value) return [];
  const normalized = compact(value);
  const completeNameMatches = nodes.filter((node) => normalized.includes(compact(node.name)));
  if (completeNameMatches.length > 0) return completeNameMatches;
  return nodes.filter((node) => nameMatches(node, value));
}

function snapshot(value: unknown): SalesRegionMatch | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Partial<SalesRegionMatch>;
  if (candidate.datasetVersion !== SALES_REGION_DATASET_VERSION) return undefined;
  if (!['exact', 'partial', 'ambiguous', 'missing', 'unmatched'].includes(String(candidate.status))) return undefined;
  return candidate as SalesRegionMatch;
}

function fingerprint(parts: string[]) {
  const value = parts.map(compact).filter(Boolean).join('|');
  return value ? createHash('sha256').update(value).digest('hex') : undefined;
}

function matchResult(
  status: SalesRegionMatchStatus,
  addressFingerprint: string | undefined,
  province?: RegionNode,
  city?: RegionNode,
  district?: RegionNode,
  reason?: string
): SalesRegionMatch {
  return {
    datasetVersion: SALES_REGION_DATASET_VERSION,
    status,
    ...(province ? { provinceCode: province.code, provinceName: province.name } : {}),
    ...(city ? { cityCode: city.code, cityName: city.name } : {}),
    ...(district ? { districtCode: district.code, districtName: district.name } : {}),
    ...(addressFingerprint ? { addressFingerprint } : {}),
    ...(reason ? { reason } : {})
  };
}

export function matchSalesRegion(input: SalesRegionInput): SalesRegionMatch {
  const existing = snapshot(input.snapshot);
  if (existing) return existing;

  const address = text(input.address);
  const provinceText = text(input.province);
  const cityText = text(input.city);
  const districtText = text(input.district);
  const addressFingerprint = fingerprint([provinceText, cityText, districtText, address]);
  if (!addressFingerprint) return matchResult('missing', undefined, undefined, undefined, undefined, '未提供可用于地域匹配的字段');

  if (address && (provinceText || cityText || districtText)) {
    const structured = matchSalesRegion({ province: provinceText, city: cityText, district: districtText });
    const unstructured = matchSalesRegion({ address });
    const conflicts = [
      structured.provinceCode && unstructured.provinceCode && structured.provinceCode !== unstructured.provinceCode,
      structured.cityCode && unstructured.cityCode && structured.cityCode !== unstructured.cityCode,
      structured.districtCode && unstructured.districtCode && structured.districtCode !== unstructured.districtCode
    ].some(Boolean);
    if (conflicts) return matchResult('ambiguous', addressFingerprint, undefined, undefined, undefined, '结构化省市区与完整地址冲突');
  }

  const combined = compact([provinceText, cityText, districtText, address].filter(Boolean).join(''));
  let provinceCandidates = containedCandidates(regionTree, provinceText || combined);

  if (provinceCandidates.length === 0 && (cityText || combined)) {
    provinceCandidates = regionTree.filter((province) => containedCandidates(province.children, cityText || combined).length > 0);
  }
  if (provinceCandidates.length === 0 && (districtText || combined)) {
    provinceCandidates = regionTree.filter((province) => province.children.some((city) => containedCandidates(city.children, districtText || combined).length > 0));
  }
  if (provinceCandidates.length !== 1) {
    return matchResult(provinceCandidates.length > 1 ? 'ambiguous' : 'unmatched', addressFingerprint, undefined, undefined, undefined,
      provinceCandidates.length > 1 ? '省级名称存在多个候选' : '无法识别省级行政区');
  }
  const province = provinceCandidates[0];

  let cityCandidates = containedCandidates(province.children, cityText || combined);
  if (cityCandidates.length > 1) {
    const specificCities = cityCandidates.filter((candidate) => compact(candidate.name) !== compact(province.name));
    if (specificCities.length > 0) cityCandidates = specificCities;
  }
  let city = cityCandidates.length === 1 ? cityCandidates[0] : undefined;
  if (!city && province.children.length === 1 && nameMatches(province.children[0], province.name)) city = province.children[0];
  if (cityCandidates.length > 1) return matchResult('ambiguous', addressFingerprint, province, undefined, undefined, '市级名称存在多个候选');
  if (!city) return matchResult('partial', addressFingerprint, province, undefined, undefined, '仅识别到省级行政区');

  const districtSearch = districtText || combined;
  const districtCandidates = containedCandidates(city.children, districtSearch);
  if (districtCandidates.length > 1) return matchResult('ambiguous', addressFingerprint, province, city, undefined, '区县名称存在多个候选');
  const district = districtCandidates[0];
  if (!district) return matchResult('partial', addressFingerprint, province, city, undefined, city.children.length === 0 ? '当前数据源不含下级行政区' : '仅识别到市级行政区');
  return matchResult('exact', addressFingerprint, province, city, district);
}

export function isSalesRegionMatch(value: unknown): value is SalesRegionMatch {
  return snapshot(value) !== undefined;
}

export function listSalesRegionProvinces() {
  return regionTree.map(({ code, name }) => ({ code, name }));
}

function findProvince(code: string) {
  return regionTree.find((province) => province.code === code);
}

function findCity(province: RegionNode | undefined, code: string) {
  return province?.children.find((city) => city.code === code);
}

export function listSalesRegionOptions(level: 'province' | 'city' | 'district', parentCode = '') {
  if (level === 'province') return listSalesRegionProvinces();
  if (level === 'city') {
    return (findProvince(parentCode)?.children ?? []).map(({ code, name }) => ({ code, name }));
  }
  for (const province of regionTree) {
    const city = findCity(province, parentCode);
    if (city) return city.children.map(({ code, name }) => ({ code, name }));
  }
  return [];
}

export function correctedSalesRegion(input: {
  provinceCode: string;
  cityCode: string;
  districtCode?: string;
}): SalesRegionMatch | undefined {
  const province = findProvince(input.provinceCode);
  const city = findCity(province, input.cityCode);
  if (!province || !city) return undefined;
  const district = input.districtCode ? city.children.find((candidate) => candidate.code === input.districtCode) : undefined;
  if (input.districtCode && !district) return undefined;
  if (!district && city.children.length > 0) return undefined;
  return matchResult(district ? 'exact' : 'partial', undefined, province, city, district,
    district ? '已人工确认地域' : '已人工确认到当前数据源的最末层级');
}

export function isTerminalSalesRegion(region: SalesRegionMatch | undefined) {
  if (!region?.provinceCode || !region.cityCode || region.districtCode) return false;
  return listSalesRegionOptions('district', region.cityCode).length === 0;
}
