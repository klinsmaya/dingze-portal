import type { PermissionWorkspaceSelection } from '@nocobase/app-plugin-authorization/client/settings';

/**
 * Three-tab role editor configuration for Dingze ("自驱战略 · 定三责"):
 * connects every registered business composite resource and its localized
 * action descriptions to the application's navigation pages.
 */
export const permissionWorkspaceSelection: PermissionWorkspaceSelection = {
  business: [
    {
      type: 'composite',
      id: 'dingze.projects',
      actions: ['view', 'create', 'edit', 'archive', 'delete', 'manageMembers'],
      actionDescriptions: {
        view: { key: 'dingze.objects.projects.actions.view.description' },
        create: { key: 'dingze.objects.projects.actions.create.description' },
        edit: { key: 'dingze.objects.projects.actions.edit.description' },
        archive: { key: 'dingze.objects.projects.actions.archive.description' },
        delete: { key: 'dingze.objects.projects.actions.delete.description' },
        manageMembers: {
          key: 'dingze.objects.projects.actions.manageMembers.description',
        },
      },
      scopeTitles: {
        dz_projects: { key: 'dingze.objects.projects.title' },
      },
      hiddenActionScopes: { create: ['projects'] },
    },
    {
      type: 'composite',
      id: 'dingze.artifacts',
      actions: ['view', 'edit', 'transition', 'forceTransition', 'export'],
      actionDescriptions: {
        view: { key: 'dingze.objects.artifacts.actions.view.description' },
        edit: { key: 'dingze.objects.artifacts.actions.edit.description' },
        transition: {
          key: 'dingze.objects.artifacts.actions.transition.description',
        },
        forceTransition: {
          key: 'dingze.objects.artifacts.actions.forceTransition.description',
        },
        export: { key: 'dingze.objects.artifacts.actions.export.description' },
      },
      scopeTitles: {
        dz_artifacts: { key: 'dingze.objects.artifacts.title' },
      },
    },
    {
      type: 'composite',
      id: 'dingze.materials',
      actions: ['view', 'upload', 'manage'],
      actionDescriptions: {
        view: { key: 'dingze.objects.materials.actions.view.description' },
        upload: { key: 'dingze.objects.materials.actions.upload.description' },
        manage: { key: 'dingze.objects.materials.actions.manage.description' },
      },
      scopeTitles: {
        dz_materials: { key: 'dingze.objects.materials.title' },
      },
    },
    {
      type: 'composite',
      id: 'dingze.enterprises',
      actions: ['view', 'provision', 'edit', 'manageMembers'],
      actionDescriptions: {
        view: { key: 'dingze.objects.enterprises.actions.view.description' },
        provision: {
          key: 'dingze.objects.enterprises.actions.provision.description',
        },
        edit: { key: 'dingze.objects.enterprises.actions.edit.description' },
        manageMembers: {
          key: 'dingze.objects.enterprises.actions.manageMembers.description',
        },
      },
      scopeTitles: {
        dz_enterprises: { key: 'dingze.objects.enterprises.title' },
      },
      hiddenActionScopes: { provision: ['enterprises'] },
    },
    {
      type: 'composite',
      id: 'dingze.camps',
      actions: ['view', 'manage'],
      actionDescriptions: {
        view: { key: 'dingze.objects.camps.actions.view.description' },
        manage: { key: 'dingze.objects.camps.actions.manage.description' },
      },
      scopeTitles: {
        dz_camps: { key: 'dingze.objects.camps.title' },
      },
    },
    {
      type: 'composite',
      id: 'dingze.expertRequests',
      actions: ['view', 'create', 'handle'],
      actionDescriptions: {
        view: {
          key: 'dingze.objects.expertRequests.actions.view.description',
        },
        create: {
          key: 'dingze.objects.expertRequests.actions.create.description',
        },
        handle: {
          key: 'dingze.objects.expertRequests.actions.handle.description',
        },
      },
      scopeTitles: {
        dz_expert_requests: { key: 'dingze.objects.expertRequests.title' },
      },
      hiddenActionScopes: { create: ['expertRequests'] },
    },
    {
      type: 'composite',
      id: 'dingze.guidanceGaps',
      actions: ['view', 'report', 'review'],
      actionDescriptions: {
        view: { key: 'dingze.objects.guidanceGaps.actions.view.description' },
        report: {
          key: 'dingze.objects.guidanceGaps.actions.report.description',
        },
        review: {
          key: 'dingze.objects.guidanceGaps.actions.review.description',
        },
      },
      scopeTitles: {
        dz_guidance_gaps: { key: 'dingze.objects.guidanceGaps.title' },
      },
    },
  ],
  pages: {
    projects: {
      primary: ['dingze.projects'],
      related: ['dingze.artifacts', 'dingze.materials'],
    },
    board: {
      primary: ['dingze.projects', 'dingze.artifacts'],
    },
    'my-enterprise-members': {
      primary: ['dingze.enterprises'],
    },
    'my-enterprise-consultants': {
      primary: ['dingze.enterprises'],
    },
    'my-enterprise-invites': {
      primary: ['dingze.enterprises'],
    },
    expert: {
      primary: ['dingze.expertRequests'],
    },
    'ops-board': {
      primary: ['dingze.projects', 'dingze.enterprises'],
    },
    'ops-enterprises': {
      primary: ['dingze.enterprises'],
    },
    'ops-camps': {
      primary: ['dingze.camps'],
      related: ['dingze.projects', 'dingze.enterprises'],
    },
    'ops-team': {
      primary: ['dingze.enterprises'],
    },
    'ops-methods': {
      primary: ['dingze.guidanceGaps'],
    },
  },
};
