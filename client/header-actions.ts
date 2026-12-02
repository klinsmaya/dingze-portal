import {
  defineHeaderActionOverrides,
  defineHeaderActions,
  type AppClientHeaderActionDefinition,
  type AppClientHeaderActionOverride,
} from '@nocobase/app-client/plugins';

import { NotificationBell } from '#components/dingze/notification-bell';

/**
 * Application header actions left of the user menu: Dingze structured project notification bell.
 */
export const headerActions: readonly AppClientHeaderActionDefinition[] =
  defineHeaderActions([
    {
      name: 'dingze-notifications',
      order: 10,
      auth: 'required',
      component: NotificationBell,
    },
  ]);

export const headerActionOverrides: readonly AppClientHeaderActionOverride[] =
  defineHeaderActionOverrides([]);
