import type { Application } from '@nocobase/app-server/application';
import type { AppRouteContribution } from '@nocobase/app-server/router';

import dingzeRoutes from './dingze.js';
import workflowRoutes from './workflows.js';

const routes: readonly AppRouteContribution<Application>[] = [
  dingzeRoutes,
  workflowRoutes,
];

export default routes;
