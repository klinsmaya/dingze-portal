import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import zhCN from '../../client/locales/zh-CN.js';
import HomePage from '../../client/pages/home/index.js';

const mockRoles = vi.hoisted(() => ({ roles: ['dz_ent_admin'] }));
const mockUser = vi.hoisted(() => ({
  id: 'u1',
  name: '陈志强',
  username: 'lead',
  email: 'lead@example.test',
  isLoading: false,
}));

vi.mock('#lib/dingze/system-roles', () => ({
  useSystemRoles: () => ({ roles: mockRoles.roles, isPending: false }),
}));

vi.mock('#lib/dingze/account-api', () => ({
  useCurrentUser: () => mockUser,
}));

vi.mock('#lib/dingze/queries', () => ({
  useMyProjects: () => ({ data: [], isLoading: false }),
}));

function renderHome() {
  return renderWithApp(<HomePage />, {
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: zhCN },
    locale: 'zh-CN',
  });
}

describe('Dingze home page', () => {
  it('welcomes an enterprise admin with enterprise quick actions and roadmap', async () => {
    mockRoles.roles = ['dz_ent_admin'];
    await renderHome();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /陈志强，欢迎回到定三责工作台/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /进入我的项目/ }),
    ).toHaveAttribute('href', '/projects');
    expect(screen.getByText('定三责实施路线')).toBeVisible();
  });

  it('shows ops and consulting shortcuts for ops/root administrators', async () => {
    mockRoles.roles = ['root'];
    await renderHome();

    expect(
      screen.getByRole('button', { name: /进入运营看板/ }),
    ).toHaveAttribute('href', '/ops/board');
    expect(screen.getByRole('button', { name: /企业与开通/ })).toHaveAttribute(
      'href',
      '/ops/enterprises',
    );
  });

  it('keeps en-US and zh-CN application titles defined', () => {
    expect(enUS.app.title).toBeTruthy();
    expect(zhCN.app.title).toBe('自驱战略 · 定三责');
  });
});
