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
  strokeWidth: 1.75
} as const;

export function WorkbenchIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><rect height="17" rx="2.5" width="18" x="3" y="3.5" {...strokeProps} /><path d="M7 16v-3m5 3V9m5 7v-5M6.5 7.5h11" {...strokeProps} /></IconFrame>;
}

export function ProductIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12.1v8.2M5 7.5l7-4 7 4v9l-7 4-7-4Z" {...strokeProps} /><path d="m8.5 5.5 7 4" {...strokeProps} /></IconFrame>;
}

export function GoodsIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><rect height="7" rx="1.5" width="7" x="3" y="3" {...strokeProps} /><rect height="7" rx="1.5" width="7" x="14" y="3" {...strokeProps} /><rect height="7" rx="1.5" width="7" x="3" y="14" {...strokeProps} /><rect height="7" rx="1.5" width="7" x="14" y="14" {...strokeProps} /></IconFrame>;
}

export function SourcesIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><circle cx="12" cy="12" r="8.5" {...strokeProps} /><circle cx="12" cy="12" r="4.5" {...strokeProps} /><path d="m12 12 6-6m-2.5 0H18v2.5" {...strokeProps} /></IconFrame>;
}

export function SalesOperationsIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M5 9h14l1.3 4a2.4 2.4 0 0 1-4.1 1.2 2.4 2.4 0 0 1-4.2 0 2.4 2.4 0 0 1-4.2 0A2.4 2.4 0 0 1 3.7 13L5 9Z" {...strokeProps} /><path d="M5 14v5.5h14V14M7 9l1-4.5h8L17 9m-6.5 7.5h3" {...strokeProps} /></IconFrame>;
}

export function InventoryFulfillmentIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M3.5 6.5h11v10h-11zM14.5 10h3l3 3v3.5h-6z" {...strokeProps} /><circle cx="7" cy="18.5" r="1.5" {...strokeProps} /><circle cx="17.5" cy="18.5" r="1.5" {...strokeProps} /><path d="M5.5 10h6" {...strokeProps} /></IconFrame>;
}

export function PerformanceIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M4 19.5h16M6 16v-4m6 4V5m6 11V9" {...strokeProps} /><path d="m5.5 8.5 5-3 4 2 4-3" {...strokeProps} /></IconFrame>;
}

export function ProfitIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><circle cx="12" cy="12" r="9" {...strokeProps} /><path d="M15.5 8.5h-5a2 2 0 0 0 0 4h3a2 2 0 0 1 0 4h-5M12 6.5v2m0 8v2" {...strokeProps} /></IconFrame>;
}

export function IntegrationIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M8.5 8.5 6 6m9.5 9.5L18 18M15.5 8.5 18 6M8.5 15.5 6 18" {...strokeProps} /><circle cx="12" cy="12" r="4.5" {...strokeProps} /><circle cx="5" cy="5" r="1.5" {...strokeProps} /><circle cx="19" cy="5" r="1.5" {...strokeProps} /><circle cx="5" cy="19" r="1.5" {...strokeProps} /><circle cx="19" cy="19" r="1.5" {...strokeProps} /></IconFrame>;
}

export function MonthCloseIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><rect height="17" rx="2.5" width="18" x="3" y="4" {...strokeProps} /><path d="M7 2.5v3M17 2.5v3M3 8.5h18m-13.5 5 3 3 6-6" {...strokeProps} /></IconFrame>;
}

export function SystemManagementIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M12 3.2 5 6v5.4c0 4.5 2.6 7.5 7 9.6 4.4-2.1 7-5.1 7-9.6V6Z" {...strokeProps} /><path d="M8.5 10h7m-7 4h7" {...strokeProps} /><circle cx="11" cy="10" fill="currentColor" r="1.2" /><circle cx="14" cy="14" fill="currentColor" r="1.2" /></IconFrame>;
}

export function AccountIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><circle cx="12" cy="8" r="3.5" {...strokeProps} /><path d="M5.5 20c.6-4 2.8-6 6.5-6s5.9 2 6.5 6" {...strokeProps} /></IconFrame>;
}

export function SwitchAccountIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M7 7h11l-2.5-2.5M17 17H6l2.5 2.5" {...strokeProps} /><path d="m18 7-2.5 2.5M6 17l2.5-2.5" {...strokeProps} /></IconFrame>;
}

export function LogoutIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><path d="M10 4H5v16h5m5-4 4-4-4-4m4 4H9" {...strokeProps} /></IconFrame>;
}

export function CollapseSidebarIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><rect height="17" rx="2.5" width="18" x="3" y="3.5" {...strokeProps} /><path d="M8.5 4v16M15 9l-3 3 3 3" {...strokeProps} /></IconFrame>;
}

export function ExpandSidebarIcon(props: SidebarIconProps) {
  return <IconFrame {...props}><rect height="17" rx="2.5" width="18" x="3" y="3.5" {...strokeProps} /><path d="M8.5 4v16m3.5-11 3 3-3 3" {...strokeProps} /></IconFrame>;
}
