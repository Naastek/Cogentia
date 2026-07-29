import { reservedCenters } from './reservedCenters';

export type VisiblePages = string[] | null | undefined;

export type VisiblePageUser = {
  visiblePages?: VisiblePages;
};

export type VisiblePageRoute = {
  centerId: string;
  pageId: string;
  visibilityPageKey?: string;
};

export const roleManagementPageKey =
  reservedCenters
    .flatMap((center) => (center.pages ?? []).map((page) => ({ centerId: center.id, pageId: page.id, label: page.label })))
    .find((page) => page.centerId === 'system' && page.pageId === 'system-roles') ?? { centerId: 'system', pageId: 'system-roles' };

export function navPageKey(centerId: string, pageId: string) {
  return `${centerId}.${pageId}`;
}

export function isReservedNavPage(centerId: string, pageId: string) {
  return Boolean(reservedCenters.find((center) => center.id === centerId)?.pages?.some((page) => page.id === pageId));
}

export function canUseVisiblePage(route: VisiblePageRoute, visiblePages: VisiblePages, permissions: string[] = []) {
  const effectivePageKey = route.visibilityPageKey ?? navPageKey(route.centerId, route.pageId);
  if (!route.visibilityPageKey && !isReservedNavPage(route.centerId, route.pageId)) {
    return true;
  }
  if (permissions.includes('role.manage') && effectivePageKey === navPageKey(roleManagementPageKey.centerId, roleManagementPageKey.pageId)) {
    return true;
  }
  if (visiblePages == null) {
    return true;
  }
  return visiblePages.some((page) => {
    const normalizedPage = page === 'inventory.sales-shops' ? 'sales.sales-shops' : page;
    return normalizedPage === effectivePageKey ||
      (effectivePageKey === 'inventory.outbound-import' && normalizedPage === 'sales.sales-data-import') ||
      (effectivePageKey === 'inventory.outbound-dashboard' &&
        (normalizedPage === 'inventory.outbound-import' || normalizedPage === 'sales.sales-data-import'));
  });
}
