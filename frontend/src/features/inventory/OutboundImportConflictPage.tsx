import { AppShell, PageHeader } from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { getRuntimePermissions } from '../../lib/permission';

export function OutboundImportConflictPage({ route }: { route?: RouteDefinition }) {
  return (
    <AppShell
      activeCenter={route?.centerId ?? 'inventory'}
      activePage="outbound-import"
      navModel={appNavCenters}
      permissions={getRuntimePermissions()}
    >
      <PageHeader title="处理导入冲突" />
    </AppShell>
  );
}
