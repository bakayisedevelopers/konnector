export type DashboardRouteTab =
  | 'overview'
  | 'workspaces'
  | 'workspace-details'
  | 'integrations'
  | 'inbox'
  | 'contacts'
  | 'templates'
  | 'api-keys'
  | 'webhooks'
  | 'automations'
  | 'docs'
  | 'billing'
  | 'settings'
  | 'super-admin';

export interface DashboardRoute {
  tab: DashboardRouteTab;
  workspaceId?: string;
}

const PATHS: Record<Exclude<DashboardRouteTab, 'workspace-details'>, string> = {
  overview: '/overview',
  workspaces: '/workspaces',
  integrations: '/integrations',
  inbox: '/messages',
  contacts: '/contacts',
  templates: '/templates',
  'api-keys': '/api-keys',
  webhooks: '/webhooks',
  automations: '/automations',
  docs: '/docs',
  billing: '/billing',
  settings: '/account',
  'super-admin': '/super-admin',
};

const TAB_BY_PATH = new Map(Object.entries(PATHS).map(([tab, path]) => [path, tab as DashboardRouteTab]));

export function parseDashboardRoute(pathname: string): DashboardRoute | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const simpleTab = TAB_BY_PATH.get(normalized);
  if (simpleTab) return { tab: simpleTab };
  const workspaceDetails = normalized.match(/^\/workspaces\/([A-Za-z0-9_-]{1,128})(?:\/(?:details|members))?$/);
  if (workspaceDetails) return { tab: 'workspace-details', workspaceId: workspaceDetails[1] };
  if (normalized === '/team') return { tab: 'workspaces' };
  return null;
}

export function dashboardPath(tab: DashboardRouteTab, workspaceId?: string): string {
  if (tab === 'workspace-details') {
    if (!workspaceId || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) return PATHS.workspaces;
    return `/workspaces/${encodeURIComponent(workspaceId)}/details`;
  }
  return PATHS[tab];
}

export function isDashboardRoute(pathname: string): boolean {
  return parseDashboardRoute(pathname) !== null;
}
