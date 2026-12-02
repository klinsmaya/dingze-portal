import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import { ServiceProvider } from '@nocobase/service-provider';

import {
  DINGZE_COLLECTIONS,
  DINGZE_COMPOSITES,
  DINGZE_SETTINGS_WORKFLOWS,
} from '../dingze-resources.js';

const NS = 'dingze-portal';

/**
 * Registers Dingze's database collections, business composite resources, workflow settings item,
 * and role-editor workspace placement on `@nocobase/app-plugin-authorization`.
 */
export default class DingzeAuthorizationProvider extends ServiceProvider<Application> {
  public readonly name: string = 'dingze/authorization';

  public override boot(): Promise<void> {
    if (!this.app.container.has(authorizationToken)) return Promise.resolve();
    const authz = this.app.container.resolve(authorizationToken);

    for (const collection of DINGZE_COLLECTIONS) {
      authz.database.collections.add(collection);
    }

    authz.ui.sections.add({
      name: 'dingze',
      title: { key: 'dingze.section.title', ns: NS },
      parent: 'business',
    });

    for (const composite of DINGZE_COMPOSITES) {
      const ref = authz.compositeResources.define(composite.build());
      authz.ui.place(ref, { section: 'dingze' });
    }

    authz.settings.add({
      id: DINGZE_SETTINGS_WORKFLOWS,
      title: { key: 'dingze.settings.workflows.title', ns: NS },
      actions: [
        { name: 'read', title: { key: 'dingze.actions.read', ns: NS } },
        { name: 'manage', title: { key: 'dingze.actions.manage', ns: NS } },
      ],
    });
    authz.ui.sections.add({
      name: 'workflows',
      title: { key: 'dingze.settings.workflows.title', ns: NS },
      parent: 'administration',
    });
    authz.ui.place(
      { type: 'settings', id: DINGZE_SETTINGS_WORKFLOWS },
      { section: 'workflows' },
    );

    return Promise.resolve();
  }
}
