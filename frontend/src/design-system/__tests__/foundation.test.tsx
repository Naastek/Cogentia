import { readFileSync, readdirSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import {
  ActionGroup,
  Button,
  MoneyText,
  PercentText,
  DateText,
  QuantityText,
  RatioText,
  StatusBadge,
  KpiCard,
  DataTable,
  FilterBar,
  AuditLogTimeline,
  DetailDrawer,
  VersionTimeline,
  PageHeader,
  InfoTooltip,
  SectionNav,
  SectionHeader,
  ConfirmDialog,
  Combobox
} from '@ds';
import { resolveStatus } from '@ds/tokens/status-map';
import { setRuntimePermissions } from '@lib/permission';

function cssRule(selector: string, filePath = 'src/design-system/styles.css') {
  const css = readFileSync(filePath, 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]+)\\}`))?.groups?.body ?? '';
}

function cssAtRule(name: string, filePath = 'src/design-system/styles.css', occurrence = 0) {
  const css = readFileSync(filePath, 'utf8');
  if (occurrence === -1) {
    return cssAtRule(name, filePath, [...css.matchAll(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].length - 1);
  }
  let start = -1;
  let searchStart = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    start = css.indexOf(name, searchStart);
    if (start === -1) {
      return '';
    }
    searchStart = start + name.length;
  }
  if (start === -1) {
    return '';
  }
  const openBrace = css.indexOf('{', start);
  if (openBrace === -1) {
    return '';
  }
  let depth = 0;
  for (let index = openBrace; index < css.length; index += 1) {
    const char = css[index];
    if (char === '{') {
      depth += 1;
    }
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, index);
      }
    }
  }
  return '';
}

function productionCssFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return productionCssFiles(path);
    }
    return entry.isFile() && entry.name.endsWith('.css') ? [path] : [];
  });
}

function kebabCase(value: string) {
  return value.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
}

function relativeLuminance(hex: string) {
  const channels = hex.match(/[\da-f]{2}/gi)?.map((channel) => Number.parseInt(channel, 16) / 255);
  if (!channels || channels.length !== 3) {
    throw new Error(`Expected a six-digit hex color, received ${hex}.`);
  }
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(foreground: string, background: string) {
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

function openSelectOptions(label: string) {
  const trigger = screen.getByRole('combobox', { name: label });
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(trigger);
  }
}

function firePointerEvent(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: clientX },
    pointerId: { value: 1 }
  });
  fireEvent(target, event);
}

function chooseSelectOption(label: string, option: string) {
  openSelectOptions(label);
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('design-system foundation', () => {
  it('resolves known business statuses and falls back to disabled', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      expect(resolveStatus('已生效')).toBe('active');
      expect(resolveStatus('导入成功')).toBe('success');
      expect(resolveStatus('已保存')).toBe('success');
      expect(resolveStatus('已生成快照')).toBe('success');
      expect(resolveStatus('已核算')).toBe('success');
      expect(resolveStatus('已确认')).toBe('success');
      expect(resolveStatus('已更新')).toBe('success');
      expect(resolveStatus('已确认映射')).toBe('success');
      expect(resolveStatus('手工可用')).toBe('success');
      expect(resolveStatus('月结锁定')).toBe('locked');
      expect(resolveStatus('待验证')).toBe('pending');
      expect(resolveStatus('试算')).toBe('pending');
      expect(resolveStatus('未配置')).toBe('pending');
      expect(resolveStatus('待发布')).toBe('pending');
      expect(resolveStatus('待维护')).toBe('pending');
      expect(resolveStatus('待校正')).toBe('pending');
      expect(resolveStatus('试销中')).toBe('pending');
      expect(resolveStatus('部分覆盖')).toBe('warning');
      expect(resolveStatus('待更新')).toBe('warning');
      expect(resolveStatus('未匹配')).toBe('warning');
      expect(resolveStatus('异常')).toBe('danger');
      expect(resolveStatus('已归档')).toBe('archived');
      expect(resolveStatus('unknown')).toBe('disabled');
      expect(warn).toHaveBeenCalledWith('[design-system] Unknown status "unknown", falling back to disabled.');
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps provisional calculation wording while using the pending status treatment', () => {
    render(<StatusBadge status="试算" />);
    expect(screen.getByText('试算')).toBeInTheDocument();
    expect(screen.getByTestId('status-badge')).toHaveAttribute('data-status', 'pending');
  });

  it('formats value primitives consistently', () => {
    render(
      <div>
        <MoneyText value={-1280.5} colored />
        <MoneyText value={1000} sensitive />
        <PercentText value={12.4} kind="trend" />
        <DateText value="2026-05-20T10:12:00+08:00" format="datetime" />
        <DateText range={['2026-01-01', null]} />
        <QuantityText value={4820} unit="件" warn />
        <RatioText value={2.5} />
        <RatioText sensitive value={1.5} />
      </div>
    );

    expect(screen.getByText('-¥1,280.50')).toBeInTheDocument();
    expect(screen.getByText('¥••••')).toBeInTheDocument();
    expect(screen.getByText('↑12.4%')).toBeInTheDocument();
    expect(screen.getByText('2026-05-20 10:12')).toBeInTheDocument();
    expect(screen.getByText('2026-01-01 ~ 至今')).toBeInTheDocument();
    expect(screen.getByText('4,820 件')).toBeInTheDocument();
    expect(screen.getByText('2.50×')).toBeInTheDocument();
    expect(screen.getAllByText('••••')).toHaveLength(1);
  });

  it('formats decimal money strings exactly while retaining precision, masking and missing values', () => {
    const { container } = render(<>
      <MoneyText value="90071992547409.93" />
      <MoneyText value="-1.005" colored />
      <MoneyText value="12.340000" maximumFractionDigits={6} signed />
      <MoneyText value="90071992547409.93" sensitive />
      <MoneyText value="" />
    </>);
    expect(container).toHaveTextContent('¥90,071,992,547,409.93');
    expect(screen.getByText('-¥1.01')).toHaveClass('ds-value--negative');
    expect(screen.getByText('+¥12.34')).toBeInTheDocument();
    expect(screen.getByText('¥••••')).toBeInTheDocument();
    expect(screen.getByText('—')).toHaveClass('ds-value--empty');
  });

  it('uses Chinese units when abbreviating money values', () => {
    render(
      <div>
        <MoneyText abbreviate value={123456789} />
        <MoneyText abbreviate value={123456} />
      </div>
    );

    expect(screen.getByText('¥1.23亿')).toBeInTheDocument();
    expect(screen.getByText('¥12.35万')).toBeInTheDocument();
  });

  it('formats DateText with deterministic timezones', () => {
    render(
      <div>
        <div aria-label="default business timezone">
          <DateText value="2026-05-20T10:12:00+08:00" format="datetime" />
        </div>
        <div aria-label="utc timezone">
          <DateText value="2026-05-20T10:12:00+08:00" format="datetime" timeZone="UTC" />
        </div>
        <div aria-label="date only">
          <DateText value="2026-05-20" timeZone="America/Los_Angeles" />
        </div>
        <div aria-label="relative utc timezone">
          <DateText value="2026-05-20T10:12:00+08:00" format="relative" timeZone="UTC" />
        </div>
      </div>
    );

    expect(within(screen.getByLabelText('default business timezone')).getByText('2026-05-20 10:12')).toBeInTheDocument();
    expect(within(screen.getByLabelText('utc timezone')).getByText('2026-05-20 02:12')).toBeInTheDocument();
    expect(within(screen.getByLabelText('date only')).getByText('2026-05-20')).toBeInTheDocument();
    expect(within(screen.getByLabelText('relative utc timezone')).getByTitle('2026-05-20 02:12')).toBeInTheDocument();
  });

  it('renders status badge semantics with text', () => {
    const { container } = render(<StatusBadge status="已锁账" withIcon />);
    expect(screen.getByText('已锁账')).toBeInTheDocument();
    expect(screen.getByTestId('status-badge')).toHaveAttribute('data-status', 'locked');
    expect(container.querySelector('.ds-status-badge__dot')).not.toBeInTheDocument();
    expect(container.querySelector('.ds-status-badge__icon')).toBeInTheDocument();
    expect(cssRule('.ds-status-badge')).toContain('border-radius: var(--radius-xs)');
    expect(cssRule('.ds-status-badge')).toContain('border: 0');
    expect(cssRule('.ds-status-badge')).toContain('var(--motion-duration-base)');
    expect(cssRule('button.ds-status-badge:hover:not(:disabled)')).toContain('var(--status-badge-fg) 8%');
    expect(cssRule('button.ds-status-badge:focus-visible:not(:disabled)')).toContain('box-shadow: var(--shadow-focus)');
  });

  it('renders semantic status and audit sources in Chinese', () => {
    render(
      <>
        <StatusBadge status="pending" />
        <AuditLogTimeline entries={[{ id: '1', at: '2026-05-20T10:12:00+08:00', operator: 'U-SA-01', action: '新增报价', source: 'page' }]} />
      </>
    );

    expect(screen.getByText('待处理')).toBeInTheDocument();
    expect(screen.getByText('页面')).toBeInTheDocument();
  });

  it('keeps status values in DataTable filters while displaying Chinese labels', () => {
    render(
      <DataTable
        columns={[{ key: 'status', title: '状态', type: 'status' }]}
        filters={[{ key: 'status', label: '状态', options: [{ label: 'pending', value: 'pending' }], type: 'select' }]}
        rowKey="id"
        rows={[{ id: '1', status: 'pending' }]}
      />
    );

    expect(screen.getByText('待处理')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    openSelectOptions('状态');
    expect(screen.getByRole('option', { name: '待处理' })).toHaveValue('pending');
  });

  it('renders KPI values through primitives', () => {
    render(<KpiCard title="渠道贡献利润" value={612740} format="money" trend={{ value: 3.2, direction: 'up', label: '较上月' }} />);
    expect(screen.getByText('渠道贡献利润')).toBeInTheDocument();
    expect(screen.getByText('¥612,740.00')).toBeInTheDocument();
    expect(screen.getByText('↑3.2%')).toBeInTheDocument();
  });

  it('keeps button hover and focus states visibly distinct', () => {
    const baseRule = cssRule('.ds-button');
    const defaultHoverRule = cssRule('.ds-button:hover:not(:disabled)');
    const defaultFocusRule = cssRule('.ds-button:focus-visible:not(:disabled)');
    const defaultActiveRule = cssRule('.ds-button:active:not(:disabled)');
    const primaryHoverRule = cssRule('.ds-button--primary:hover:not(:disabled)');
    const primaryFocusRule = cssRule('.ds-button--primary:focus-visible:not(:disabled)');
    const primaryActiveRule = cssRule('.ds-button--primary:active:not(:disabled)');
    const dangerHoverRule = cssRule('.ds-button--danger:hover:not(:disabled)');
    const ghostHoverRule = cssRule('.ds-button--ghost:hover:not(:disabled)');
    const ghostActiveRule = cssRule('.ds-button--ghost:active:not(:disabled)');
    const compactChipButtonRule = cssRule('.ds-chip .ds-button');
    const compactChipFocusRule = cssRule('.ds-chip .ds-button:focus-visible:not(:disabled)');

    expect(baseRule).toContain('min-height: var(--control-height)');
    expect(baseRule).toContain('gap: var(--space-3)');
    expect(baseRule).toContain('background-color var(--motion-duration-fast)');
    expect(defaultHoverRule).toContain('var(--color-text-primary) 10%');
    expect(ghostHoverRule).toContain('var(--color-text-primary) 10%');
    expect(defaultHoverRule).toContain('border-color: transparent');
    expect(defaultHoverRule).toContain('box-shadow: none');
    expect(defaultFocusRule).toContain('box-shadow: var(--shadow-focus)');
    expect(defaultActiveRule).toContain('background: var(--color-surface-selected)');
    expect(defaultActiveRule).toContain('box-shadow: inset');
    expect(primaryHoverRule).toContain('background: var(--color-brand-primary-hover)');
    expect(primaryHoverRule).toContain('box-shadow: none');
    expect(primaryHoverRule).toContain('color: var(--color-brand-on-primary)');
    expect(primaryFocusRule).toContain('background: var(--color-brand-primary-hover)');
    expect(primaryFocusRule).toContain('box-shadow: var(--shadow-focus)');
    expect(primaryFocusRule).toContain('color: var(--color-brand-on-primary)');
    expect(primaryActiveRule).toContain('background: var(--color-brand-primary-active)');
    expect(dangerHoverRule).toContain('border-color: var(--color-status-danger-fg)');
    expect(dangerHoverRule).toContain('background: color-mix(in srgb, var(--color-status-danger-fg) 12%, var(--color-status-danger-bg))');
    expect(ghostHoverRule).toContain('border-color: transparent');
    expect(ghostHoverRule).toContain('box-shadow: none');
    expect(ghostActiveRule).toContain('background: var(--color-surface-selected)');
    expect(compactChipButtonRule).toContain('min-height: 0');
    expect(compactChipButtonRule).toContain('border-radius: var(--radius-pill)');
    expect(compactChipFocusRule).toContain('box-shadow: var(--shadow-focus)');
  });

  it('wires complete motion coverage through shared duration and easing tokens', () => {
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const tokens = readFileSync('src/design-system/tokens/tokens.css', 'utf8');
    const overlayMotion = readFileSync('src/design-system/overlays/motion.ts', 'utf8');
    const presenceHook = readFileSync('src/design-system/overlays/usePresence.ts', 'utf8');
    const modalSource = readFileSync('src/design-system/overlays/Modal.tsx', 'utf8');
    const drawerSource = readFileSync('src/design-system/overlays/Drawer.tsx', 'utf8');
    const rootTokens = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const reducedTokens = cssRule(":root[data-reduce-motion='true']", 'src/design-system/tokens/tokens.css');
    const prefersReducedMotion = cssAtRule('@media (prefers-reduced-motion: reduce)');

    [
      '--motion-duration-instant',
      '--motion-duration-control',
      '--motion-duration-fast',
      '--motion-duration-base',
      '--motion-duration-route',
      '--motion-duration-floating-enter',
      '--motion-duration-floating-exit',
      '--motion-duration-overlay-enter',
      '--motion-duration-overlay-exit',
      '--motion-duration-drawer-enter',
      '--motion-duration-drawer-exit',
      '--motion-duration-overlay',
      '--motion-duration-feedback',
      '--motion-duration-loading',
      '--motion-duration-skeleton',
      '--motion-easing-linear',
      '--motion-easing-standard',
      '--motion-easing-entrance',
      '--motion-easing-exit',
      '--motion-distance-xs',
      '--motion-distance-sm',
      '--motion-distance-route',
      '--motion-distance-toast',
      '--motion-scale-overlay-enter'
    ].forEach((token) => expect(rootTokens).toContain(token));

    [
      '--motion-duration-instant',
      '--motion-duration-control',
      '--motion-duration-fast',
      '--motion-duration-base',
      '--motion-duration-route',
      '--motion-duration-floating-enter',
      '--motion-duration-floating-exit',
      '--motion-duration-overlay-enter',
      '--motion-duration-overlay-exit',
      '--motion-duration-drawer-enter',
      '--motion-duration-drawer-exit',
      '--motion-duration-overlay',
      '--motion-duration-feedback',
      '--motion-duration-loading',
      '--motion-duration-skeleton'
    ].forEach((token) => expect(reducedTokens).toContain(`${token}: 0ms`));

    expect(tokens).toContain('--motion-easing-entrance');
    expect(rootTokens).toContain('--motion-duration-fast: 120ms');
    expect(rootTokens).toContain('--motion-duration-base: 160ms');
    expect(rootTokens).toContain('--motion-duration-control: 90ms');
    expect(rootTokens).toContain('--motion-duration-route: 240ms');
    expect(rootTokens).toContain('--motion-duration-floating-enter: 140ms');
    expect(rootTokens).toContain('--motion-duration-floating-exit: 100ms');
    expect(rootTokens).toContain('--motion-duration-overlay-enter: 160ms');
    expect(rootTokens).toContain('--motion-duration-overlay-exit: 120ms');
    expect(rootTokens).toContain('--motion-duration-drawer-enter: 200ms');
    expect(rootTokens).toContain('--motion-duration-drawer-exit: 160ms');
    expect(rootTokens).toContain('--motion-duration-overlay: var(--motion-duration-overlay-enter)');
    expect(rootTokens).toContain('--motion-duration-feedback: 160ms');
    expect(rootTokens).toContain('--motion-duration-loading: 800ms');
    expect(rootTokens).toContain('--motion-duration-skeleton: 1200ms');
    expect(reducedTokens).toContain('--motion-distance-route: 0px');
    expect(reducedTokens).toContain('--motion-distance-toast: 0px');
    expect(reducedTokens).toContain('--motion-scale-overlay-enter: 1');
    expect(prefersReducedMotion).toContain('--motion-distance-route: 0px');
    expect(prefersReducedMotion).toContain('--motion-distance-toast: 0px');
    expect(prefersReducedMotion).toContain('--motion-scale-overlay-enter: 1');
    expect(tokens).not.toContain('--motion-stagger-step');

    [
      '@keyframes ds-route-enter',
      '@keyframes ds-overlay-backdrop-enter',
      '@keyframes ds-overlay-surface-enter',
      '@keyframes ds-overlay-backdrop-exit',
      '@keyframes ds-overlay-surface-exit',
      '@keyframes ds-feedback-enter',
      '@keyframes ds-progress-indeterminate',
      '@keyframes ds-skeleton',
      '@media (prefers-reduced-motion: reduce)'
    ].forEach((hook) => expect(styles).toContain(hook));

    expect(cssRule('.ds-route-surface')).toContain('animation: ds-route-enter var(--motion-duration-route) var(--motion-easing-entrance)');
    expect(cssRule('.ds-app-content > *')).not.toContain('animation:');
    expect(cssRule('.ds-table tbody tr')).not.toContain('animation:');
    expect(styles).not.toContain('--row-enter-delay');
    expect(cssRule('.ds-modal-backdrop,\n.ds-dialog-backdrop')).toContain('animation: ds-overlay-backdrop-enter var(--motion-duration-overlay-enter) var(--motion-easing-standard)');
    expect(cssRule('.ds-modal,\n.ds-dialog')).toContain('animation: ds-overlay-surface-enter var(--motion-duration-overlay-enter) var(--motion-easing-entrance)');
    expect(cssRule(".ds-modal-backdrop[data-state='closing'],\n.ds-dialog-backdrop[data-state='closing']")).toContain('animation: ds-overlay-backdrop-exit var(--motion-duration-overlay-exit) var(--motion-easing-exit)');
    expect(cssRule(".ds-modal[data-state='closing'],\n.ds-dialog[data-state='closing']")).toContain('animation: ds-overlay-surface-exit var(--motion-duration-overlay-exit) var(--motion-easing-exit)');
    expect(cssRule('.ds-button')).not.toContain('transform');
    expect(cssRule('.ds-skeleton::after')).toContain('animation: ds-skeleton var(--motion-duration-skeleton) var(--motion-easing-linear) infinite');
    expect(cssRule('.ds-progress--indeterminate::after')).toContain('animation: ds-progress-indeterminate var(--motion-duration-skeleton) var(--motion-easing-linear) infinite');
    expect(styles).toContain(":root[data-reduce-motion='true'] .ds-skeleton::after");
    expect(styles).toContain(":root[data-reduce-motion='true'] .ds-progress--indeterminate::after");
    expect(styles).toMatch(
      /:root\[data-reduce-motion='true'\] \.ds-skeleton::after,[\s\S]*?\.ds-progress--indeterminate::after,[\s\S]*?\{\s*animation: none;/
    );
    expect(cssRule('.ds-feedback,\n.ds-feedback-notice,\n.auth-error')).toContain('animation: ds-feedback-enter var(--motion-duration-feedback) var(--motion-easing-entrance)');
    expect(cssRule('.ds-toast')).not.toContain('ds-feedback-enter');
    expect(cssAtRule('@keyframes ds-toast-slide-enter')).toContain('translateX(var(--motion-distance-toast))');
    expect(styles).not.toContain('ds-chart-enter');
    expect(overlayMotion).toContain("export type MotionPreset = 'floating' | 'overlay' | 'drawer' | 'feedback'");
    expect(presenceHook).toContain('MOTION_PRESETS[preset]');
    expect(modalSource).toContain("preset: 'overlay'");
    expect(drawerSource).toContain("preset: 'drawer'");
    expect(styles).toMatch(
      /\.ds-overlay-surface\s*\{[^}]*transition:[^}]*var\(--motion-duration-overlay-exit\)/s
    );

    [
      'src/design-system/styles.css',
      'src/features/product/ProductDetailPage.css',
      'src/features/core/CorePages.css',
      'src/features/profit/ProfitDashboardPage.css'
    ].forEach((filePath) => {
      const css = readFileSync(filePath, 'utf8');
      expect(css).not.toMatch(/\b(?:120|150)ms\s+ease\b/);
      expect(css).not.toContain('var(--duration-fast)');
      expect(css).not.toContain('var(--ease-standard)');
    });
  });

  it('keeps page and overlay transforms compact without table or chart entry animations', () => {
    const modalBackdropRule = cssRule('.ds-modal-backdrop,\n.ds-dialog-backdrop');
    const modalRule = cssRule('.ds-modal');
    const routeEnterKeyframes = cssAtRule('@keyframes ds-route-enter');
    const overlayEnterKeyframes = cssAtRule('@keyframes ds-overlay-surface-enter');
    const overlayExitKeyframes = cssAtRule('@keyframes ds-overlay-surface-exit');
    const tableFilterLayerRule = cssRule('.ds-table-filter-layer');
    const overlaySurfaceRule = cssRule('.ds-overlay-surface--modal');
    const waterfallChartRule = cssRule('.bc-waterfall__chart');

    expect(modalBackdropRule).toContain('display: grid');
    expect(modalBackdropRule).toContain('place-items: center');
    expect(modalRule).not.toContain('position: fixed');
    expect(modalRule).not.toContain('top: 50%');
    expect(modalRule).not.toContain('left: 50%');
    expect(modalRule).not.toContain('translate(-50%, -50%)');
    expect(routeEnterKeyframes).toContain('opacity: 0');
    expect(routeEnterKeyframes).toContain('opacity: 1');
    expect(routeEnterKeyframes).not.toContain('transform:');
    expect(overlayEnterKeyframes).toContain('transform: scale(var(--motion-scale-overlay-enter))');
    expect(overlayExitKeyframes).toContain('transform: scale(var(--motion-scale-overlay-enter))');
    expect(overlaySurfaceRule).toContain('transform: scale(var(--motion-scale-overlay-enter))');
    expect(overlaySurfaceRule).not.toContain('translate(-50%, -50%)');
    expect(overlaySurfaceRule).not.toContain('var(--space-4)');
    expect(cssAtRule('@keyframes ds-item-enter')).toBe('');
    expect(cssAtRule('@keyframes ds-chart-enter')).toBe('');
    expect(tableFilterLayerRule).toContain('z-index: var(--z-tooltip)');
    expect(waterfallChartRule).toContain('min-height: 300px');
  });

  it('keeps shared page chrome spacing compact', () => {
    const appContentRule = cssRule('.ds-app-content');
    const pageHeaderRule = cssRule('.ds-page-header');

    expect(appContentRule).toContain('padding: var(--layout-page-padding-y) var(--layout-page-padding-x)');
    expect(pageHeaderRule).toContain('gap: var(--layout-section-gap)');
    expect(pageHeaderRule).not.toContain('margin-bottom');
    expect(cssRule('.ds-page-header h1')).toContain('font-size: var(--font-size-2xl)');
    expect(cssRule('.ds-page-header__main')).toContain('flex-wrap: wrap');
    expect(cssAtRule('@container app-content (max-width: 1024px)')).toBe('');
    expect(cssAtRule('@container app-content (max-width: 720px)')).toContain('flex-direction: column');
    expect(cssRule('.ds-page-pattern__panel')).toContain('padding: var(--layout-panel-padding)');
    expect(cssAtRule('@media (min-width: 1440px) and (min-aspect-ratio: 4 / 3)')).not.toContain('4vw');
  });

  it('renders DataTable normal and empty states', () => {
    const columns = [
      { key: 'name' as const, title: '名称', type: 'text' as const },
      { key: 'amount' as const, title: '金额', type: 'money' as const },
      { key: 'rawCount' as const, title: '原始数量' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];
    const { container } = render(<DataTable columns={columns} rows={[{ id: '1', name: '报价 A', amount: 69, rawCount: 12, status: '低于底价' }]} rowKey="id" />);
    expect(screen.getByText('报价 A')).toBeInTheDocument();
    expect(screen.getByText('¥69.00')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('低于底价')).toBeInTheDocument();
    expect(container.querySelector('.ds-table')).toHaveAttribute('style', expect.stringContaining('--ds-table-min-width'));
    expect(container.querySelector('th')).toHaveAttribute('data-align', 'center');
    expect(screen.getByText('报价 A').closest('td')).toHaveAttribute('data-align', 'center');
    expect(screen.getByText('¥69.00').closest('td')).toHaveAttribute('data-align', 'right');
    expect(screen.getByText('12').closest('td')).toHaveAttribute('data-align', 'right');

    render(<DataTable columns={columns} rows={[]} rowKey="id" />);
    expect(screen.getByText('暂无数据')).toBeInTheDocument();
  });

  it('makes clickable DataTable rows keyboard activatable while hiding operation columns', () => {
    const onRowClick = vi.fn();
    const onSelect = vi.fn();
    const columns = [
      { key: 'name' as const, title: '名称' },
      {
        key: 'action' as const,
        title: '操作',
        render: () => (
          <button className="ds-button" type="button">
            查看
          </button>
        )
      }
    ];

    render(
      <DataTable
        columns={columns}
        onRowClick={onRowClick}
        rowKey="id"
        rowActivationDescription={(row) => `按 Enter 或空格打开 ${row.name} 操作选单`}
        rowActivationHasPopup="menu"
        rows={[{ id: '1', name: '报价 A', action: '查看' }]}
        selection={{ selectedKeys: [], onChange: onSelect }}
      />
    );

    const row = screen.getByRole('row', { name: /报价 A/ });
    expect(screen.queryByRole('columnheader', { name: '操作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看' })).not.toBeInTheDocument();
    expect(row).toHaveAttribute('aria-description', '按 Enter 或空格打开 报价 A 操作选单');
    expect(row).toHaveAttribute('aria-haspopup', 'menu');
    expect(row).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ id: '1' }));

    fireEvent.keyDown(screen.getByRole('checkbox', { name: '选择 1' }), { key: ' ' });
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  it('dedupes combobox options by trimmed name and lets typed users browse the full list', () => {
    render(
      <Combobox
        ariaLabel="共享组合框"
        onChange={vi.fn()}
        options={[
          { value: '标准规格', label: '标准规格 / STD' },
          { value: ' 标准规格 ', label: '标准规格 / DUP' },
          { value: '抹茶味盒装', label: '抹茶味盒装 / MATCHA' },
          { value: '鹰嘴豆奶箱装', label: '鹰嘴豆奶箱装 / MILK' }
        ]}
        value="抹茶"
      />
    );

    const combobox = screen.getByRole('combobox', { name: '共享组合框' });
    fireEvent.focus(combobox);

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['标准规格', '抹茶味盒装', '鹰嘴豆奶箱装']);
    expect(screen.queryByText('STD')).not.toBeInTheDocument();
    expect(screen.queryByText('DUP')).not.toBeInTheDocument();
  });

  it('keeps duplicate combobox labels when option values are distinct', () => {
    render(
      <Combobox
        ariaLabel="产品选择"
        onChange={vi.fn()}
        options={[
          { value: 'DUP-001', label: '同名产品 / DUP-001' },
          { value: 'DUP-002', label: '同名产品 / DUP-002' }
        ]}
        value=""
      />
    );

    fireEvent.focus(screen.getByRole('combobox', { name: '产品选择' }));

    expect(screen.getByRole('option', { name: '同名产品 / DUP-001' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '同名产品 / DUP-002' })).toBeInTheDocument();
  });

  it('portals combobox options outside clipped modal content', () => {
    const { container } = render(
      <div className="ds-modal__content" data-testid="modal-content" style={{ maxHeight: 80, overflow: 'hidden' }}>
        <Combobox
          ariaLabel="组合产品"
          onChange={vi.fn()}
          options={[
            { value: 'P-001', label: '鹰嘴豆奶 / P-001' },
            { value: 'P-002', label: '黑芝麻丸 / P-002' }
          ]}
          value=""
        />
      </div>
    );

    fireEvent.focus(screen.getByRole('combobox', { name: '组合产品' }));

    const listbox = screen.getByRole('listbox');
    expect(listbox).toHaveClass('ds-combobox__scroll');
    expect(listbox.parentElement).toHaveClass('ds-combobox__list');
    expect(document.body).toContainElement(listbox);
    expect(container.querySelector('.ds-modal__content')).not.toContainElement(listbox);
  });

  it('styles portaled combobox options with visible scroll-edge shadows', () => {
    const lightTokenRule = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const darkTokenRule = cssRule(":root[data-theme='dark']", 'src/design-system/tokens/tokens.css');
    const listRule = cssRule('.ds-combobox__list');
    const scrollRule = cssRule('.ds-combobox__scroll');
    const sharedScrollRule = cssRule('.ds-scrollarea');
    const optionRule = cssRule('.ds-combobox__option');
    const optionActiveRule = cssRule(".ds-combobox__option:hover,\n.ds-combobox__option[data-active='true']");
    const optionSelectedRule = cssRule(".ds-combobox__option[data-selected='true']");
    const normalizedScrollRule = scrollRule.replace(/\s+/g, ' ');

    expect(lightTokenRule).toContain('--color-scroll-edge-shadow: color-mix(in srgb, var(--color-text-primary) 16%, transparent)');
    expect(darkTokenRule).toContain('--color-scroll-edge-shadow: rgba(255, 255, 255, 0.14)');
    expect(listRule).toContain('z-index: var(--z-tooltip)');
    expect(listRule).toContain('border-radius: var(--radius-sm)');
    expect(listRule).toContain('display: flex');
    expect(listRule).toContain('overflow: hidden');
    expect(listRule).toContain('background: var(--color-surface-overlay)');
    expect(listRule).toContain('box-shadow: var(--shadow-lg)');
    expect(scrollRule).toContain('overflow-y: auto');
    expect(scrollRule).toContain('overscroll-behavior: none');
    expect(normalizedScrollRule.match(/linear-gradient/g) ?? []).toHaveLength(0);
    expect(normalizedScrollRule.match(/radial-gradient/g) ?? []).toHaveLength(2);
    expect(normalizedScrollRule).toContain('var(--color-scroll-edge-shadow)');
    expect(scrollRule).toContain('background-repeat: no-repeat');
    expect(scrollRule).toContain('background-size: 100% 16px, 100% 16px');
    expect(scrollRule).toContain('background-attachment: local, local');
    expect(readFileSync('src/design-system/components/Combobox/Component.tsx', 'utf8')).toContain('className="ds-combobox__scroll ds-scrollarea"');
    expect(sharedScrollRule).toContain('scrollbar-width: none');
    expect(optionRule).toContain('background-color: transparent');
    expect(optionActiveRule).toContain('background-color: var(--color-option-hover-bg)');
    expect(optionSelectedRule).toContain('background-color: var(--color-option-current-bg)');
    expect(optionSelectedRule).toContain('box-shadow: none');
    expect(readFileSync('src/design-system/components/Combobox/Component.tsx', 'utf8')).toContain(
      'data-selected={option.value === value || undefined}'
    );
  });

  it('uses the modern editorial-workstation hierarchy and soft selection states', () => {
    const designSystemStyles = readFileSync('src/design-system/styles.css', 'utf8');
    const lightTokenRule = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const darkTokenRule = cssRule(":root[data-theme='dark']", 'src/design-system/tokens/tokens.css');
    const currentNavRule = cssRule(".ds-nav__item[aria-current='page'],\n.ds-nav__page[aria-current='page']");
    const currentNavFocusRule = cssRule(".ds-nav__item[aria-current='page']:focus-visible,\n.ds-nav__page[aria-current='page']:focus-visible");
    const tabsRule = cssRule('.ds-tabs');
    const tabRule = cssRule('.ds-tab');
    const currentTabRule = cssRule(".ds-tab[aria-selected='true']");
    const currentSegmentRule = cssRule(".ds-segmented-control__item[aria-pressed='true']");
    const segmentIndicatorRule = cssRule('.ds-segmented-control__indicator');
    const activeOptionRule = cssRule(".ds-select__option:hover,\n.ds-select__option[data-active='true']");
    const currentOptionRule = cssRule(".ds-select__option[aria-selected='true']");
    const currentRowRule = cssRule(".ds-table tbody tr[data-selected='true']");
    const mobileRule = cssAtRule('@media (max-width: 640px)');

    expect(lightTokenRule).toContain('--color-workspace-bg: #F7F7F8');
    expect(lightTokenRule).toContain('--color-sidebar-bg: #F1F2F4');
    expect(lightTokenRule).toContain('--color-nav-current-bg: #E1E7EF');
    expect(lightTokenRule).toContain('--color-option-current-bg: #EDF2F7');
    expect(lightTokenRule).toContain('--radius-xs: 4px');
    expect(lightTokenRule).toContain('--radius-sm: 6px');
    expect(lightTokenRule).toContain('--radius-md: 8px');
    expect(lightTokenRule).toContain('--radius-lg: 10px');
    expect(lightTokenRule).toContain('--radius-xl: 12px');
    expect(lightTokenRule).toContain('--shadow-card: none');
    expect(darkTokenRule).toContain('--color-nav-current-rail: #A6BED8');
    expect(darkTokenRule).toContain('--color-segmented-current-bg: #383E47');
    expect(cssRule('.ds-app-shell')).toContain('background: var(--color-workspace-bg)');
    expect(cssRule('.ds-sidebar')).toContain('background: var(--color-sidebar-bg)');
    expect(currentNavRule).toContain('background: var(--color-nav-current-bg)');
    expect(currentNavRule).toContain('box-shadow: var(--shadow-nav-current, var(--shadow-sm))');
    expect(currentNavFocusRule).toContain('box-shadow: var(--shadow-focus)');
    expect(tabsRule).toContain('min-width: 0');
    expect(tabsRule).toContain('max-width: 100%');
    expect(tabsRule).toContain('overflow-x: auto');
    expect(tabsRule).toContain('border-radius: var(--radius-md)');
    expect(tabRule).toContain('display: inline-flex');
    expect(tabRule).toContain('align-items: center');
    expect(tabRule).toContain('justify-content: center');
    expect(tabRule).toContain('gap: var(--space-2)');
    expect(tabRule).toContain('flex: 0 0 auto');
    expect(designSystemStyles).not.toContain('.ds-tab::after');
    expect(designSystemStyles).not.toContain(".ds-tab[aria-selected='true']::after");
    expect(currentTabRule).toContain('background: var(--color-surface-selected)');
    expect(currentTabRule).toContain('border-color: transparent');
    expect(currentTabRule).toContain('box-shadow: none');
    expect(segmentIndicatorRule).toContain('background: var(--color-segmented-current-bg)');
    expect(currentSegmentRule).toContain('color: var(--color-segmented-current-fg)');
    expect(activeOptionRule).toContain('background: var(--color-option-hover-bg)');
    expect(currentOptionRule).toContain('background: var(--color-option-current-bg)');
    expect(currentOptionRule).toContain('box-shadow: none');
    expect(currentRowRule).toContain('--table-row-bg: var(--color-row-selected-bg)');
    expect(currentRowRule).not.toContain('box-shadow');
    const selectedCellRule = cssRule(".ds-table tbody tr[data-clickable='true']:focus-visible td");
    expect(cssRule(".ds-table tbody tr[data-clickable='true']:focus-visible")).toContain('outline: none');
    expect(selectedCellRule).toContain('border-bottom-color: var(--table-row-outline-color)');
    expect(selectedCellRule).toContain('inset 0 1px 0 var(--table-row-outline-color)');
    expect(selectedCellRule).toContain('var(--table-cell-frozen-shadow, 0 0 transparent)');
    expect(selectedCellRule).toContain('var(--table-cell-drag-shadow, 0 0 transparent)');
    expect(mobileRule).toContain('.ds-segmented-control');
    expect(mobileRule).toContain('display: inline-grid');
    expect(mobileRule).toContain('width: 100%');
    expect(mobileRule).toContain('text-overflow: ellipsis');
  });

  it('owns split navigation alignment and selection behavior in SectionNav', () => {
    const onChange = vi.fn();
    render(
      <SectionNav
        active="profile"
        ariaLabel="产品维护类型"
        items={[
          { key: 'profile', label: '基础资料', meta: '可编辑', hint: '编码、名称、品牌、分类' },
          { key: 'pricing', label: '价格体系', meta: '自动计算' }
        ]}
        onChange={onChange}
      />
    );

    const current = screen.getByRole('button', { name: '基础资料' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveAttribute('aria-pressed', 'true');
    expect(current).toHaveAttribute('aria-describedby');

    fireEvent.click(screen.getByRole('button', { name: '价格体系' }));
    expect(onChange).toHaveBeenCalledWith('pricing');

    const itemRule = cssRule('.ds-section-nav__item');
    expect(itemRule).toContain('align-items: center');
    expect(itemRule).toContain("grid-template-areas: 'label meta'");
    expect(cssRule('.ds-section-nav__label')).toContain('justify-self: start');
    expect(cssRule('.ds-section-nav__meta')).toContain('justify-self: end');
    expect(cssRule(".ds-section-nav[data-variant='detailed'] .ds-section-nav__item")).toContain("'hint hint'");
  });

  it('keeps secondary control chrome compact, accessible, and responsive', () => {
    const compactContainers = [
      '.ds-table-shell',
      '.ds-table-control-bar',
      '.ds-filter-bar',
      '.ds-tabs'
    ];
    const compactLayers = [
      '.ds-table-quick-search__panel',
      '.ds-table-filter-layer',
      '.ds-table-row-action-menu',
      '.ds-select__list',
      '.ds-combobox__list',
      '.ds-floating-layer',
      '.ds-info-tooltip__content'
    ];
    const disabledControls = [
      '.ds-button:disabled',
      '.ds-segmented-control__item:disabled',
      '.ds-input:disabled,\n.ds-select:disabled',
      ".ds-select__option:disabled,\n.ds-select__option[aria-disabled='true']",
      '.ds-datepicker:disabled',
      ".ds-datepicker__cell[aria-disabled='true'],\n.ds-datepicker__month[aria-disabled='true']",
      '.ds-combobox__toggle:disabled'
    ];
    const mobileTableStyles = cssAtRule('@media (max-width: 640px)');
    const compactHeaderStyles = cssAtRule('@media (max-width: 720px)', 'src/design-system/styles.css', -1);
    const modalChrome = cssRule('.ds-modal__header,\n.ds-modal__footer,\n.ds-dialog__header,\n.ds-dialog__footer');
    const styles = readFileSync('src/design-system/styles.css', 'utf8');

    compactContainers.forEach((selector) => expect(cssRule(selector)).toContain('border-radius: var(--radius-md)'));
    expect(cssRule('.ds-segmented-control')).toContain('border-radius: var(--radius-pill)');
    expect(cssRule('.ds-button')).toContain('border-radius: var(--radius-md)');
    expect(cssRule('.ds-sidebar__account-actions')).not.toContain('border-radius');
    compactLayers.forEach((selector) => expect(cssRule(selector)).toContain('border-radius: var(--radius-sm)'));
    ['.ds-card,\n.ds-kpi-card,\n.ds-panel', '.ds-loading-state'].forEach((selector) =>
      expect(cssRule(selector)).toContain('border-radius: var(--radius-lg)')
    );
    ['.ds-modal', '.ds-dialog', '.ds-overlay-surface--modal'].forEach((selector) => {
      const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(styles).toMatch(new RegExp(`${escapedSelector}\\s*\\{[^}]*border-radius: var\\(--radius-xl\\)`));
    });

    disabledControls.forEach((selector) => {
      const rule = cssRule(selector);
      expect(rule).toContain('color: var(--color-text-disabled)');
      expect(rule).not.toContain('opacity:');
    });
    expect(cssRule('.ds-button:disabled')).toContain('background: var(--color-surface-sunken)');
    expect(cssRule('.ds-button > svg,\n.ds-button__spinner,\n.ds-operation-button__icon,\n.ds-button__icon,\n.ds-button__icon > svg')).toContain('display: block');
    expect(cssRule('.ds-button__icon')).toContain('align-items: center');
    expect(cssRule('.ds-button__icon')).toContain('line-height: 0');
    expect(cssRule('.ds-button')).toContain('justify-content: center');
    expect(cssRule('.ds-button')).toContain('text-align: center');
    expect(cssRule('.ds-page-header__actions')).toContain('justify-content: flex-end');
    expect(cssRule('.ds-page-header__actions')).toContain('flex: 0 0 auto');

    expect(modalChrome).toContain('flex-wrap: wrap');
    expect(modalChrome).toContain('min-width: 0');
    expect(modalChrome).toContain('overflow-wrap: anywhere');
    expect(cssRule('.ds-modal__header > *,\n.ds-modal__footer > *,\n.ds-dialog__header > *,\n.ds-dialog__footer > *')).toContain('min-width: 0');
    expect(cssRule('.ds-modal__footer .ds-button,\n.ds-dialog__footer .ds-button')).toContain('white-space: normal');
    const modalHeaderActions = cssRule('.ds-modal__header > .ds-field,\n.ds-dialog__header > .ds-field');
    expect(modalHeaderActions).toContain('display: inline-flex');
    expect(modalHeaderActions).toContain('width: auto');
    expect(modalHeaderActions).toContain('margin-inline-start: auto');

    expect(mobileTableStyles).toContain('.ds-table-toolbar__actions > .ds-button:last-child:nth-child(odd)');
    expect(mobileTableStyles).toContain('grid-column: 1 / -1');
    expect(compactHeaderStyles).toContain('.ds-page-header__main');
    expect(compactHeaderStyles).toContain('flex-direction: column');
    expect(compactHeaderStyles).toContain('align-items: stretch');
    expect(compactHeaderStyles).toContain('display: grid');
    expect(compactHeaderStyles).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(compactHeaderStyles).toContain('.ds-page-header__main > :first-child');
    expect(compactHeaderStyles).toContain('flex: 0 1 auto');
    expect(cssAtRule('@container app-content (max-width: 720px)')).toContain('flex: 0 1 auto');
    expect(compactHeaderStyles).toContain('.ds-page-header__actions > *');
    expect(compactHeaderStyles).toContain('flex: 0 0 auto');
  });

  it('keeps single-line form controls and aligned form-row companions on one height contract', () => {
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const rootDensityRule = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const compactDensityRule = cssRule(":root[data-density='compact']", 'src/design-system/tokens/tokens.css');
    const comfortableDensityRule = cssRule(":root[data-density='comfortable']", 'src/design-system/tokens/tokens.css');
    const sharedControlRule = cssRule('.ds-input,\n.ds-select,\n.ds-datepicker');
    const datePickerLayoutRule = styles.match(/\n\n\.ds-datepicker\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const refundControlRule = cssRule(
      '.refund-workbench-page input, .refund-workbench-page select, .refund-workbench-page textarea',
      'src/features/sales-ops/RefundWorkbenchPage.css'
    );

    expect(sharedControlRule).toContain('min-height: var(--control-height)');
    expect(sharedControlRule).toContain('border-radius: var(--radius-md)');
    expect(rootDensityRule).toContain('--control-height: 34px');
    expect(compactDensityRule).toContain('--control-height: 34px');
    expect(comfortableDensityRule).toContain('--control-height: var(--space-9)');
    expect(datePickerLayoutRule).not.toContain('min-height:');
    expect(datePickerLayoutRule).not.toContain('border-radius:');
    expect(refundControlRule).toContain('min-height: var(--control-height)');
  });

  it('keeps the D02 page title and table padding aligned with the existing rendered CSS', () => {
    const runtimeTokens = JSON.parse(readFileSync('src/design-system/tokens/tokens.json', 'utf8'));
    const rootTokens = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const titleRule = cssRule('.ds-page-header h1');

    expect(runtimeTokens.typography.role.pageTitle).toEqual({
      fontSize: '22px', fontWeight: 600, lineHeight: 1.2, fontFamily: 'sans'
    });
    expect(titleRule).toContain('font-size: var(--font-size-2xl)');
    expect(titleRule).toContain('font-weight: var(--font-weight-semibold)');
    expect(titleRule).toContain('line-height: var(--line-height-tight)');
    expect(rootTokens).toContain(`--font-size-2xl: ${runtimeTokens.typography.role.pageTitle.fontSize}`);
    expect(rootTokens).toContain(`--font-weight-semibold: ${runtimeTokens.typography.role.pageTitle.fontWeight}`);
    expect(rootTokens).toContain(`--line-height-tight: ${runtimeTokens.typography.role.pageTitle.lineHeight}`);
    for (const [density, padding] of [['comfortable', '14px'], ['standard', '10px'], ['compact', '8px']]) {
      expect(runtimeTokens.tableDensity[density].cellPaddingX).toBe(padding);
      expect(rootTokens).toContain(`--table-density-${density}-cell-padding-x: ${padding}`);
      const selector = density === 'standard'
        ? '.ds-table-density-standard,\n.ds-table-density-default'
        : `.ds-table-density-${density}`;
      expect(cssRule(selector)).toContain(`--table-cell-padding-x: var(--table-density-${density}-cell-padding-x)`);
    }
    expect(cssRule('.ds-table th,\n.ds-table td')).toContain('padding: var(--table-cell-padding-y) var(--table-cell-padding-x)');
  });

  it('keeps the documented and runtime modern-card tokens synchronized', () => {
    const runtimeTokens = JSON.parse(readFileSync('src/design-system/tokens/tokens.json', 'utf8')) as {
      color: {
        brand: Record<string, string>;
        bg: Record<string, string>;
        surface: Record<string, string>;
        overlay: Record<string, string>;
        text: Record<string, string>;
        border: Record<string, string>;
        focus: Record<string, string>;
        workspace: Record<string, string>;
        interaction: Record<string, string>;
        status: Record<string, Record<string, string>>;
        profit: Record<string, string>;
        trend: Record<string, string>;
        chart: { categorical: string[]; primary: string; accent: string; axis: string; gridline: string; label: string; tooltipBg: string; tooltipBorder: string; tooltipShadow: string; tooltipText: string };
      };
      themes: {
        dark: {
          color: {
            brand: Record<string, string>;
            bg: Record<string, string>;
            surface: Record<string, string>;
            overlay: Record<string, string>;
            text: Record<string, string>;
            border: Record<string, string>;
            focus: Record<string, string>;
            workspace: Record<string, string>;
            interaction: Record<string, string>;
            status: Record<string, Record<string, string>>;
            profit: Record<string, string>;
            trend: Record<string, string>;
            chart: { categorical: string[]; primary: string; accent: string; axis: string; gridline: string; label: string; tooltipBg: string; tooltipBorder: string; tooltipShadow: string; tooltipText: string };
          };
          shadow: { xs: string; sm: string; md: string; lg: string; focus: string; role: Record<string, string> };
        };
      };
      radius: {
        xs: string;
        sm: string;
        md: string;
        lg: string;
        xl: string;
        role: { button: string; input: string; card: string; dialog: string; badge: string; tag: string };
      };
      shadow: { role: Record<string, string> };
      tableDensity: { comfortable: { rowHeight: string }; part: { rowSelectedBg: string } };
    };
    const documentedTokens = JSON.parse(readFileSync('../docs/design/tokens.json', 'utf8'));
    const rootTokens = cssRule(':root', 'src/design-system/tokens/tokens.css');
    const darkTokens = cssRule(":root[data-theme='dark']", 'src/design-system/tokens/tokens.css');
    const semanticGroups = ['brand', 'bg', 'surface', 'text', 'border'] as const;
    const themeColorBindings = (color: {
      brand: Record<string, string>;
      bg: Record<string, string>;
      surface: Record<string, string>;
      overlay: Record<string, string>;
      text: Record<string, string>;
      border: Record<string, string>;
      focus: Record<string, string>;
      workspace: Record<string, string>;
      interaction: Record<string, string>;
      status: Record<string, Record<string, string>>;
      profit: Record<string, string>;
      trend: Record<string, string>;
      chart: { categorical: string[]; primary: string; accent: string; axis: string; gridline: string; label: string; tooltipBg: string; tooltipBorder: string; tooltipShadow: string; tooltipText: string };
    }) => [
      ...semanticGroups.flatMap((group) =>
        Object.entries(color[group]).map(([name, value]) => [`--color-${group}-${kebabCase(name)}`, value] as const)
      ),
      ...Object.entries(color.focus).map(([name, value]) => [`--color-focus-${kebabCase(name)}`, value] as const),
      ['--color-overlay-backdrop', color.overlay.backdrop] as const,
      ['--color-scroll-edge-shadow', color.overlay.scrollEdgeShadow] as const,
      ['--color-workspace-bg', color.workspace.background] as const,
      ['--color-sidebar-bg', color.workspace.sidebar] as const,
      ['--color-sidebar-fg', color.workspace.sidebarText] as const,
      ['--color-sidebar-secondary', color.workspace.sidebarSecondary] as const,
      ['--color-sidebar-tertiary', color.workspace.sidebarMuted] as const,
      ['--color-sidebar-border', color.workspace.sidebarBorder] as const,
      ['--color-sidebar-surface', color.workspace.sidebarSurface] as const,
      ...Object.entries(color.interaction)
        .filter(([name]) => /^(nav|tab|segmented|option|row)/.test(name))
        .map(([name, value]) => {
          const cssName = {
            navCurrentText: 'nav-current-fg',
            tabCurrentText: 'tab-current-fg',
            segmentedCurrentText: 'segmented-current-fg',
            optionCurrentText: 'option-current-fg',
            rowSelectedText: 'row-selected-fg'
          }[name] ?? kebabCase(name);
          return [`--color-${cssName}`, value] as const;
        }),
      ...Object.entries(color.status).flatMap(([status, values]) =>
        Object.entries(values).map(([name, value]) => [`--color-status-${status}-${name === 'text' ? 'fg' : name}`, value] as const)
      ),
      ...Object.entries(color.profit).map(([name, value]) => [`--color-value-money-${kebabCase(name)}`, value] as const),
      ...Object.entries(color.trend).map(([name, value]) => [`--color-value-trend-${kebabCase(name)}`, value] as const),
      ...color.chart.categorical.map((value, index) => [`--chart-categorical-${index + 1}`, value] as const),
      ...(['primary', 'accent', 'axis', 'gridline', 'label', 'tooltipBg', 'tooltipBorder', 'tooltipShadow', 'tooltipText'] as const)
        .map((name) => [`--chart-${kebabCase(name)}`, color.chart[name]] as const)
    ];

    expect(documentedTokens).toEqual(runtimeTokens);
    [
      ...themeColorBindings(runtimeTokens.color),
      ['--radius-xs', runtimeTokens.radius.xs],
      ['--radius-sm', runtimeTokens.radius.sm],
      ['--radius-md', runtimeTokens.radius.md],
      ['--radius-lg', runtimeTokens.radius.lg],
      ['--radius-xl', runtimeTokens.radius.xl],
      ['--shadow-card', runtimeTokens.shadow.role.card],
      ['--shadow-card-hover', runtimeTokens.shadow.role.cardHover],
      ['--shadow-sidebar', runtimeTokens.shadow.role.sidebar],
      ['--shadow-nav-current', runtimeTokens.shadow.role.navCurrent],
      ['--table-density-comfortable-row-height', runtimeTokens.tableDensity.comfortable.rowHeight],
      ['--color-row-selected-bg', runtimeTokens.tableDensity.part.rowSelectedBg]
    ].forEach(([name, value]) => expect(rootTokens).toContain(`${name}: ${value}`));
    [
      ...themeColorBindings(runtimeTokens.themes.dark.color),
      ['--shadow-xs', runtimeTokens.themes.dark.shadow.xs],
      ['--shadow-sm', runtimeTokens.themes.dark.shadow.sm],
      ['--shadow-md', runtimeTokens.themes.dark.shadow.md],
      ['--shadow-lg', runtimeTokens.themes.dark.shadow.lg],
      ['--shadow-focus', runtimeTokens.themes.dark.shadow.focus],
      ['--shadow-card', runtimeTokens.themes.dark.shadow.role.card],
      ['--shadow-card-hover', runtimeTokens.themes.dark.shadow.role.cardHover],
      ['--shadow-sidebar', runtimeTokens.themes.dark.shadow.role.sidebar],
      ['--shadow-nav-current', runtimeTokens.themes.dark.shadow.role.navCurrent]
    ].forEach(([name, value]) => expect(darkTokens).toContain(`${name}: ${value}`));
    expect(runtimeTokens.radius.role.button).toBe(runtimeTokens.radius.md);
    expect(runtimeTokens.radius.role.input).toBe(runtimeTokens.radius.md);
    expect(runtimeTokens.radius.role.card).toBe(runtimeTokens.radius.lg);
    expect(runtimeTokens.radius.role.dialog).toBe(runtimeTokens.radius.xl);
    expect(runtimeTokens.radius.role.badge).toBe(runtimeTokens.radius.xs);
    expect(runtimeTokens.radius.role.tag).toBe(runtimeTokens.radius.xs);
  });

  it('keeps the complete light and dark semantic contrast matrix readable', () => {
    const tokens = JSON.parse(readFileSync('src/design-system/tokens/tokens.json', 'utf8')) as {
      color: {
        brand: { primary: string; primaryHover: string; primaryActive: string; onPrimary: string };
        bg: Record<string, string>;
        surface: Record<string, string>;
        text: Record<string, string>;
        workspace: { background: string };
        interaction: Record<string, string>;
        status: Record<string, { text: string; bg: string }>;
        profit: Record<string, string>;
        trend: Record<string, string>;
      };
      themes: {
        dark: {
          color: {
            brand: { primary: string; primaryHover: string; primaryActive: string; onPrimary: string };
            bg: Record<string, string>;
            surface: Record<string, string>;
            text: Record<string, string>;
            workspace: { background: string };
            interaction: Record<string, string>;
            status: Record<string, { text: string; bg: string }>;
            profit: Record<string, string>;
            trend: Record<string, string>;
          };
        };
      };
    };
    const themes = [tokens.color, tokens.themes.dark.color];

    themes.forEach((color) => {
      const readableSurfaces = [
        color.bg.default,
        color.bg.subtle,
        color.surface.card,
        color.surface.subtle,
        color.workspace.background
      ];
      const readableForegrounds = Object.entries(color.text)
        .filter(([name]) => name !== 'disabled' && name !== 'inverse')
        .map(([, value]) => value);

      readableForegrounds.forEach((foreground) => {
        readableSurfaces.forEach((background) => {
          expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
        });
      });

      [...Object.entries(color.profit).filter(([name]) => name !== 'muted').map(([, value]) => value), ...Object.values(color.trend)].forEach(
        (foreground) => expect(contrastRatio(foreground, color.surface.card)).toBeGreaterThanOrEqual(4.5)
      );

      [color.brand.primary, color.brand.primaryHover, color.brand.primaryActive].forEach((background) => {
        expect(contrastRatio(color.brand.onPrimary, background)).toBeGreaterThanOrEqual(4.5);
      });
      expect(contrastRatio(color.text.disabled, color.surface.sunken)).toBeGreaterThanOrEqual(4.5);

      [
        ['selectedText', 'selected'],
        ['navCurrentText', 'navCurrentBg'],
        ['tabCurrentText', 'tabCurrentBg'],
        ['segmentedCurrentText', 'segmentedCurrentBg'],
        ['optionCurrentText', 'optionCurrentBg'],
        ['rowSelectedText', 'rowSelectedBg']
      ].forEach(([foreground, background]) => {
        expect(contrastRatio(color.interaction[foreground], color.interaction[background])).toBeGreaterThanOrEqual(4.5);
      });

      Object.values(color.status).forEach((status) => {
        [status.bg, ...readableSurfaces, color.interaction.rowSelectedBg].forEach((background) => {
          expect(contrastRatio(status.text, background)).toBeGreaterThanOrEqual(4.5);
        });
      });
    });
  });

  it('keeps neutral chrome and sidebar/chart contrast consistent in both themes', () => {
    const source = JSON.parse(readFileSync('src/design-system/tokens/tokens.json', 'utf8'));
    for (const theme of [source, source.themes.dark]) {
      const { color, shadow } = theme;
      for (const foreground of [color.workspace.sidebarText, color.workspace.sidebarSecondary, color.workspace.sidebarMuted]) {
        expect(contrastRatio(foreground, color.workspace.sidebar)).toBeGreaterThanOrEqual(4.5);
      }
      expect(color.chart.primary).toBe(color.brand.primary);
      expect(color.border.focus).toBe(color.brand.primary);
      expect(contrastRatio(color.chart.primary, color.surface.card)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(color.chart.axis, color.surface.card)).toBeGreaterThanOrEqual(3);
      for (const background of [color.surface.card, color.workspace.sidebar, color.interaction.navCurrentBg]) {
        expect(contrastRatio(color.focus.ring, background)).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(color.chart.label, color.surface.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(color.interaction.navCurrentText, color.interaction.navCurrentBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(color.interaction.tabIndicator, color.interaction.tabCurrentBg)).toBeGreaterThanOrEqual(3);
      expect(shadow.role.card).toBe('none');
      expect(shadow.role.navCurrent).toBe('none');
    }
    expect(cssRule('.ds-kpi-card--clickable:hover')).not.toContain('transform:');
  });

  it('does not leave production color variables without a declaration or fallback', () => {
    const tokenCss = readFileSync('src/design-system/tokens/tokens.css', 'utf8');
    const declaredTokens = new Set([...tokenCss.matchAll(/(--color-[\w-]+)\s*:/g)].map((match) => match[1]));
    const locallyDeclaredTokens = new Set(
      productionCssFiles('src').flatMap((filePath) =>
        [...readFileSync(filePath, 'utf8').matchAll(/(--color-[\w-]+)\s*:/g)].map((match) => match[1])
      )
    );
    const unresolved = productionCssFiles('src').flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8');
      return [...source.matchAll(/var\(\s*(--color-[\w-]+)\s*\)/g)]
        .map((match) => match[1])
        .filter((token) => !declaredTokens.has(token) && !locallyDeclaredTokens.has(token))
        .map((token) => `${filePath}: ${token}`);
    });

    expect(unresolved).toEqual([]);
  });

  it('keeps component-list add buttons from stretching under combobox overlays', () => {
    const addButtonRule = cssRule('.core-page__component-list > .ds-button', 'src/features/core/CorePages.css');
    const productAddButtonRule = cssRule('.product-detail__component-list > .ds-button', 'src/features/product/ProductDetailPage.css');

    expect(addButtonRule).toContain('justify-self: start');
    expect(productAddButtonRule).toContain('justify-self: start');
  });

  it('keeps portaled combobox options within cramped viewports when flipping', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(80);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(320);

    try {
      const { container } = render(
        <div className="ds-modal__content" style={{ maxHeight: 80, overflow: 'hidden' }}>
          <Combobox
            ariaLabel="紧凑组合产品"
            onChange={vi.fn()}
            options={Array.from({ length: 12 }, (_, index) => ({ value: `P-${index}`, label: `测试产品 ${index}` }))}
            value=""
          />
        </div>
      );
      const wrap = container.querySelector('.ds-combobox-wrap') as HTMLElement;
      vi.spyOn(wrap, 'getBoundingClientRect').mockReturnValue({
        bottom: 76,
        height: 32,
        left: 12,
        right: 252,
        top: 44,
        width: 240,
        x: 12,
        y: 44,
        toJSON: () => undefined
      });

      fireEvent.focus(screen.getByRole('combobox', { name: '紧凑组合产品' }));

      const listbox = screen.getByRole('listbox');
      const shell = listbox.parentElement as HTMLElement;
      const top = Number.parseFloat(shell.style.top);
      const maxHeight = Number.parseFloat(shell.style.maxHeight);
      expect(top).toBeGreaterThanOrEqual(4);
      expect(top + maxHeight).toBeLessThanOrEqual(80);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('anchors an upward combobox menu using its rendered height instead of its maximum height', async () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(700);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const isList = this.classList.contains('ds-combobox__list');
      const top = isList ? 0 : 560;
      const height = isList ? 120 : 40;
      const left = isList ? 0 : 24;
      return {
        bottom: top + height,
        height,
        left,
        right: left + 240,
        top,
        width: 240,
        x: left,
        y: top,
        toJSON: () => undefined
      };
    });

    try {
      render(
        <Combobox
          ariaLabel="组成产品"
          onChange={() => undefined}
          options={[
            { label: '鹰嘴豆奶', value: 'FZ-RTD-CPD-180G10-001' },
            { label: '鹰嘴豆黑米奶', value: 'FZ-RTD-CPHM-180G4-001' }
          ]}
          value=""
        />
      );

      fireEvent.focus(screen.getByRole('combobox', { name: '组成产品' }));
      const menu = screen.getByRole('listbox').parentElement as HTMLElement;

      await waitFor(() => expect(menu.style.top).toBe('436px'));
    } finally {
      rectSpy.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it('repositions and dismisses portaled combobox options from viewport events', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(640);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(960);
    try {
      const { container } = render(
        <div className="ds-modal__content" style={{ maxHeight: 120, overflow: 'hidden' }}>
          <Combobox ariaLabel="事件组合产品" onChange={vi.fn()} options={[{ value: 'P-1', label: '测试产品' }]} value="" />
        </div>
      );
      const wrap = container.querySelector('.ds-combobox-wrap') as HTMLElement;
      const rectSpy = vi.spyOn(wrap, 'getBoundingClientRect');
      rectSpy.mockReturnValue({
        bottom: 64,
        height: 32,
        left: 20,
        right: 260,
        top: 32,
        width: 240,
        x: 20,
        y: 32,
        toJSON: () => undefined
      });

      fireEvent.focus(screen.getByRole('combobox', { name: '事件组合产品' }));
      const listbox = screen.getByRole('listbox');
      const shell = listbox.parentElement as HTMLElement;
      expect(shell.style.top).toBe('68px');

      rectSpy.mockReturnValue({
        bottom: 96,
        height: 32,
        left: 20,
        right: 260,
        top: 64,
        width: 240,
        x: 20,
        y: 64,
        toJSON: () => undefined
      });
      fireEvent.scroll(window);
      expect(shell.style.top).toBe('100px');

      rectSpy.mockReturnValue({
        bottom: 128,
        height: 32,
        left: 20,
        right: 260,
        top: 96,
        width: 240,
        x: 20,
        y: 96,
        toJSON: () => undefined
      });
      fireEvent.resize(window);
      expect(shell.style.top).toBe('132px');

      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(document.querySelector('.ds-combobox__list')).toHaveAttribute('data-state', 'closing');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('scrolls the active combobox option into view during keyboard navigation', () => {
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;

    try {
      render(
        <Combobox
          ariaLabel="键盘长列表"
          onChange={vi.fn()}
          options={Array.from({ length: 8 }, (_, index) => ({ value: `P-${index}`, label: `测试产品 ${index}` }))}
          value=""
        />
      );

      const combobox = screen.getByRole('combobox', { name: '键盘长列表' });
      fireEvent.focus(combobox);
      fireEvent.keyDown(combobox, { key: 'ArrowDown' });
      fireEvent.keyDown(combobox, { key: 'ArrowDown' });

      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      if (originalScrollIntoView) {
        Element.prototype.scrollIntoView = originalScrollIntoView;
      } else {
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    }
  });

  it('keeps keyboard navigation stable when scrollIntoView is unavailable', () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    delete (Element.prototype as Partial<Element>).scrollIntoView;

    try {
      render(
        <Combobox
          ariaLabel="无滚动 API 组合框"
          onChange={vi.fn()}
          options={Array.from({ length: 4 }, (_, index) => ({ value: `P-${index}`, label: `测试产品 ${index}` }))}
          value=""
        />
      );

      const combobox = screen.getByRole('combobox', { name: '无滚动 API 组合框' });
      fireEvent.focus(combobox);
      expect(() => fireEvent.keyDown(combobox, { key: 'ArrowDown' })).not.toThrow();
      expect(screen.getByRole('option', { name: '测试产品 0' })).toHaveAttribute('data-active', 'true');
      expect(screen.getByRole('option', { name: '测试产品 0' })).toHaveAttribute('aria-selected', 'false');
    } finally {
      if (originalScrollIntoView) {
        Element.prototype.scrollIntoView = originalScrollIntoView;
      }
    }
  });

  it('commits combobox options with keyboard navigation', () => {
    const onChange = vi.fn();
    render(
      <Combobox
        ariaLabel="键盘组合框"
        onChange={onChange}
        options={[
          { value: 'STD', label: '标准规格 / STD' },
          { value: 'MATCHA', label: '抹茶味盒装 / MATCHA' }
        ]}
        value=""
      />
    );

    const combobox = screen.getByRole('combobox', { name: '键盘组合框' });
    fireEvent.focus(combobox);
    fireEvent.keyDown(combobox, { key: 'ArrowDown' });
    fireEvent.keyDown(combobox, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('STD');
  });

  it('renders frozen DataTable columns as sticky cells', () => {
    const columns = [
      { key: 'brand' as const, title: '品牌', width: 120 },
      { frozen: 'left' as const, key: 'name' as const, title: '产品名称', width: 180 },
      { key: 'category' as const, title: '分类', width: 120 }
    ];
    const { container } = render(<DataTable columns={columns} fit="content" rows={[{ id: '1', brand: '谷香', name: '鹰嘴豆奶', category: '饮品' }]} rowKey="id" />);

    const headers = Array.from(container.querySelectorAll('thead th'));
    const productNameHeader = headers.find((header) => header.textContent === '产品名称');
    const brandHeader = headers.find((header) => header.textContent === '品牌');

    expect(productNameHeader).toHaveClass('ds-table__cell--frozen-left');
    expect(productNameHeader).toHaveAttribute('data-frozen', 'left');
    expect(productNameHeader).toHaveStyle({ left: '0px' });
    expect(screen.getByText('鹰嘴豆奶').closest('td')).toHaveClass('ds-table__cell--frozen-left');
    expect(brandHeader).not.toHaveAttribute('data-frozen');
  });

  it('lets users change frozen DataTable columns from the shared header menu', () => {
    const columns = [
      { key: 'brand' as const, title: '品牌', width: 120 },
      { frozen: 'left' as const, key: 'name' as const, title: '产品名称', width: 180 },
      { key: 'category' as const, title: '分类', width: 120 }
    ];
    const { container } = render(
      <DataTable
        columns={columns}
        fit="content"
        rows={[{ id: '1', brand: '谷香', name: '鹰嘴豆奶', category: '饮品' }]}
        rowKey="id"
        toolbar={{ columnToggle: true }}
      />
    );

    expect(screen.queryByRole('button', { name: '设置冻结列' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /列表头更多操作$/ })).toHaveLength(3);
    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left');

    fireEvent.click(screen.getByRole('button', { name: '品牌列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));
    fireEvent.click(screen.getByRole('button', { name: '产品名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '取消固定' }));

    const headers = Array.from(container.querySelectorAll('thead th'));
    const brandHeader = headers.find((header) => header.textContent === '品牌');
    const productNameHeader = headers.find((header) => header.textContent === '产品名称');

    expect(brandHeader).toHaveAttribute('data-frozen', 'left');
    expect(productNameHeader).not.toHaveAttribute('data-frozen');
  });

  it('keeps adjacent frozen columns aligned to their rendered widths', async () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = this.dataset.columnKey === 'status' ? 130 : this.dataset.columnKey === 'code' ? 230 : 160;
      return { bottom: 48, height: 48, left: 0, right: width, top: 0, width, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const originalResizeObserver = globalThis.ResizeObserver;
    class ImmediateResizeObserver implements ResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      disconnect() {}
      observe(target: Element) {
        this.callback([{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry], this);
      }
      unobserve() {}
    }
    globalThis.ResizeObserver = ImmediateResizeObserver;

    try {
      const { container } = render(
        <DataTable
          columns={[
            { key: 'status' as const, title: '状态', type: 'status' as const, width: 120 },
            { key: 'code' as const, title: '货品编号', width: 220 },
            { key: 'name' as const, title: '货品名称', width: 160 }
          ]}
          rowKey="id"
          rows={[{ id: '1', status: '启用', code: 'FZ-HMR-3BOX+1BAG', name: '黑米奶' }]}
          toolbar={{ columnToggle: true }}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: '状态列表头更多操作' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));
      fireEvent.click(screen.getByRole('button', { name: '货品编号列表头更多操作' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));

      const codeHeader = container.querySelector('th[data-column-key="code"]') as HTMLElement;
      await waitFor(() => expect(codeHeader).toHaveStyle({ left: '130px' }));
    } finally {
      rectSpy.mockRestore();
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('keeps operation columns out of the table and freezes the last data column instead', () => {
    const columns = [
      { key: 'name' as const, title: '名称', width: 120 },
      { key: 'amount' as const, title: '金额', width: 120 },
      { key: 'action' as const, title: '操作', width: 120 }
    ];
    const { container } = render(
      <DataTable
        columns={columns}
        fit="content"
        frozenRight={1}
        rows={[{ id: '1', name: '报价 A', amount: 69, action: '查看' }]}
        rowKey="id"
        toolbar={{ columnToggle: true }}
      />
    );

    const actionHeader = Array.from(container.querySelectorAll('thead th')).find((header) => header.textContent === '操作');
    const amountHeader = Array.from(container.querySelectorAll('thead th')).find((header) => header.textContent?.includes('金额'));
    expect(actionHeader).toBeUndefined();
    expect(amountHeader).toHaveAttribute('data-frozen', 'right');

    fireEvent.click(screen.getByRole('button', { name: '金额列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '取消固定' }));

    expect(amountHeader).not.toHaveAttribute('data-frozen');
  });

  it('renders user reference table cells by name with the user code available on hover', () => {
    const columns = [
      { key: 'owner' as const, title: '负责人' },
      { key: 'createdBy' as const, title: '创建人' },
      { key: 'productCode' as const, title: '产品编码' }
    ];

    render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[{ id: '1', owner: 'U-PM-01 / 蔡燕', createdBy: 'U-SA-01 / 王清', productCode: 'BR-RTD-001' }]}
      />
    );

    expect(screen.queryByText('U-PM-01 / 蔡燕')).not.toBeInTheDocument();
    const ownerCell = screen.getByText('蔡燕');
    expect(ownerCell).toHaveAttribute('data-user-code', 'U-PM-01');
    expect(ownerCell).toHaveAttribute('title', 'U-PM-01');
    expect(screen.getByText('王清')).toHaveAttribute('data-user-code', 'U-SA-01');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(ownerCell);

    expect(screen.getByRole('tooltip')).toHaveTextContent('U-PM-01');

    fireEvent.mouseLeave(ownerCell);

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.getByText('BR-RTD-001')).toBeInTheDocument();
  });

  it('uses display names for generated user reference filter labels', () => {
    const columns = [
      { key: 'owner' as const, title: '负责人' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];

    render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', owner: 'U-PM-01 / 蔡燕', status: '启用' },
          { id: '2', owner: 'U-PM-02 / 林正', status: '停用' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '负责人筛选' }));
    openSelectOptions('负责人');

    expect(screen.queryByRole('option', { name: 'U-PM-01 / 蔡燕' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '蔡燕' })).toHaveValue('U-PM-01 / 蔡燕');

    fireEvent.click(screen.getByRole('option', { name: '蔡燕' }));

    expect(screen.getByRole('button', { name: '移除筛选 负责人: 蔡燕' })).toBeInTheDocument();
  });

  it('uses display names for explicit user reference filter labels', () => {
    const columns = [
      { key: 'owner' as const, title: '负责人' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];

    render(
      <DataTable
        columns={columns}
        filters={[{ key: 'ownerFilter', field: 'owner', label: '负责人', options: [{ label: 'U-PM-01 / 蔡燕', value: 'U-PM-01 / 蔡燕' }], type: 'select' }]}
        rowKey="id"
        rows={[{ id: '1', owner: 'U-PM-01 / 蔡燕', status: '启用' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '负责人筛选' }));
    openSelectOptions('负责人');

    expect(screen.queryByRole('option', { name: 'U-PM-01 / 蔡燕' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '蔡燕' })).toHaveValue('U-PM-01 / 蔡燕');

    fireEvent.click(screen.getByRole('option', { name: '蔡燕' }));

    expect(screen.getByRole('button', { name: '移除筛选 负责人: 蔡燕' })).toBeInTheDocument();
  });

  it('applies content-driven preferred widths to auto DataTable columns while preserving alignment rules', () => {
    const columns = [
      { align: 'left' as const, key: 'name' as const, title: '名称', width: 'auto' as const },
      { align: 'right' as const, key: 'amount' as const, title: '金额', type: 'money' as const, width: 120 }
    ];

    const { container } = render(<DataTable columns={columns} fit="content" rows={[{ id: '1', name: '高蛋白海盐花生酱', amount: 69 }]} rowKey="id" />);
    const cols = container.querySelectorAll('col');

    expect(container.querySelector('.ds-table')).toHaveClass('ds-table--fit-content');
    expect(Number.parseInt((cols[0] as HTMLElement).style.width, 10)).toBeGreaterThan(120);
    expect(cols[1]).toHaveAttribute('style', expect.stringContaining('width: 120px'));
    expect(container.querySelectorAll('th')[0]).toHaveAttribute('data-align', 'center');
    expect(container.querySelectorAll('th')[1]).toHaveAttribute('data-align', 'right');
    expect(screen.getByText('高蛋白海盐花生酱').closest('td')).toHaveAttribute('data-align', 'center');
    expect(screen.getByText('¥69.00').closest('td')).toHaveAttribute('data-align', 'right');
  });

  it('automatically gives longer default column content more width', () => {
    const columns = [
      { key: 'status' as const, title: '状态', type: 'status' as const },
      { key: 'name' as const, title: '商品名称' }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[{ id: '1', status: '启用', name: '高蛋白海盐花生酱家庭分享装' }]}
      />
    );

    const cols = container.querySelectorAll('col');
    const statusWidth = Number.parseInt((cols[0] as HTMLElement).style.width, 10);
    const nameWidth = Number.parseInt((cols[1] as HTMLElement).style.width, 10);
    const tableMinWidth = Number.parseInt(
      (container.querySelector('.ds-table') as HTMLElement).style.getPropertyValue('--ds-table-min-width'),
      10
    );

    expect(nameWidth).toBeGreaterThan(statusWidth);
    expect(tableMinWidth).toBe(statusWidth + nameWidth);
  });

  it('recomputes automatic widths from rows that remain visible after filtering', () => {
    const columns = [
      { key: 'name' as const, title: '商品名称' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];
    const { container } = render(
      <DataTable
        columns={columns}
        filters={[{ key: 'status', label: '状态', options: [{ label: '启用', value: '启用' }, { label: '停用', value: '停用' }], type: 'select' }]}
        rowKey="id"
        rows={[
          { id: '1', name: '超长商品名称家庭分享装限定版', status: '停用' },
          { id: '2', name: '黑米奶', status: '启用' }
        ]}
      />
    );
    const nameColumn = container.querySelector('col[data-column-key="name"]') as HTMLElement;
    const initialWidth = Number.parseInt(nameColumn.style.width, 10);

    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '启用');

    expect(Number.parseInt(nameColumn.style.width, 10)).toBeLessThan(initialWidth);
  });

  it('supports keyboard column resizing, frozen offsets, and restoring automatic width', () => {
    const columns = [
      { key: 'name' as const, title: '商品名称', width: 'auto' as const },
      { key: 'owner' as const, title: '负责人', width: 'auto' as const },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];
    const { container } = render(
      <DataTable columns={columns} fit="content" frozenLeft={2} rowKey="id" rows={[{ id: '1', name: '黑米奶', owner: '蔡燕', status: '启用' }]} />
    );
    const nameColumn = container.querySelector('col[data-column-key="name"]') as HTMLElement;
    const ownerHeader = container.querySelector('th[data-column-key="owner"]') as HTMLElement;
    const resizer = screen.getByRole('separator', { name: '调整商品名称列宽' });
    const automaticWidth = Number.parseInt(nameColumn.style.width, 10);

    expect(ownerHeader).toHaveStyle({ left: `${automaticWidth}px` });
    firePointerEvent(resizer, 'pointerdown', 100);
    firePointerEvent(resizer, 'pointermove', 140);
    firePointerEvent(resizer, 'pointerup', 140);

    expect(Number.parseInt(nameColumn.style.width, 10)).toBe(automaticWidth + 40);
    expect(ownerHeader).toHaveStyle({ left: `${automaticWidth + 40}px` });

    fireEvent.doubleClick(resizer);
    expect(Number.parseInt(nameColumn.style.width, 10)).toBe(automaticWidth);
    fireEvent.keyDown(resizer, { key: 'ArrowRight' });

    expect(Number.parseInt(nameColumn.style.width, 10)).toBe(automaticWidth + 8);
    expect(ownerHeader).toHaveStyle({ left: `${automaticWidth + 8}px` });

    fireEvent.doubleClick(resizer);
    expect(Number.parseInt(nameColumn.style.width, 10)).toBe(automaticWidth);
    expect(ownerHeader).toHaveStyle({ left: `${automaticWidth}px` });
  });

  it('keeps code and manual column widths inside the persisted preference bounds', () => {
    render(
      <DataTable
        columns={[
          { key: 'wide' as const, minWidth: 1600, title: '超宽列', width: 2000 },
          { key: 'narrow' as const, maxWidth: 40, title: '窄列', width: 'auto' as const }
        ]}
        rowKey="id"
        rows={[{ id: '1', wide: '宽', narrow: '窄' }]}
      />
    );

    const wideResizer = screen.getByRole('separator', { name: '调整超宽列列宽' });
    const narrowResizer = screen.getByRole('separator', { name: '调整窄列列宽' });
    expect(wideResizer).toHaveAttribute('aria-valuemin', '1200');
    expect(wideResizer).toHaveAttribute('aria-valuemax', '1200');
    expect(wideResizer).toHaveAttribute('aria-valuenow', '1200');
    expect(narrowResizer).toHaveAttribute('aria-valuemin', '48');
    expect(narrowResizer).toHaveAttribute('aria-valuemax', '48');
    expect(narrowResizer).toHaveAttribute('aria-valuenow', '48');
  });

  it('treats explicit DataTable numeric widths as preferred widths instead of content-driven minimums', () => {
    const columns = [
      { key: 'salesUnitId' as const, title: '商品编码', width: 120 },
      { key: 'name' as const, title: '商品名称', width: 120 }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[{ id: '1', salesUnitId: '697499432157878MD-EXTRA-LONG-CONTENT', name: '黑米奶*2箱+花生酱*1瓶+长备注内容' }]}
      />
    );

    const productNameHeader = Array.from(container.querySelectorAll('thead th')).find((header) => header.textContent?.includes('商品名称')) as HTMLElement;
    const cols = container.querySelectorAll('col');
    const tableMinWidth = Number.parseInt(
      (container.querySelector('.ds-table') as HTMLElement).style.getPropertyValue('--ds-table-min-width'),
      10
    );

    expect(cols[0]).toHaveAttribute('style', expect.stringContaining('width: 120px'));
    expect(cols[1]).toHaveAttribute('style', expect.stringContaining('width: 120px'));
    expect(Number.parseInt(productNameHeader.style.minWidth, 10)).toBeLessThanOrEqual(120);
    expect(tableMinWidth).toBeLessThanOrEqual(240);
  });

  it('keeps explicit DataTable preferred widths from shrinking below header tools', () => {
    const columns = [
      { key: 'salesUnitId' as const, sortable: true, title: '商品编码', width: 120 },
      { key: 'name' as const, sortable: true, title: '商品名称', width: 120 }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[{ id: '1', salesUnitId: '697499432157878MD', name: '黑米奶' }]}
        sort={{ field: 'name', direction: 'asc' }}
        toolbar={{ columnToggle: true }}
      />
    );

    const productNameHeader = Array.from(container.querySelectorAll('thead th')).find((header) => header.textContent?.includes('商品名称')) as HTMLElement;
    const tableMinWidth = Number.parseInt(
      (container.querySelector('.ds-table') as HTMLElement).style.getPropertyValue('--ds-table-min-width'),
      10
    );

    expect(Number.parseInt(productNameHeader.style.minWidth, 10)).toBeGreaterThan(120);
    expect(tableMinWidth).toBeGreaterThan(240);
  });

  it('allows DataTable maxWidth to cap explicit preferred widths and content estimates', () => {
    const columns = [
      { key: 'name' as const, maxWidth: 140, title: '商品名称', width: 220 },
      { key: 'note' as const, maxWidth: 150, title: '备注', width: 'auto' as const }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[{ id: '1', name: '高蛋白海盐花生酱家庭分享装', note: '这是一段会明显超过普通文本列宽估算上限的长备注内容' }]}
      />
    );

    const headers = container.querySelectorAll('thead th');
    const cols = container.querySelectorAll('col');

    expect(cols[0]).toHaveAttribute('style', expect.stringContaining('width: 140px'));
    expect(cols[1]).toHaveAttribute('style', expect.stringContaining('width: 150px'));
    expect(headers[0]).toHaveAttribute('style', expect.stringContaining('max-width: 140px'));
    expect(headers[1]).toHaveAttribute('style', expect.stringContaining('max-width: 150px'));
    expect(Number.parseInt((headers[1] as HTMLElement).style.minWidth, 10)).toBeLessThanOrEqual(150);
  });

  it('sorts DataTable rows from sortable headers without page-level wiring', () => {
    const columns = [
      { key: 'name' as const, sortable: true, title: '名称' },
      { key: 'amount' as const, sortable: true, title: '金额', type: 'money' as const }
    ];

    render(
      <DataTable
        columns={columns}
        rows={[
          { id: '2', name: '报价 B', amount: 120 },
          { id: '1', name: '报价 A', amount: 69 }
        ]}
        rowKey="id"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '名称' }));

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('报价 A')).toBeInTheDocument();
    expect(within(rows[1]).getByText('报价 B')).toBeInTheDocument();
  });

  it('filters DataTable rows internally with select, multi-select, and quick search', async () => {
    const columns = [
      { key: 'name' as const, title: '名称' },
      { key: 'channel' as const, title: '渠道' },
      { key: 'status' as const, title: '状态' }
    ];
    const onFilteredRowsChange = vi.fn();

    render(
      <DataTable
        columns={columns}
        filters={[
          {
            key: 'channel',
            label: '渠道',
            options: [
              { label: '抖音', value: '抖音' },
              { label: '天猫', value: '天猫' }
            ],
            type: 'select'
          },
          {
            key: 'status',
            label: '状态',
            options: [
              { label: '已生效', value: '已生效' },
              { label: '待确认', value: '待确认' },
              { label: '已失效', value: '已失效' }
            ],
            type: 'multiSelect'
          }
        ]}
        onFilteredRowsChange={onFilteredRowsChange}
        quickSearch
        rowKey="id"
        rows={[
          { id: '1', name: '报价 A', channel: '抖音', status: '已生效' },
          { id: '2', name: '报价 B', channel: '天猫', status: '已生效' },
          { id: '3', name: '报价 C', channel: '抖音', status: '待确认' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '渠道筛选' }));
    chooseSelectOption('渠道', '抖音');
    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '待确认');
    expect(screen.queryByRole('button', { name: '重置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('表格关键词搜索')).not.toBeInTheDocument();
    const quickSearchButton = screen.getByRole('button', { name: '打开表格搜索' });
    expect(quickSearchButton.closest('.ds-table-toolbar')).toBeInTheDocument();
    expect(quickSearchButton.closest('.ds-table-control-bar')).not.toBeInTheDocument();
    fireEvent.click(quickSearchButton);
    fireEvent.change(screen.getByLabelText('表格关键词搜索'), { target: { value: '报价' } });

    expect(screen.queryByText('报价 A')).not.toBeInTheDocument();
    expect(screen.queryByText('报价 B')).not.toBeInTheDocument();
    expect(screen.getByText('报价 C')).toBeInTheDocument();
    expect(onFilteredRowsChange).toHaveBeenLastCalledWith([{ id: '3', name: '报价 C', channel: '抖音', status: '待确认' }]);
  });

  it('keeps a quick-search-only control inside the record toolbar instead of creating a full-width row', () => {
    const { container } = render(
      <DataTable
        columns={[{ key: 'name', title: '名称' }]}
        quickSearch
        rowKey="id"
        rows={[{ id: '1', name: '仓库 A' }]}
      />
    );

    expect(container.querySelector('.ds-table-control-bar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开表格搜索' }).closest('.ds-table-toolbar')).toBeInTheDocument();
  });

  it('does not render an empty control bar before table filters are used', () => {
    const { container } = render(
      <DataTable
        columns={[{ key: 'name', title: '名称' }]}
        rowKey="id"
        rows={[{ id: '1', name: '样例' }]}
      />
    );

    expect(container.querySelector('.ds-table-control-bar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '名称筛选' })).toBeInTheDocument();
  });

  it('moves DataTable filters into header popovers with active summary chips', () => {
    const columns = [
      { key: 'name' as const, title: '名称' },
      { key: 'channel' as const, title: '渠道' },
      { key: 'status' as const, title: '状态' }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        filters={[
          {
            key: 'status',
            label: '状态',
            options: [
              { label: '已生效', value: 'active' },
              { label: '待确认', value: 'pending' }
            ],
            type: 'select',
            match: (row, value) => row.statusCode === value
          }
        ]}
        quickSearch
        rowKey="id"
        rows={[
          { id: '1', name: '报价 A', channel: '抖音', status: '已生效', statusCode: 'active' },
          { id: '2', name: '报价 B', channel: '天猫', status: '待确认', statusCode: 'pending' }
        ]}
      />
    );

    expect(container.querySelector('.ds-filter-bar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开表格搜索' }));
    fireEvent.change(screen.getByLabelText('表格关键词搜索'), { target: { value: '报价' } });
    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '待确认');

    expect(screen.getByRole('button', { name: '状态筛选，已筛选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除筛选 状态: 待确认' })).toBeInTheDocument();
    expect(screen.queryByText('报价 A')).not.toBeInTheDocument();
    expect(screen.getByText('报价 B')).toBeInTheDocument();
  });

  it('keeps DataTable header filter popovers open when choosing portaled Select options', () => {
    const columns = [
      { key: 'name' as const, title: '名称' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];

    render(
      <DataTable
        columns={columns}
        filters={[
          {
            key: 'status',
            label: '状态',
            options: [
              { label: '启用', value: '启用' },
              { label: '停用', value: '停用' }
            ],
            type: 'select'
          }
        ]}
        rowKey="id"
        rows={[
          { id: '1', name: '启用商品', status: '启用' },
          { id: '2', name: '停用商品', status: '停用' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    const option = screen.getByRole('option', { name: '启用' });

    fireEvent.pointerDown(option);
    expect(screen.getByRole('group', { name: '状态筛选选单' })).toBeInTheDocument();

    fireEvent.click(option);

    expect(screen.getByRole('button', { name: '移除筛选 状态: 启用' })).toBeInTheDocument();
    expect(screen.getByText('启用商品')).toBeInTheDocument();
    expect(screen.queryByText('停用商品')).not.toBeInTheDocument();
  });

  it('closes DataTable header filter popovers when clicking elsewhere in the table', () => {
    render(
      <DataTable
        columns={[
          { key: 'name' as const, title: '名称' },
          { key: 'status' as const, title: '状态' }
        ]}
        filters={[
          {
            key: 'status',
            label: '状态',
            options: [
              { label: '已生效', value: 'active' },
              { label: '待确认', value: 'pending' }
            ],
            type: 'select'
          }
        ]}
        rowKey="id"
        rows={[
          { id: '1', name: '报价 A', status: 'active' },
          { id: '2', name: '报价 B', status: 'pending' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    expect(screen.getByRole('group', { name: '状态筛选选单' })).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByText('报价 A'));

    expect(screen.queryByRole('group', { name: '状态筛选选单' })).not.toBeInTheDocument();
  });

  it('supports multiple DataTable sort keys in priority order', () => {
    const columns = [
      { key: 'name' as const, sortable: true, title: '名称' },
      { key: 'amount' as const, sortable: true, title: '金额', type: 'money' as const }
    ];

    render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', name: '报价 B', amount: 2 },
          { id: '2', name: '报价 A', amount: 2 },
          { id: '3', name: '报价 C', amount: 1 }
        ]}
        sortMode="multiple"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '金额' }));
    fireEvent.click(screen.getByRole('button', { name: '名称' }));

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('报价 C')).toBeInTheDocument();
    expect(within(rows[1]).getByText('报价 A')).toBeInTheDocument();
    expect(within(rows[2]).getByText('报价 B')).toBeInTheDocument();
  });

  it('auto-generates filter controls for every data column and combines multiple filters', () => {
    const columns = [
      { key: 'name' as const, title: '名称' },
      { key: 'owner' as const, title: '负责人' },
      { key: 'status' as const, title: '状态', type: 'status' as const },
      { key: 'action' as const, title: '操作' }
    ];

    render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', name: '报价 A', owner: '蔡燕', status: '启用', action: '查看' },
          { id: '2', name: '报价 B', owner: '蔡燕', status: '停用', action: '查看' },
          { id: '3', name: '报价 C', owner: '王钧宇', status: '启用', action: '查看' }
        ]}
      />
    );

    expect(screen.getByRole('button', { name: '名称筛选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '负责人筛选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '状态筛选' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '操作筛选' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '负责人筛选' }));
    chooseSelectOption('负责人', '蔡燕');
    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '启用');

    expect(screen.getByText('报价 A')).toBeInTheDocument();
    expect(screen.queryByText('报价 B')).not.toBeInTheDocument();
    expect(screen.queryByText('报价 C')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除筛选 负责人: 蔡燕' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除筛选 状态: 启用' })).toBeInTheDocument();
  });

  it('keeps header actions out of short filtered column width', () => {
    const columns = [{ align: 'left' as const, key: 'productNote' as const, sortable: true, title: '备注', width: 'auto' as const }];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', productNote: '正装' }
        ]}
        toolbar={{ columnToggle: true }}
      />
    );

    const noteHeader = container.querySelector('th[data-align="center"]');
    expect(Number.parseInt((noteHeader as HTMLElement).style.minWidth, 10)).toBe(146);
    expect(noteHeader?.querySelector('.ds-table-header-menu-button')).toBeInTheDocument();
    expect(noteHeader?.querySelector('.ds-table-header-actions')).not.toBeInTheDocument();
    expect(cssRule('.ds-table-header-title-row')).toContain('position: relative');
    expect(cssRule('.ds-table-header-title-row')).toContain('display: inline-flex');
    expect(cssRule('.ds-table-header-title-row')).toContain('gap: var(--space-2)');
    expect(cssRule('.ds-table-header-title-row')).toContain('padding-inline: var(--space-2)');
    expect(cssRule('.ds-table-header-actions')).toContain('gap: var(--space-1)');
    expect(cssRule('.ds-table-header-actions')).toContain('opacity: 1');
    expect(cssRule(".ds-table-header-actions[data-has-active-tools='true']")).toContain('opacity: 1');
    expect(cssRule('.ds-table-filter-button')).toContain('border: 1px solid transparent');
    expect(cssRule('.ds-table-filter-button')).toContain('width: var(--space-7)');
    expect(cssRule('.ds-table-freeze-button')).toContain('border: 1px solid transparent');
    expect(cssRule('.ds-table-freeze-button')).toContain('width: var(--space-7)');
    expect(cssRule('.ds-table-filter-button')).not.toContain('margin-left');
  });

  it('reorders multi-sort priority by dragging sort chips', () => {
    const columns = [
      { key: 'category' as const, sortable: true, title: '分类' },
      { key: 'name' as const, sortable: true, title: '名称' }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', category: 'B', name: 'A' },
          { id: '2', category: 'A', name: 'B' },
          { id: '3', category: 'A', name: 'A' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '分类' }));
    fireEvent.click(screen.getByRole('button', { name: '名称' }));

    let rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('AA');
    expect(rows[1]).toHaveTextContent('AB');
    expect(rows[2]).toHaveTextContent('BA');

    const categoryChip = container.querySelector('[data-ds-sort-chip="category"]') as HTMLElement;
    const nameChip = container.querySelector('[data-ds-sort-chip="name"]') as HTMLElement;
    fireEvent.dragStart(nameChip);
    fireEvent.drop(categoryChip);

    expect(screen.getByLabelText('排序优先级 1: 名称升序')).toBeInTheDocument();
    rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('AA');
    expect(rows[1]).toHaveTextContent('BA');
    expect(rows[2]).toHaveTextContent('AB');

    fireEvent.click(screen.getByRole('button', { name: '移除排序 名称升序' }));
    expect(screen.queryByLabelText('排序优先级 1: 名称升序')).not.toBeInTheDocument();
    expect(screen.getByLabelText('排序优先级 1: 分类升序')).toBeInTheDocument();
  });

  it('reorders active filter chips by dragging them', () => {
    const columns = [
      { key: 'owner' as const, title: '负责人' },
      { key: 'status' as const, title: '状态', type: 'status' as const }
    ];

    const { container } = render(
      <DataTable
        columns={columns}
        rowKey="id"
        rows={[
          { id: '1', owner: '蔡燕', status: '启用' },
          { id: '2', owner: '王钧宇', status: '停用' }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '启用');
    fireEvent.click(screen.getByRole('button', { name: '负责人筛选' }));
    chooseSelectOption('负责人', '蔡燕');

    let chips = Array.from(container.querySelectorAll('[data-ds-filter-chip]')) as HTMLElement[];
    expect(chips.map((chip) => chip.textContent?.replace(/\s+/g, ''))).toEqual(['状态:启用', '负责人:蔡燕']);

    fireEvent.dragStart(chips[1]);
    fireEvent.drop(chips[0]);

    chips = Array.from(container.querySelectorAll('[data-ds-filter-chip]')) as HTMLElement[];
    expect(chips.map((chip) => chip.textContent?.replace(/\s+/g, ''))).toEqual(['负责人:蔡燕', '状态:启用']);

    fireEvent.click(screen.getByRole('button', { name: '移除筛选 负责人: 蔡燕' }));
    chips = Array.from(container.querySelectorAll('[data-ds-filter-chip]')) as HTMLElement[];
    expect(chips.map((chip) => chip.textContent?.replace(/\s+/g, ''))).toEqual(['状态:启用']);
  });

  it('honors DataTable export permissions and exports visible rows on click', async () => {
    const onExport = vi.fn();
    const columns = [
      { key: 'name' as const, title: '名称' },
      { key: 'status' as const, title: '状态' }
    ];
    const rows = [
      { id: '1', name: '报价 A', status: '已生效' },
      { id: '2', name: '报价 B', status: '已失效' }
    ];

    setRuntimePermissions([]);
    const { rerender } = render(
      <DataTable
        columns={columns}
        filters={[{ key: 'status', label: '状态', options: [{ label: '已生效', value: '已生效' }], type: 'select' }]}
        quickSearch
        rowKey="id"
        rows={rows}
        toolbar={{ export: { scope: 'quotes', permission: 'export.excel', onExport } }}
      />
    );

    expect(screen.queryByRole('button', { name: '导出' })).not.toBeInTheDocument();

    setRuntimePermissions(['export.excel']);
    rerender(
      <DataTable
        columns={columns}
        filters={[{ key: 'status', label: '状态', options: [{ label: '已生效', value: '已生效' }], type: 'select' }]}
        quickSearch
        rowKey="id"
        rows={rows}
        toolbar={{ export: { scope: 'quotes', permission: 'export.excel', onExport } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    chooseSelectOption('状态', '已生效');
    fireEvent.click(screen.getByRole('button', { name: '导出' }));

    expect(onExport).toHaveBeenCalledWith({
      columns,
      rows: [{ id: '1', name: '报价 A', status: '已生效' }],
      scope: 'quotes'
    });
  });

  it('renders FilterBar, PageHeader, DetailDrawer, and VersionTimeline', () => {
    render(
      <>
        <PageHeader breadcrumbs={[{ label: '产品中心' }]} title="鹰嘴豆奶" code="BR-RTD-CP-BOX-001" status="已上市" locked />
        <FilterBar
          filters={[
            { key: 'channel', label: '渠道', type: 'select', options: [{ label: '抖音', value: 'douyin' }] },
            { key: 'effectiveDateRange', label: '生效日期', type: 'dateRange' }
          ]}
          value={{ channel: 'douyin', effectiveDateRange: { from: '2026-07-01', to: '2026-07-31' } }}
          onChange={() => undefined}
          quickSearch
        />
        <DetailDrawer open title="报价 Q-2026-0481" subtitle="抖音" onClose={() => undefined}>
          弹窗内容
        </DetailDrawer>
        <VersionTimeline
          currentId="v2"
          versions={[
            { id: 'v2', versionNo: 'v2', status: '已生效', effectiveFrom: '2026-05-01', effectiveTo: null },
            { id: 'v1', versionNo: 'v1', status: '已失效', effectiveFrom: '2026-01-01', effectiveTo: '2026-04-30' }
          ]}
        />
      </>
    );

    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('搜索')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '生效日期，当前 2026-07-01 至 2026-07-31' })).toBeInTheDocument();
    expect(screen.getByText('弹窗内容')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();
  });

  it('renders DetailDrawer as a close-button-only adaptive modal', () => {
    const onClose = vi.fn();
    const { container } = render(
      <DetailDrawer open title="用户详情" subtitle="U-FIN-01" width="xl" onClose={onClose}>
        弹窗内容
      </DetailDrawer>
    );

    const dialog = screen.getByRole('dialog');
    const backdrop = document.body.querySelector('.ds-modal-backdrop') as HTMLElement;

    expect(dialog).toHaveClass('ds-modal');
    expect(container.querySelector('.ds-modal-backdrop')).toBeNull();
    expect(backdrop).toContainElement(dialog);
    expect(dialog).not.toHaveClass('ds-drawer');
    expect(container.querySelector('.ds-drawer')).not.toBeInTheDocument();
    expect(container.querySelector('.ds-drawer-backdrop')).not.toBeInTheDocument();
    expect(backdrop).toHaveAttribute('role', 'presentation');

    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByLabelText('关闭'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ports DetailDrawer through the shared overlay lifecycle with focus, Escape, and scroll locking', () => {
    vi.useFakeTimers();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)} type="button">打开详情</button>
          <DetailDrawer onClose={() => setOpen(false)} open={open} title="可访问详情">
            <button type="button">详情操作</button>
          </DetailDrawer>
        </>
      );
    }

    const { container } = render(<Harness />);
    const trigger = screen.getByRole('button', { name: '打开详情' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: '可访问详情' });
    expect(container.querySelector('.ds-modal-backdrop')).toBeNull();
    expect(document.body.querySelector('.ds-modal-backdrop')).toContainElement(dialog);
    expect(document.body.style.overflow).toBe('hidden');
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toHaveAttribute('data-state', 'closing');
    expect(dialog).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('dialog', { name: '可访问详情' })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');
    expect(trigger).toHaveFocus();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole('dialog', { name: '可访问详情' })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
    vi.useRealTimers();
  });

  it('assigns stacked DetailDrawers a shared overlay stack offset', () => {
    render(
      <>
        <DetailDrawer onClose={() => undefined} open title="底层详情">底层</DetailDrawer>
        <DetailDrawer onClose={() => undefined} open title="顶层详情">顶层</DetailDrawer>
      </>
    );

    const backdrops = Array.from(document.body.querySelectorAll<HTMLElement>('[data-overlay-backdrop="true"]'));
    expect(backdrops).toHaveLength(2);
    expect(backdrops[0].style.getPropertyValue('--overlay-stack-offset')).toBe('0');
    expect(backdrops[1].style.getPropertyValue('--overlay-stack-offset')).toBe('40');
  });

  it('renders ConfirmDialog with accessible labelling, focus, and escape cancel', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    render(
      <ConfirmDialog
        confirmText="删除用户"
        description="删除后该用户将从账户目录移除。"
        onCancel={onCancel}
        onConfirm={onConfirm}
        open
        requireTyping="DELETE"
        risk="danger"
        title="删除用户"
      />
    );

    const dialog = screen.getByRole('dialog', { name: '删除用户' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('删除后该用户将从账户目录移除。');
    expect(screen.getByRole('heading', { name: '删除用户' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '删除用户' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('输入 DELETE'), { target: { value: 'DELETE' } });
    fireEvent.click(screen.getByRole('button', { name: '删除用户' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders DetailDrawer workspace layout from the shared modal component', () => {
    render(
      <DetailDrawer layout="workspace" open title="参数管理" subtitle="产品中心" width="xl" onClose={() => undefined}>
        工作区内容
      </DetailDrawer>
    );

    const dialog = screen.getByRole('dialog');
    const content = dialog.querySelector('.ds-modal__content');

    expect(dialog).toHaveClass('ds-modal');
    expect(dialog).toHaveClass('ds-modal--xl');
    expect(dialog).toHaveClass('ds-modal--workspace');
    expect(content).toHaveClass('ds-modal__content--workspace');
  });

  it('moves page header explanations behind an accessible hover trigger', () => {
    const { container } = render(<PageHeader description="这里是标题附近的说明，不应常驻页面正文。" title="经营数据表" />);

    expect(cssRule('.ds-page-header')).not.toContain('margin-bottom');
    expect(container.querySelector('.ds-page-header__description')).not.toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: '页面说明' });
    const tooltip = screen.getByRole('tooltip');

    expect(trigger).toHaveAttribute('aria-describedby', tooltip.id);
    expect(tooltip).toHaveTextContent('这里是标题附近的说明，不应常驻页面正文。');
  });

  it('renders info tooltip copy in a top-layer portal with wrapped typography', () => {
    const { container } = render(<InfoTooltip content="品牌、产品名称、分类、规格、产品编码、备注、成本和建议零售价呈现。" />);
    const trigger = screen.getByRole('button', { name: '说明' });
    const tooltip = screen.getByRole('tooltip');

    expect(container.querySelector('.ds-info-tooltip__content')).not.toBeInTheDocument();
    expect(document.body).toContainElement(tooltip);
    expect(cssRule('.ds-info-tooltip__content')).toContain('overflow-wrap: anywhere');
    expect(cssRule('.ds-info-tooltip__content')).toContain('word-break: break-word');

    expect(tooltip).not.toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseEnter(trigger);
    expect(tooltip).toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseLeave(trigger);
    expect(tooltip).not.toHaveClass('ds-info-tooltip__content--visible');
  });

  it('keeps horizontal overflow on table wrappers instead of the whole app content', () => {
    expect(cssRule('.ds-app-content')).toContain('overflow-x: hidden');
    expect(cssRule('.ds-app-content')).toContain('overflow-y: auto');
    expect(cssRule('.ds-table-shell')).toContain('min-width: 0');
    expect(cssRule('.ds-table-shell')).toContain('max-width: 100%');
    expect(cssRule('.ds-table-shell')).toContain('align-self: start');
    expect(cssRule('.ds-table-wrap')).toContain('overflow-x: auto');
    expect(cssRule('.ds-table-wrap')).toContain('overflow-y: auto');
    expect(cssRule('.ds-table-wrap')).toContain('overscroll-behavior: auto');
    expect(cssRule('.ds-table-wrap')).toContain('max-height: var(--ds-table-max-height, min(62vh, 640px))');
    expect(cssRule('.ds-scrollarea')).toContain('scrollbar-gutter: auto');
    expect(readFileSync('src/design-system/components/DataTable/Component.tsx', 'utf8')).toContain('className="ds-table-wrap ds-scrollarea"');
    expect(cssRule('.ds-table')).toContain('width: max(100%, var(--ds-table-min-width, 100%))');
    expect(cssRule('.ds-table')).toContain('table-layout: auto');
    expect(cssRule('.ds-table--fit-content')).toContain('width: max-content');
    expect(cssRule('.ds-table--fit-content')).toContain('min-width: var(--ds-table-min-width, max-content)');
    expect(cssRule('.ds-table__sort')).toContain('justify-content: center');
    expect(cssRule(':root', 'src/design-system/tokens/tokens.css')).toContain('--table-part-header-font-size: var(--font-size-xs)');
    expect(cssRule(':root', 'src/design-system/tokens/tokens.css')).toContain('--table-part-header-font-weight: var(--font-weight-semibold)');
    expect(cssRule('.ds-table th')).toContain('font-size: var(--table-part-header-font-size)');
    expect(cssRule('.ds-table th')).toContain('font-weight: var(--table-part-header-font-weight)');
    expect(cssRule(':root', 'src/design-system/tokens/tokens.css')).toContain('--table-part-row-stripe-bg: var(--color-surface-sunken)');
    expect(cssRule('.ds-table tbody tr')).toContain('--table-row-bg: var(--color-surface-card)');
    expect(cssRule('.ds-table tbody tr:nth-child(even)')).toContain('--table-row-bg: var(--table-part-row-stripe-bg)');
    expect(cssRule('.ds-table tbody tr:hover')).not.toContain('--table-row-bg: var(--table-part-row-hover-bg)');
    expect(cssRule(".ds-table tbody tr[data-clickable='true']:hover:not([data-selected='true'])")).toContain(
      '--table-row-bg: var(--table-part-row-hover-bg)'
    );
    expect(cssRule('.ds-table .ds-table__cell--frozen')).toContain('background: var(--table-row-bg, var(--color-surface-card))');

    const productSheetRule = cssRule('.product-detail__sheet-shell', 'src/features/product/ProductDetailPage.css');
    expect(productSheetRule).toContain('width: 100%');
    expect(productSheetRule).toContain('max-width: 100%');
    expect(productSheetRule).toContain('max-height: var(--ds-table-max-height, min(62vh, 640px))');
    expect(productSheetRule).toContain('overflow: auto');
    expect(productSheetRule).toContain('overscroll-behavior: auto');
    expect(readFileSync('src/features/product/ProductDetailPage.tsx', 'utf8')).toContain('className="product-detail__sheet-shell ds-scrollarea"');

    const productCss = readFileSync('src/features/product/ProductDetailPage.css', 'utf8');
    expect(productSheetRule).not.toContain('scrollbar-width: none');
    expect(productSheetRule).not.toContain('scrollbar-color: transparent transparent');
    expect(productCss).not.toContain(
      '.product-detail__sheet-shell:hover::-webkit-scrollbar,\n.product-detail__sheet-shell:focus-within::-webkit-scrollbar'
    );
    expect(cssRule('.product-detail__sheet-table th', 'src/features/product/ProductDetailPage.css')).toContain('font-size: var(--table-part-header-font-size)');
    expect(cssRule('.product-detail__sheet-param-row th', 'src/features/product/ProductDetailPage.css')).not.toContain('font-size');
    expect(cssRule('.product-detail__sheet-label-trigger', 'src/features/product/ProductDetailPage.css')).toContain('position: relative');
    expect(cssRule('.product-detail__sheet-header-popover', 'src/features/product/ProductDetailPage.css')).toContain('width: max-content');
    expect(productCss).not.toContain('.product-detail__sheet-header-popover--visible');
    expect(readFileSync('src/features/product/ProductDetailPage.tsx', 'utf8')).toContain('<Popover');
    expect(cssRule('.product-detail__sheet-table tbody tr:nth-child(even)', 'src/features/product/ProductDetailPage.css')).toContain(
      '--product-detail-sheet-row-bg: var(--table-part-row-stripe-bg)'
    );
  });

  it('uses stable design-system scrollbars without sidebar hover reflow', () => {
    const appShellSource = readFileSync('src/design-system/layout/AppShell/Component.tsx', 'utf8');
    const sidebarSource = readFileSync('src/design-system/layout/Sidebar/Component.tsx', 'utf8');
    const confirmDialogSource = readFileSync('src/design-system/components/ConfirmDialog/Component.tsx', 'utf8');
    const detailDrawerSource = readFileSync('src/design-system/components/DetailDrawer/Component.tsx', 'utf8');
    const datePickerSource = readFileSync('src/design-system/primitives/DatePicker/Component.tsx', 'utf8');
    const selectSource = readFileSync('src/design-system/primitives/Select/Component.tsx', 'utf8');
    const modalSource = readFileSync('src/design-system/overlays/Modal.tsx', 'utf8');
    const drawerSource = readFileSync('src/design-system/overlays/Drawer.tsx', 'utf8');
    const tabsSource = readFileSync('src/design-system/components/Tabs/Component.tsx', 'utf8');
    const waterfallSource = readFileSync('src/business-components/ProfitWaterfall/Component.tsx', 'utf8');
    const corePagesSource = readFileSync('src/features/core/CorePages.tsx', 'utf8');
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const scrollAreaRule = cssRule('.ds-scrollarea');
    const scrollAreaScrollbarRule = cssRule('.ds-scrollarea::-webkit-scrollbar');
    const navRule = cssRule('.ds-nav');
    const navHoverRule = cssRule('.ds-nav:hover,\n.ds-nav:focus-within,\n.ds-nav.ds-nav--scrolling');
    const sidebarRule = cssRule('.ds-sidebar');
    const collapsedSidebarRule = cssRule(".ds-sidebar[data-collapsed='true']");
    const collapsedBrandRule = cssRule(".ds-sidebar[data-collapsed='true'] .ds-sidebar__brand");
    const collapsedAccountRule = cssRule(".ds-sidebar[data-collapsed='true'] .ds-sidebar__account");
    const collapsedCollapseRule = cssRule(".ds-sidebar[data-collapsed='true'] .ds-sidebar__collapse");
    const collapsedNavRule = cssRule(".ds-sidebar[data-collapsed='true'] .ds-nav");
    const collapsedNavItemRule = cssRule(".ds-sidebar[data-collapsed='true'] .ds-nav__item");

    expect(appShellSource).toContain('const sidebarMinWidth = 208;');
    expect(appShellSource).toContain('const sidebarDefaultWidth = 220;');
    expect(appShellSource).toContain('const sidebarMaxWidth = 272;');
    expect(appShellSource).toContain('const sidebarCollapsedWidth = 64;');
    expect(sidebarSource).toContain('if (nextWidth < minWidth)');
    expect(sidebarSource).toContain('setPointerCapture');
    expect(sidebarSource).toContain('requestAnimationFrame');
    expect(sidebarSource).toContain("document.body.style.userSelect = 'none'");
    expect(styles).toContain('--sidebar-width: 220px');
    expect(cssRule('.ds-app-shell--collapsed')).toContain('--sidebar-width: 64px');
    expect(cssRule(".ds-app-shell[data-sidebar-resizing='true']")).toContain('transition: none');
    expect(cssRule(".ds-sidebar[data-resizing='true']")).toContain('transition: none');
    expect(sidebarRule).toContain('top: 0');
    expect(sidebarRule).toContain('height: 100dvh');
    expect(sidebarRule).toContain('margin: 0');
    expect(sidebarRule).toContain('border-radius: 0');
    expect(sidebarRule).toContain('box-shadow: none');
    expect(scrollAreaRule).toContain('scrollbar-gutter: auto');
    expect(scrollAreaRule).toContain('scrollbar-width: none');
    expect(scrollAreaScrollbarRule).toContain('width: 0');
    expect(scrollAreaScrollbarRule).toContain('height: 0');
    expect(navRule).toContain('padding-right: var(--space-3)');
    expect(navRule).toContain('scrollbar-gutter: auto');
    expect(navRule).toContain('overscroll-behavior: none');
    expect(collapsedSidebarRule).toContain('justify-items: center');
    expect(collapsedBrandRule).toContain('grid-template-rows: repeat(2, var(--space-8))');
    expect(collapsedBrandRule).toContain('justify-items: center');
    expect(collapsedAccountRule).toContain('display: grid');
    expect(collapsedAccountRule).toContain('justify-items: center');
    expect(collapsedCollapseRule).toContain('position: static');
    expect(collapsedNavRule).toContain('scrollbar-gutter: auto');
    expect(collapsedNavRule).toContain('padding-right: var(--space-3)');
    expect(collapsedNavRule).toContain('justify-items: center');
    expect(collapsedNavItemRule).toContain('width: var(--space-10)');
    expect(collapsedNavItemRule).toContain('place-items: center');
    expect(navRule).not.toContain('scrollbar-width: none');
    expect(navHoverRule).not.toContain('scrollbar-width: thin');
    expect(cssRule('.ds-nav__label')).toContain('white-space: nowrap');
    expect(styles).not.toContain('.ds-nav:hover::-webkit-scrollbar');
    expect(selectSource.match(/ds-select__scroll ds-scrollarea/g) ?? []).toHaveLength(2);
    expect(modalSource).toContain('ds-overlay-surface ds-overlay-surface--modal ds-scrollarea');
    expect(drawerSource).toContain('ds-overlay-surface ds-overlay-surface--drawer ds-scrollarea');
    expect(confirmDialogSource).toContain('className="ds-dialog-backdrop ds-scrollarea"');
    expect(detailDrawerSource).toContain('className={`ds-modal__content ds-scrollarea');
    expect(detailDrawerSource).toContain('className="ds-modal-backdrop ds-scrollarea"');
    expect(datePickerSource).toContain('className="ds-datepicker__panel ds-scrollarea"');
    expect(datePickerSource).toContain('className="ds-datepicker__precision-list ds-scrollarea"');
    expect(tabsSource).toContain('className="ds-tabs ds-scrollarea"');
    expect(waterfallSource).toContain('className="bc-waterfall__chart"');
    expect(waterfallSource).toContain('<EChart');
    expect(corePagesSource).toContain('className="core-page__modal-body ds-scrollarea"');
  });

  it('keeps shared mobile controls at the minimum touch target size', () => {
    const mobileTouchStyles = cssAtRule('@media (max-width: 1024px), (pointer: coarse)');

    expect(mobileTouchStyles).toContain('.ds-button');
    expect(mobileTouchStyles).toContain('.ds-input');
    expect(mobileTouchStyles).toContain('.ds-segmented-control__item');
    expect(mobileTouchStyles).toContain('.ds-info-tooltip__trigger');
    expect(mobileTouchStyles).toContain('.ds-table-quick-search__trigger');
    expect(mobileTouchStyles).toContain('min-height: 44px');
    expect(mobileTouchStyles).toContain('width: 44px');
    expect(mobileTouchStyles).toContain('--control-height: var(--control-touch-height)');
    expect(mobileTouchStyles).toContain('--table-row-height: var(--control-touch-height)');
  });

  it('adapts shared layouts to foldable content panes and viewport segments', () => {
    const appContentRule = cssRule('.ds-app-content');
    const compactPaneStyles = cssAtRule('@container app-content (max-width: 640px)');
    const dualFoldStyles = cssAtRule('@media (horizontal-viewport-segments: 2)');
    const triFoldStyles = cssAtRule('@media (horizontal-viewport-segments: 3)');

    expect(appContentRule).toContain('container-name: app-content');
    expect(appContentRule).toContain('container-type: inline-size');
    expect(compactPaneStyles).toContain('.ds-table-toolbar');
    expect(compactPaneStyles).toContain('.ds-filter-bar__controls');
    expect(dualFoldStyles).toContain('env(viewport-segment-width 0 0)');
    expect(dualFoldStyles).toContain('env(viewport-segment-width 1 0)');
    expect(dualFoldStyles).toContain('.ds-app-content');
    expect(dualFoldStyles).toContain('grid-column: 3');
    expect(triFoldStyles).toContain('env(viewport-segment-width 2 0)');
    expect(triFoldStyles).toContain('.ds-page-header__actions');
    expect(triFoldStyles).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
  });

  it('keeps DataTable chrome spacious and card-aligned around the table body', () => {
    const mobileStyles = cssAtRule('@media (max-width: 640px)');
    const tableStyles = readFileSync('src/design-system/styles.css', 'utf8');

    expect(cssRule('.ds-data-table')).toContain('gap: var(--space-3)');
    expect(cssRule('.ds-table-control-bar')).toContain('padding: var(--space-2) var(--space-3)');
    expect(cssRule('.ds-table-control-bar')).toContain('min-height: calc(var(--control-height) + var(--space-3))');
    expect(cssRule('.ds-table-toolbar')).toContain('padding: var(--space-2) var(--space-4)');
    expect(cssRule('.ds-table-toolbar')).toContain('min-height: calc(var(--control-height) + var(--space-3))');
    expect(mobileStyles).toContain('.ds-table-toolbar');
    expect(mobileStyles).toContain('flex-direction: column');
    expect(mobileStyles).toContain('.ds-table-toolbar__actions');
    expect(mobileStyles).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(mobileStyles).toContain('white-space: normal');
    expect(tableStyles).not.toContain('--row-status-color');
    expect(tableStyles).not.toContain('.ds-table__row-status {');
    const rowActionRule = cssRule('.ds-table-row-action-menu button,\n.ds-table-row-action-menu a');
    expect(rowActionRule).toContain('appearance: none');
    expect(rowActionRule).toContain('border: 0');
    expect(rowActionRule).toContain('background: transparent');
    expect(rowActionRule).toContain('padding: var(--space-2) var(--space-3)');
    expect(rowActionRule).toContain('text-align: left');
    expect(cssRule('.ds-table-row-action-menu .ds-button--danger')).toContain('color: var(--color-status-danger-fg)');
    expect(cssRule(':root', 'src/design-system/tokens/tokens.css')).toContain('--table-density-standard-cell-padding-x: 10px');

    const productTablePanelRule = cssRule('.product-detail__panel:has(.ds-data-table)', 'src/features/product/ProductDetailPage.css');
    expect(productTablePanelRule).toContain('gap: var(--space-3)');
    expect(productTablePanelRule).toContain('padding: var(--space-5)');

    const coreTablePanelRule = cssRule('.core-page__panel:has(.ds-data-table)', 'src/features/core/CorePages.css');
    const coreTableWrapRule = cssRule('.core-page__panel:has(.ds-data-table) .ds-table-wrap', 'src/features/core/CorePages.css');
    expect(coreTablePanelRule).toContain('gap: var(--space-3)');
    expect(coreTableWrapRule).toContain('max-height: var(--ds-table-max-height, calc(100dvh - var(--core-page-table-offset, 240px)))');
    expect(coreTableWrapRule).toContain('overflow: auto');

    const coreComponentRowRule = cssRule('.core-page__component-row', 'src/features/core/CorePages.css');
    const coreComponentChoiceRule = cssRule('.core-page__component-choice', 'src/features/core/CorePages.css');
    const quantityStepperRule = cssRule('.sales-unit-form-controls__quantity-stepper', 'src/business-components/SalesUnitFormControls/styles.css');
    expect(coreComponentRowRule).toContain('grid-template-columns: minmax(220px, 360px) max-content');
    expect(coreComponentRowRule).toContain('justify-content: start');
    expect(coreComponentRowRule).toContain('gap: var(--space-2)');
    expect(coreComponentChoiceRule).toContain('display: inline-flex');
    expect(coreComponentChoiceRule).toContain('gap: var(--space-3)');
    expect(quantityStepperRule).toContain('width: 72px');
    expect(quantityStepperRule).not.toContain('grid-template-columns');
  });

  it('keeps the DataTable column drag grip compact and visibly draggable', () => {
    const dragStyles = readFileSync('src/design-system/components/DataTable/DataTable.css', 'utf8');
    const dragHandleRule = cssRule('.ds-table-column-reorder-handle', 'src/design-system/components/DataTable/DataTable.css');

    expect(dragHandleRule).toContain('cursor: grab');
    expect(dragHandleRule).toContain('width: var(--space-6)');
    expect(dragHandleRule).toContain('height: var(--space-7)');
    expect(dragHandleRule).toContain('opacity: 0');
    expect(dragHandleRule).toContain('pointer-events: none');
    expect(dragStyles).toMatch(/\.ds-table-column-reorder-handle\[data-dragging='true'\]\s*\{[^}]*color: var\(--color-brand-primary\);[^}]*cursor: grabbing;/);
    expect(cssRule(".ds-table-freeze-button")).toContain('opacity: 0');
    expect(cssRule(".ds-table-freeze-button[data-active='true']")).toContain('opacity: 1');
  });

  it('lets the product list table scroll without clipping page-bottom content', () => {
    const pageRule = cssRule('.product-detail--product-list', 'src/features/product/ProductDetailPage.css');
    const panelRule = cssRule('.product-detail__panel--product-list', 'src/features/product/ProductDetailPage.css');
    const tableRule = cssRule('.product-detail__panel--product-list .ds-data-table', 'src/features/product/ProductDetailPage.css');
    const wrapRule = cssRule('.product-detail__panel--product-list .ds-table-wrap', 'src/features/product/ProductDetailPage.css');

    expect(pageRule).toContain('gap: var(--space-4)');
    expect(pageRule).toContain('min-height: calc(100dvh - var(--product-list-viewport-offset, 40px))');
    expect(pageRule).toContain('display: flex');
    expect(pageRule).toContain('flex-direction: column');
    expect(panelRule).not.toContain('flex: 1 1 auto');
    expect(panelRule).toContain('grid-template-rows: auto minmax(0, auto)');
    expect(tableRule).toContain('grid-template-rows: auto minmax(0, 1fr)');
    expect(tableRule).not.toContain('overflow: hidden');
    expect(wrapRule).toContain('max-height: var(--ds-table-max-height, calc(100dvh - var(--product-list-table-offset, 240px)))');
    expect(wrapRule).toContain('min-height: 0');
    expect(wrapRule).toContain('overflow: auto');
  });

  it('keeps product sheet text cells centered and numeric result cells right aligned', () => {
    expect(cssRule('.product-detail__sheet-table th,\n.product-detail__sheet-table td', 'src/features/product/ProductDetailPage.css')).toContain('text-align: center');
    expect(cssRule('.product-detail__sheet-reference-cell', 'src/features/product/ProductDetailPage.css')).toContain('justify-content: center');
    expect(cssRule('.product-detail__sheet-reference-cell--number', 'src/features/product/ProductDetailPage.css')).toContain('justify-content: flex-end');
    const sourceIndicatorRule = cssRule('.product-detail__sheet-source-indicator', 'src/features/product/ProductDetailPage.css');
    expect(sourceIndicatorRule).toContain('min-width: var(--space-5)');
    expect(sourceIndicatorRule).toContain('height: var(--space-5)');
    expect(cssRule('.product-detail__sheet-cell-lock-button', 'src/features/product/ProductDetailPage.css')).toContain('width: var(--space-5)');
  });

  it('keeps feature-owned disabled copy readable and compact layers on their radius roles', () => {
    const productCss = 'src/features/product/ProductDetailPage.css';
    const disabledMaintenanceButton = cssRule('.product-detail__sheet-maintenance-confirm:disabled', productCss);

    expect(disabledMaintenanceButton).toContain('color: var(--color-text-disabled)');
    expect(disabledMaintenanceButton).toContain('background: var(--color-surface-muted)');
    expect(disabledMaintenanceButton).not.toContain('opacity:');
    expect(cssRule('.product-detail__sheet-shell', productCss)).toContain('border-radius: var(--radius-md)');
    expect(cssRule('.product-detail__row-action-menu', productCss)).toContain('border-radius: var(--radius-sm)');
    expect(cssRule('.core-page__row-action-menu', 'src/features/core/CorePages.css')).toContain('border-radius: var(--radius-sm)');
    expect(cssRule('.sales-exception-page__detail dl', 'src/features/sales-ops/SalesExceptionPage.css')).toContain('margin: 0');
  });

  it('keeps workspace modal shell sizing centralized in DetailDrawer styles', () => {
    const modalRule = cssRule('.ds-modal--workspace', 'src/design-system/styles.css');
    const contentRule = cssRule('.ds-modal__content--workspace', 'src/design-system/styles.css');
    const designSystemCss = readFileSync('src/design-system/styles.css', 'utf8');
    const productCss = readFileSync('src/features/product/ProductDetailPage.css', 'utf8');

    expect(modalRule).toContain('width: min(1280px, calc(100vw - var(--space-8)))');
    expect(modalRule).toContain('height: min(82vh, 840px)');
    expect(modalRule).toContain('max-width: calc(100vw - var(--space-8))');
    expect(modalRule).toContain('max-height: calc(100vh - var(--space-8))');
    expect(contentRule).toContain('display: grid');
    expect(contentRule).toContain('align-content: start');
    expect(contentRule).toContain('overflow: hidden');
    expect(contentRule).toContain('padding: var(--space-4)');
    expect(designSystemCss.match(/(^|\n)\s*height: calc\(100vh - var\(--space-4\)\)/g)).toHaveLength(1);
    expect(productCss).not.toContain('body:has(.product-detail__catalog-manager) .ds-modal');
    expect(productCss).not.toContain('body:has(.product-detail__maintenance-editor) .ds-modal');
  });

  it('keeps product catalog parameter management in a stable modal workspace', () => {
    const workspaceRule = cssRule('.product-detail__catalog-workspace', 'src/features/product/ProductDetailPage.css');
    const navItemRule = cssRule('.ds-section-nav__item');
    const navHintRule = cssRule('.ds-section-nav__hint');

    expect(workspaceRule).toContain('grid-template-rows: minmax(164px, auto) minmax(0, 1fr)');
    expect(navItemRule).toContain("grid-template-areas: 'label meta'");
    expect(navItemRule).toContain('align-items: center');
    expect(navItemRule).toContain('min-height: 48px');
    expect(navHintRule).toContain('position: absolute');
    expect(navHintRule).toContain('z-index: var(--z-tooltip)');
    expect(navHintRule).not.toContain('1400');
  });

  it('keeps product detail maintenance dialogs aligned with parameter management sizing', () => {
    const editorRule = cssRule('.product-detail__maintenance-editor', 'src/features/product/ProductDetailPage.css');
    const workspaceRule = cssRule('.product-detail__maintenance-workspace', 'src/features/product/ProductDetailPage.css');
    const navRule = cssRule('.product-detail__maintenance-editor > .product-detail__catalog-nav', 'src/features/product/ProductDetailPage.css');

    expect(editorRule).toContain('grid-template-columns: minmax(172px, 204px) minmax(0, 1fr)');
    expect(editorRule).toContain('height: 100%');
    expect(workspaceRule).toContain('height: 100%');
    expect(workspaceRule).toContain('overflow: hidden');
    expect(navRule).toContain('overflow: auto');
  });

  it('keeps compact core page cards from clipping long copy', () => {
    const cardRule = cssRule('.core-page__template-card', 'src/features/core/CorePages.css');
    const cardValueRule = cssRule('.core-page__template-card .ds-value', 'src/features/core/CorePages.css');
    const detailGridRule = cssRule('.core-page__detail-grid', 'src/features/core/CorePages.css');

    expect(cardRule).toContain('min-width: 0');
    expect(cardRule).toContain('overflow-wrap: anywhere');
    expect(cardValueRule).toContain('white-space: normal');
    expect(detailGridRule).toContain('minmax(0, 1fr)');
  });

  it('centralizes section headings, contextual help, metadata and hug-content actions', () => {
    const { container } = render(
      <SectionHeader
        action={<Button>刷新</Button>}
        description="数据边界说明"
        meta="湖南郴州景发 · 2026-06"
        title="历史导入"
      />
    );

    expect(screen.getByRole('heading', { name: '历史导入' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '历史导入说明' })).toBeInTheDocument();
    expect(screen.getByText('湖南郴州景发 · 2026-06')).toHaveClass('ds-section-header__meta');
    expect(screen.getByRole('button', { name: '刷新' }).closest('.ds-action-group')).toBeInTheDocument();
    expect(container.querySelector('.ds-section-header')).toBeInTheDocument();
    expect(cssRule('.ds-action-group')).toContain('display: inline-flex');
    expect(cssRule('.ds-action-group')).toContain('max-width: 100%');
    expect(cssRule('.ds-section-header')).toContain('flex-wrap: wrap');
  });

  it('lets standalone action groups opt into start alignment without stretching', () => {
    const { container } = render(<ActionGroup align="start"><Button>添加筛选条件</Button></ActionGroup>);
    expect(container.firstChild).toHaveClass('ds-action-group--start');
    expect(cssRule('.ds-action-group--start')).toContain('justify-self: start');
  });
});
