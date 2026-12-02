import { asStr } from './types.js';
import type { DatabaseConnection } from '@nocobase/db';

import type { DingzeDeps } from './types.js';

export interface BasicUser {
  readonly id: string;
  readonly name: string;
  readonly username: string;
  readonly email: string | null;
  readonly createdAt: string | null;
}

/** Batch-load user display info from Better Auth's `user` table in one query. */
export async function usersByIds(
  deps: DingzeDeps,
  userIds: readonly (string | null | undefined)[],
  connection?: DatabaseConnection,
): Promise<Map<string, BasicUser>> {
  const unique = [...new Set(userIds.filter((x): x is string => Boolean(x)))];
  const map = new Map<string, BasicUser>();
  if (!unique.length) return map;
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('user')
    .select(['id', 'name', 'username', 'email', 'createdAt'])
    .where('id', 'in', unique)
    .execute();
  for (const r of rows) {
    const id = String(r.id);
    const username = asStr(r.username ?? r.email ?? id);
    const name = asStr(r.name ?? username);
    map.set(id, {
      id,
      name,
      username,
      email: r.email ? asStr(r.email) : null,
      createdAt: r.createdAt
        ? new Date(asStr(r.createdAt)).toISOString()
        : null,
    });
  }
  return map;
}

export function userDisplayName(
  users: Map<string, BasicUser>,
  userId: string | null | undefined,
): string {
  if (!userId) return '';
  const u = users.get(userId);
  return u ? u.name || u.username : '';
}
