import {
  Activity,
  BookOpenCheck,
  Building2,
  ClipboardList,
  Eye,
  FolderKanban,
  Handshake,
  Home,
  LifeBuoy,
  MessagesSquare,
  Settings2,
  Tent,
  Ticket,
  Users,
  UsersRound,
} from 'lucide-react';
import {
  defineAppRoutes,
  type AppClientRouteContribution,
} from '@nocobase/app-client/plugins';

import personalSettingsRoutes from './pages/me/routes.js';
import databaseExplorerRoutes from './pages/settings/database-explorer/routes.js';
import settingsShellRoutes from './pages/settings/shell-routes.js';
import workflowSettingsRoutes from './pages/settings/workflows/routes.js';

const appRoutes: AppClientRouteContribution = defineAppRoutes([
  {
    // Every signed-in user reaches the landing page. `authz: 'skip'` ensures no
    // permission edit can trap a signed-in user with nowhere to land.
    authz: 'skip',
    auth: 'required',
    componentLoader: () => import('./pages/home/index.js'),
    name: 'home',
    navigation: { title: 'navigation.home', icon: Home, order: 0 },
    path: '/',
  },
  {
    name: 'board',
    path: '/board',
    auth: 'required',
    authz: { resource: { type: 'page', id: 'dingze.board' }, action: 'access' },
    navigation: { title: 'dingze.nav.board', icon: ClipboardList, order: 1 },
    componentLoader: () => import('./pages/board/index.js'),
  },
  {
    name: 'projects',
    path: '/projects',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.projects' },
      action: 'access',
    },
    navigation: { title: 'dingze.nav.projects', icon: FolderKanban, order: 2 },
    componentLoader: () => import('./pages/projects/list.js'),
  },
  {
    name: 'project',
    path: '/projects/:projectId',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.projects' },
      action: 'access',
    },
    componentLoader: () => import('./pages/projects/project-layout.js'),
    children: [
      {
        name: 'project-overview',
        path: 'overview',
        componentLoader: () => import('./pages/projects/overview.js'),
      },
      {
        name: 'project-workspace',
        path: 'workspace',
        componentLoader: () => import('./pages/projects/workspace.js'),
      },
      {
        name: 'project-workspace-artifact',
        path: 'workspace/:code',
        componentLoader: () => import('./pages/projects/workspace.js'),
      },
      {
        name: 'project-materials',
        path: 'materials',
        componentLoader: () => import('./pages/projects/materials.js'),
      },
      {
        name: 'project-results',
        path: 'results',
        componentLoader: () => import('./pages/projects/results.js'),
      },
      {
        name: 'project-artifacts',
        path: 'artifacts',
        componentLoader: () => import('./pages/projects/redirect-results.js'),
      },
      {
        name: 'project-delivery',
        path: 'delivery',
        componentLoader: () => import('./pages/projects/redirect-results.js'),
      },
      {
        name: 'project-expert',
        path: 'expert',
        componentLoader: () => import('./pages/projects/expert.js'),
      },
    ],
  },
  {
    name: 'sample',
    path: '/sample',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.sample' },
      action: 'access',
    },
    navigation: { title: 'dingze.nav.sample', icon: Eye, order: 3 },
    componentLoader: () => import('./pages/sample/index.js'),
  },
  {
    name: 'sample-table',
    path: '/sample/:code',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.sample' },
      action: 'access',
    },
    componentLoader: () => import('./pages/sample/index.js'),
  },
  {
    name: 'my-enterprise',
    path: '/enterprise',
    navigation: { title: 'dingze.nav.enterprise', icon: UsersRound, order: 4 },
    children: [
      {
        name: 'my-enterprise-members',
        path: 'members',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.enterprise' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.enterpriseMembers', icon: Users },
        componentLoader: () => import('./pages/enterprise/members.js'),
      },
      {
        name: 'my-enterprise-consultants',
        path: 'consultants',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.enterprise' },
          action: 'access',
        },
        navigation: {
          title: 'dingze.nav.enterpriseConsultants',
          icon: Handshake,
        },
        componentLoader: () => import('./pages/enterprise/consultants.js'),
      },
      {
        name: 'my-enterprise-invites',
        path: 'invites',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.enterprise' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.enterpriseInvites', icon: Ticket },
        componentLoader: () => import('./pages/enterprise/invites.js'),
      },
    ],
  },
  {
    name: 'expert',
    path: '/expert',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.expert' },
      action: 'access',
    },
    navigation: {
      title: 'dingze.nav.expert',
      icon: MessagesSquare,
      order: 5,
    },
    componentLoader: () => import('./pages/expert/list.js'),
  },
  {
    name: 'expert-detail',
    path: '/expert/:requestId',
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'dingze.expert' },
      action: 'access',
    },
    componentLoader: () => import('./pages/expert/detail.js'),
  },
  {
    name: 'help',
    path: '/help',
    auth: 'required',
    authz: { resource: { type: 'page', id: 'dingze.help' }, action: 'access' },
    navigation: { title: 'dingze.nav.help', icon: LifeBuoy, order: 6 },
    componentLoader: () => import('./pages/help/index.js'),
  },
  {
    name: 'ops',
    path: '/ops',
    navigation: { title: 'dingze.nav.ops', icon: Settings2, order: 10 },
    children: [
      {
        name: 'ops-board',
        path: 'board',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.board' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.opsBoard', icon: Activity },
        componentLoader: () => import('./pages/ops/board.js'),
      },
      {
        name: 'ops-enterprises',
        path: 'enterprises',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.enterprises' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.opsEnterprises', icon: Building2 },
        componentLoader: () => import('./pages/ops/enterprises.js'),
      },
      {
        name: 'ops-enterprise',
        path: 'enterprises/:enterpriseId',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.enterprises' },
          action: 'access',
        },
        componentLoader: () => import('./pages/ops/enterprise-detail.js'),
      },
      {
        name: 'ops-camps',
        path: 'camps',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.camps' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.opsCamps', icon: Tent },
        componentLoader: () => import('./pages/ops/camps.js'),
      },
      {
        name: 'ops-camp',
        path: 'camps/:campId',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.camps' },
          action: 'access',
        },
        componentLoader: () => import('./pages/ops/camp-detail.js'),
      },
      {
        name: 'ops-team',
        path: 'team',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.team' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.opsTeam', icon: UsersRound },
        componentLoader: () => import('./pages/ops/team.js'),
      },
      {
        name: 'ops-methods',
        path: 'methods',
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dingze.ops.methods' },
          action: 'access',
        },
        navigation: { title: 'dingze.nav.opsMethods', icon: BookOpenCheck },
        componentLoader: () => import('./pages/ops/methods.js'),
      },
    ],
  },
  // ── Guest & public onboarding routes ──
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/welcome/index.js'),
    name: 'welcome',
    path: '/welcome',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/trial/index.js'),
    name: 'trial',
    path: '/trial',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/login.js'),
    name: 'login',
    path: '/login',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/register/invite.js'),
    name: 'register',
    path: '/register',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/forgot-password.js'),
    name: 'forgot-password',
    path: '/forgot-password',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/reset-password.js'),
    name: 'reset-password',
    path: '/reset-password',
  },
  {
    auth: 'optional',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/device.js'),
    name: 'device',
    path: '/device',
  },
]);

export function createApplicationRoutes(): readonly AppClientRouteContribution[] {
  return [
    appRoutes,
    settingsShellRoutes,
    personalSettingsRoutes,
    workflowSettingsRoutes,
    databaseExplorerRoutes,
  ];
}

const routes: readonly AppClientRouteContribution[] = createApplicationRoutes();

export default routes;
