import {
  authenticationToken,
  userAdministrationServiceToken,
} from '@nocobase/app-plugin-authentication';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { serverFileRepositoryManagerToken } from '@nocobase/app-plugin-file/server';
import { notificationServiceToken } from '@nocobase/app-plugin-notification/server';
import { userManagementServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import { driveManagerToken } from '@nocobase/app-server/drive';
import { loggingToken } from '@nocobase/app-server/logging';
import { databaseManagerToken } from '@nocobase/db';
import {
  createServiceToken,
  ServiceProvider,
  type ServiceToken,
} from '@nocobase/service-provider';

import { MATERIAL_FILE_DISK } from '../services/dingze/materials.js';
import type { DingzeDeps } from '../services/dingze/types.js';
import {
  lifecycleRuntimeToken,
  workflowParameterStoreToken,
} from './lifecycles.js';

export const dingzeDepsToken: ServiceToken<DingzeDeps> =
  createServiceToken<DingzeDeps>('dingze/deps');

export default class DingzeServicesProvider extends ServiceProvider<Application> {
  public readonly name: string = 'dingze/services';

  public override register(): void {
    this.app.container.singleton(dingzeDepsToken, () => {
      const c = this.app.container;
      return {
        db: c.resolve(databaseManagerToken),
        auth: c.resolve(authenticationToken),
        authz: c.resolve(authorizationToken),
        users: c.resolve(userManagementServiceToken),
        userAdmin: c.resolve(userAdministrationServiceToken),
        files: c.has(serverFileRepositoryManagerToken)
          ? c.resolve(serverFileRepositoryManagerToken)
          : undefined,
        drive: c.has(driveManagerToken)
          ? c.resolve(driveManagerToken)
          : undefined,
        notifications: c.has(notificationServiceToken)
          ? c.resolve(notificationServiceToken)
          : undefined,
        lifecycle: c.has(lifecycleRuntimeToken)
          ? c.resolve(lifecycleRuntimeToken)
          : undefined,
        workflowParams: c.has(workflowParameterStoreToken)
          ? c.resolve(workflowParameterStoreToken)
          : undefined,
        logger: c.has(loggingToken)
          ? c.resolve(loggingToken).getLogger('dingze')
          : undefined,
      };
    });
  }

  public override boot(): Promise<void> {
    if (this.app.container.has(serverFileRepositoryManagerToken)) {
      const files = this.app.container.resolve(
        serverFileRepositoryManagerToken,
      );
      files.registerUsage({
        id: 'dingze-materials',
        title: { key: 'dingze.files.materialsUsage', ns: 'dingze-portal' },
        collection: 'dz_material_files',
        connection: 'main',
        disk: { name: MATERIAL_FILE_DISK },
        download: 'authenticated',
      });
    }
    return Promise.resolve();
  }
}
