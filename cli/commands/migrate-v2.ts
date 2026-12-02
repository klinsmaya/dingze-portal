import { readFileSync } from 'node:fs';
import path from 'node:path';

import { Command, Args, Flags } from '@oclif/core';
import { createStandaloneServer } from '../../server/standalone.js';
import { dingzeDepsToken } from '../../server/providers/dingze-services.js';
import {
  importSnapshot,
  type Snapshot,
} from '../../server/services/dingze/snapshot.js';

/**
 * CLI command: `pnpm nocobase migrate-v2 <snapshot.json> [--dry-run]`
 *
 * Imports a NocoBase 2 `dingze:exportSnapshot` JSON backup into a clean NocoBase 3 database,
 * automatically converting V2 numeric user IDs to Better Auth string IDs, converting `spaces`
 * into native `dz_enterprise_members` + `dz_accounts`, and uploading embedded file originals.
 */
export default class MigrateV2Command extends Command {
  public static override description =
    'Import a NocoBase 2 Dingze snapshot JSON into a clean NocoBase 3 database';

  public static override args = {
    file: Args.string({
      description: 'Path to the V2 exportSnapshot JSON file',
      required: true,
    }),
  };

  public static override flags = {
    'dry-run': Flags.boolean({
      description: 'Validate snapshot and show row counts without writing',
      default: false,
    }),
  };

  public async run(): Promise<void> {
    const { args, flags } = await this.parse(MigrateV2Command);
    const fullPath = path.resolve(args.file);
    const raw = readFileSync(fullPath, 'utf8');
    const parsed = JSON.parse(raw) as Snapshot | { data?: Snapshot };
    const snapshot =
      'tables' in parsed && parsed.tables
        ? parsed
        : (parsed as { data?: Snapshot }).data;
    if (!snapshot?.tables) {
      this.error('Invalid snapshot JSON: missing "tables" field.');
    }

    const server = await createStandaloneServer();
    try {
      const deps = server.application.container.resolve(dingzeDepsToken);
      const rootRow = await deps.db
        .connection()
        .query.selectFrom('authorizationPermissionSetAssignments')
        .select('subjectId')
        .where('subjectType', '=', 'user')
        .where('permissionSetKey', '=', 'root')
        .executeTakeFirst();
      const rootId = rootRow ? String(rootRow.subjectId) : null;
      if (!rootId) {
        this.error(
          'No root administrator found. Run `pnpm nocobase db apply` first.',
        );
      }

      const result = await importSnapshot(
        deps,
        {
          userId: rootId,
          user: {
            id: rootId,
            name: 'CLI Admin',
            username: 'root',
            email: null,
          },
        },
        { snapshot, dryRun: flags['dry-run'] },
      );

      this.log(JSON.stringify(result, null, 2));
    } finally {
      await server.close();
    }
  }
}
