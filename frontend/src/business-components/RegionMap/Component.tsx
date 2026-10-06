import { useEffect, useMemo, useState } from 'react';
import { EChart, ErrorState, LoadingState, registerChartMap } from '@ds';
import type { ChartClickEvent, ChartTheme } from '@ds';
import './styles.css';

export type RegionMapLevel = 'province' | 'city' | 'district';
export type RegionMapGroup = { code: string; name: string; quantity: number; recordCount: number; salesAmountCents?: number };

type GeoProperties = { gb?: string | number; full_name?: string };
type GeoFeature = { type: 'Feature'; properties: GeoProperties; geometry: Record<string, unknown> };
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
  return level === 'city' ? code.startsWith(parentCode.slice(0, 2)) : code.startsWith(parentCode.slice(0, 4));
}

function levelLabel(level: RegionMapLevel) {
  return level === 'province' ? '省级' : level === 'city' ? '市级' : '区县级';
}

export function RegionMap({ groups, level, metric, onSelect, parentCode }: {
  groups: RegionMapGroup[];
  level: RegionMapLevel;
  metric: 'quantity' | 'records' | 'amount';
  onSelect: (group: RegionMapGroup) => void;
  parentCode?: string;
}) {
  const nationalPath = `${import.meta.env.BASE_URL}geo/chn-level-${levelNumber(level)}.json`;
  const parent = level === 'city' ? parentCode?.slice(0, 2) : level === 'district' ? parentCode?.slice(0, 4) : undefined;
  const scopedParent = parent && (level === 'city' ? /^\d{2}$/.test(parent) : /^\d{4}$/.test(parent)) ? parent : undefined;
  const resourcePath = scopedParent ? `${import.meta.env.BASE_URL}geo/chn-level-${levelNumber(level)}/${scopedParent}.json` : nationalPath;
  const [loaded, setLoaded] = useState<{ path: string; collection: GeoCollection } | null>(null);
  const [errorPath, setErrorPath] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setErrorPath(null);
    const load = async () => {
      let response = await fetch(resourcePath, { signal: controller.signal });
      if (!active) return;
      if (response.status === 404 && resourcePath !== nationalPath) {
        response = await fetch(nationalPath, { signal: controller.signal });
      }
      if (!active) return;
      if (!response.ok) throw new Error(`地图数据加载失败：${response.status}`);
      const collection = await response.json() as GeoCollection;
      if (active) setLoaded({ path: resourcePath, collection });
    };
    void load().catch(() => { if (active && !controller.signal.aborted) setErrorPath(resourcePath); });
    return () => { active = false; controller.abort(); };
  }, [nationalPath, resourcePath]);

  // Never render the previous parent's geometry during the effect handover.
  const collection = loaded?.path === resourcePath ? loaded.collection : null;
  const visible = useMemo(() => collection ? {
    ...collection,
    features: collection.features.filter((feature) => Boolean(feature.properties.gb) && belongsToParent(feature, level, parentCode))
  } satisfies GeoCollection : null, [collection, level, parentCode]);
  const groupsByCode = useMemo(() => new Map(groups.map((group) => [group.code, group])), [groups]);
  const metricName = metric === 'records' ? '记录数' : metric === 'amount' ? '销售金额' : '销量';
  const mapName = `cogentia-region-${level}-${parentCode ?? 'root'}`;
  const mapData = useMemo(() => visible?.features.map((feature) => {
    const code = featureCode(feature, level);
    const group = groupsByCode.get(code);
    return {
      code,
      name: feature.properties.full_name ?? group?.name ?? code,
      value: group ? (metric === 'records' ? group.recordCount : metric === 'amount' ? (group.salesAmountCents ?? 0) : group.quantity) : 0
    };
  }) ?? [], [groupsByCode, level, metric, visible]);

  const option = useMemo(() => (theme: ChartTheme) => ({
    aria: { decal: { show: true }, description: `${levelLabel(level)}销售地域分布，颜色越深代表${metricName}越高。`, enabled: true },
    tooltip: {
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily },
      trigger: 'item',
      valueFormatter: (value: number) => `${metricName}：${Number(value).toLocaleString('zh-CN')}`
    },
    visualMap: {
      calculable: false,
      inRange: { color: [theme.palette[4], theme.palette[3], theme.palette[1], theme.palette[0]] },
      left: 'center',
      max: Math.max(1, ...mapData.map((item) => item.value)),
      min: 0,
      orient: 'horizontal',
      text: ['高', '低'],
      textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily }
    },
    series: [{
      data: mapData,
      emphasis: { itemStyle: { areaColor: theme.palette[2], borderColor: theme.brand }, label: { show: true } },
      itemStyle: { areaColor: theme.palette[4], borderColor: theme.surface, borderWidth: 0.8 },
      label: { color: theme.text, fontFamily: theme.fontFamily, fontSize: 10, show: level === 'province' },
      labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
      map: mapName,
      name: metricName,
      nameProperty: 'full_name',
      roam: true,
      scaleLimit: { max: 5, min: 1 },
      selectedMode: false,
      type: 'map'
    }]
  }), [level, mapData, mapName, metricName]);

  if (errorPath === resourcePath) return <ErrorState description="地图边界数据未能加载，排行和明细表仍可正常使用。" errorCode="REGION_MAP_DATA_ERROR" />;
  if (!visible) return <LoadingState label="正在加载地域地图" />;
  registerChartMap(mapName, visible as unknown as Parameters<typeof registerChartMap>[1]);

  return <div className="region-map">
    <EChart
      ariaLabel={`${levelLabel(level)}销售地域分布图`}
      className="region-map__canvas"
      height={520}
      onClick={(event: ChartClickEvent) => {
        const code = typeof event.data === 'object' && event.data && 'code' in event.data ? String(event.data.code) : '';
        const group = groupsByCode.get(code);
        if (group && code !== '__unknown__' && level !== 'district') onSelect(group);
      }}
      option={option}
    />
    <ul aria-label="地图数据明细" className="ds-chart-data-list">
      {mapData.map((item) => <li aria-label={`${item.name}，${metricName} ${item.value.toLocaleString('zh-CN')}`} key={item.code}>{item.name}：{item.value}</li>)}
    </ul>
  </div>;
}
