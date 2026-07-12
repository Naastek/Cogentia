import type { SVGProps } from 'react';

type SidebarIconProps = SVGProps<SVGSVGElement>;

function IconFrame({ children, ...props }: SidebarIconProps) {
  return (
    <svg fill="none" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" {...props}>
      {children}
    </svg>
  );
}

const strokeProps = {
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  strokeWidth: 1.8
} as const;

export function WorkbenchIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="workbench" {...props}>
      <rect height="18" rx="3" width="18" x="3" y="3" {...strokeProps} />
      <path d="M3 9h18" {...strokeProps} />
      <rect className="ds-nav__icon-fill" height="5" rx="1" width="4" x="7" y="13" />
      <path d="M7 18v-5h4v5m3 0v-7h3v7" {...strokeProps} />
    </IconFrame>
  );
}

export function ProductIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="product" {...props}>
      <path className="ds-nav__icon-fill" d="m12 12 7.5-4.2v8.5L12 20.5Z" />
      <path d="m4.5 7.8 7.5 4.2 7.5-4.2M12 12v8.5M5 7.5l7-4 7 4v9l-7 4-7-4Z" {...strokeProps} />
      <path d="m8.5 5.5 7.2 4" {...strokeProps} />
    </IconFrame>
  );
}

export function GoodsIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="goods" {...props}>
      <path className="ds-nav__icon-fill" d="m12 12 3.8-2.2v4.4L12 16.4Zm-6.7 4 3.8-2.2v4.4l-3.8 2.2Zm13.4 0 3.8-2.2v4.4l-3.8 2.2Z" />
      <path d="m8.2 5.1 3.8-2.2 3.8 2.2v4.4L12 11.7 8.2 9.5Zm-6.7 9 3.8-2.2 3.8 2.2v4.4l-3.8 2.2-3.8-2.2Zm13.4 0 3.8-2.2 3.8 2.2v4.4l-3.8 2.2-3.8-2.2Z" {...strokeProps} />
      <path d="M12 11.7v3.1m-3.1 1.5 3.1-1.7 3.1 1.7" {...strokeProps} />
    </IconFrame>
  );
}

export function SalesOperationsIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="sales" {...props}>
      <path className="ds-nav__icon-fill" d="M4 13h16v5.5A2.5 2.5 0 0 1 17.5 21h-11A2.5 2.5 0 0 1 4 18.5Z" />
      <path d="M5 8.5h14l1.5 4.5a2.5 2.5 0 0 1-4.25 1.25A2.5 2.5 0 0 1 12 14.2a2.5 2.5 0 0 1-4.25.05A2.5 2.5 0 0 1 3.5 13Zm-1 5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5.5M7 8.5 8 4h8l1 4.5" {...strokeProps} />
      <path d="M9.5 18h5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </IconFrame>
  );
}

export function InventoryFulfillmentIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="inventory" {...props}>
      <path className="ds-nav__icon-fill" d="M5 3.5h7v6H5Z" />
      <path d="M5 3.5h7v6H5Zm0 0 3.5 2L12 3.5M8.5 5.5v4" {...strokeProps} />
      <path d="M4 12.5a6 6 0 0 0 6 6h8" {...strokeProps} />
      <path d="m16 16.5 2 2-2 2" {...strokeProps} />
      <circle cx="4" cy="12.5" r="1.5" {...strokeProps} />
    </IconFrame>
  );
}

export function SystemManagementIcon(props: SidebarIconProps) {
  return (
    <IconFrame data-sidebar-icon="system" {...props}>
      <path className="ds-nav__icon-fill" d="M12 3.2 19 6v5.4c0 4.5-2.6 7.5-7 9.6Z" />
      <path d="M12 3.2 5 6v5.4c0 4.5 2.6 7.5 7 9.6 4.4-2.1 7-5.1 7-9.6V6Z" {...strokeProps} />
      <path d="M8.5 10h7M8.5 14h7" {...strokeProps} />
      <circle cx="11" cy="10" fill="var(--color-surface-card)" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="14" cy="14" fill="var(--color-surface-card)" r="1.5" stroke="currentColor" strokeWidth="1.5" />
    </IconFrame>
  );
}
