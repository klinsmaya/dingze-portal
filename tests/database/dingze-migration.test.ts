// @vitest-environment node
import path from 'node:path';
import type { MigrationSource } from '@nocobase/db';
import { describeMigration } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

const sources: readonly MigrationSource[] = [
  {
    packageName: 'dingze-core-test',
    directory: path.resolve(
      import.meta.dirname,
      '../../database/main/migrations',
    ),
  },
];

describeMigration('202612020001_create_dingze_core', {
  sources,
  up: async ({ connection, expectCollection }) => {
    await expectCollection('dz_enterprises').toExist();
    await expectCollection('dz_enterprise_members').toExist();
    await expectCollection('dz_projects').toExist();
    await expectCollection('dz_artifacts').toExist();
    await expectCollection('dz_artifact_versions').toExist();
    await expectCollection('dz_material_files').toExist();
    await expectCollection('lifecycleTransitions').toExist();
    await expectCollection('lifecycleDefinitionParameters').toExist();

    const now = new Date();
    await connection.query
      .insertInto('dz_enterprises')
      .values({
        name: '迁移验证企业',
        shortName: '迁移企',
        size: 'sme',
        status: 'active',
        selfProjectOff: false,
        allowSelfProject: false,
        trial: false,
        spaceName: 'dz-migtest01',
        createdAt: now,
        updatedAt: now,
      })
      .execute();

    // Unique constraint on spaceName
    await expect(
      connection.query
        .insertInto('dz_enterprises')
        .values({
          name: '重复空间企业',
          shortName: '重复企',
          size: 'sme',
          status: 'active',
          selfProjectOff: false,
          allowSelfProject: false,
          trial: false,
          spaceName: 'dz-migtest01',
          createdAt: now,
          updatedAt: now,
        })
        .execute(),
    ).rejects.toThrow();
  },
  down: async ({ expectCollection }) => {
    await expectCollection('dz_enterprises').not.toExist();
    await expectCollection('dz_artifacts').not.toExist();
    await expectCollection('lifecycleTransitions').not.toExist();
  },
});
