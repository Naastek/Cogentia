import { useEffect, useMemo, useState } from 'react';
import { geoMercator, geoPath } from 'd3-geo';
import { ErrorState, LoadingState } from '@ds';
import './styles.css';

export type RegionMapLevel = 'province' | 'city' | 'district';
export type RegionMapGroup = { code: string; name: string; quantity: number; recordCount: number; salesAmountCents?: number };

type GeoProperties = { gb?: string | number; full_name?: string; province?: string; city?: string };
type GeoFeature = { type: 'Feature'; properties: GeoProperties; geometry: GeoJSON.Geometry };
type GeoCollection = { type: 'FeatureCollection'; features: GeoFeature[] };

const municipalityCodes = new Set(['11', '12', '31', '50']);

function featureCode(feature: GeoFeature, level: RegionMapLevel) {
  const code = String(feature.properties.gb ?? '').replace(/^156/, '').padStart(6, '0');
  if (level === 'province') return code.slice(0, 2);
  if (level === 'district') return code.slice(0, 6);
  if (code.startsWith('71')) return code.slice(0, 6);
  const provinceCode = code.slice(0, 2);
  return municipalityCodes.has(provinceCode) ? `${provinceCode}01` : code.slice(0, 4);
}

function levelNumber(level: RegionMapLevel) {
  return level === 'province' ? 1 : level === 'city' ? 2 : 3;
}

function belongsToParent(feature: GeoFeature, level: RegionMapLevel, parentCode?: string) {
  if (!parentCode || level === 'province') return true;
  const code = String(feature.properties.gb ?? '').replace(/^156/, '').padStart(6, '0');
  if (level === 'city') return code.startsWith(parentCode.slice(0, 2));
  return code.startsWith(parentCode.slice(0, 4));
}

function fillFor(value: number, maximum: number) {
  if (value <= 0 || maximum <= 0) return 'var(--chart-map-empty)';
  const ratio = value / maximum;
  if (ratio > 0.75) return 'var(--chart-map-5)';
  if (ratio > 0.5) return 'var(--chart-map-4)';
  if (ratio > 0.25) return 'var(--chart-map-3)';
  if (ratio > 0.1) return 'var(--chart-map-2)';
  return 'var(--chart-map-1)';
}

export function RegionMap({
  groups,
  level,
  metric,
  onSelect,
  parentCode
}: {
  groups: RegionMapGroup[];
  level: RegionMapLevel;
  metric: 'quantity' | 'records' | 'amount';
  onSelect: (group: RegionMapGroup) => void;
  parentCode?: string;
}) {
  const [collection, setCollection] = useState<GeoCollection | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setCollection(null);
    setError(false);
    fetch(`${import.meta.env.BASE_URL}geo/chn-level-${levelNumber(level)}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`地图数据加载失败：${response.status}`);
        return response.json() as Promise<GeoCollection>;
      })
      .then((data) => { if (active) setCollection(data); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [level]);

  const visible = useMemo(() => collection ? {
    ...collection,
    features: collection.features.filter((feature) => Boolean(feature.properties.gb) && belongsToParent(feature, level, parentCode))
  } satisfies GeoCollection : null, [collection, level, parentCode]);
  const values = useMemo(() => new Map(groups.map((group) => [group.code, metric === 'records' ? group.recordCount : metric === 'amount' ? (group.salesAmountCents ?? 0) : group.quantity])), [groups, metric]);
  const groupsByCode = useMemo(() => new Map(groups.map((group) => [group.code, group])), [groups]);
  const maximum = Math.max(0, ...values.values());
  const path = useMemo(() => {
    if (!visible || visible.features.length === 0) return null;
    const projection = geoMercator().fitExtent([[18, 18], [782, 502]], visible as GeoJSON.FeatureCollection);
    return geoPath(projection);
  }, [visible]);

  if (error) return <ErrorState description="地图边界数据未能加载，排行和明细表仍可正常使用。" errorCode="REGION_MAP_DATA_ERROR" />;
  if (!visible || !path) return <LoadingState description="正在读取本地行政区边界。" label="正在加载地域地图" />;

  return (
    <div className="region-map">
      <svg aria-label={`${level === 'province' ? '省级' : level === 'city' ? '市级' : '区县级'}销售地域分布图`} role="img" viewBox="0 0 800 520">
        {visible.features.map((feature) => {
          const code = featureCode(feature, level);
          const group = groupsByCode.get(code);
          const value = values.get(code) ?? 0;
          const name = feature.properties.full_name ?? group?.name ?? code;
          const selectable = Boolean(group && code !== '__unknown__' && level !== 'district');
          return <path
            aria-label={`${name}，${metric === 'records' ? '记录' : metric === 'amount' ? '销售金额' : '销量'} ${value}`}
            className={selectable ? 'region-map__shape is-selectable' : 'region-map__shape'}
            d={path(feature as GeoJSON.Feature) ?? undefined}
            fill={fillFor(value, maximum)}
            key={`${level}-${code}-${name}`}
            onClick={() => { if (group && selectable) onSelect(group); }}
            onKeyDown={(event) => { if (group && selectable && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect(group); } }}
            role={selectable ? 'button' : undefined}
            tabIndex={selectable ? 0 : undefined}
          ><title>{name}：{value}</title></path>;
        })}
      </svg>
      <div aria-label="地图颜色图例" className="region-map__legend"><span>低</span><i /><i /><i /><i /><i /><span>高</span></div>
    </div>
  );
}
