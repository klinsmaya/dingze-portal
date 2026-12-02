import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';

const enUS = {
  ...systemEnUS,
  ...fileUi,
  app: {
    ...systemEnUS.app,
    title: 'Self-Driven Strategy · Dingze',
  },
  dingze: {
    section: {
      title: 'Strategy Consulting (Dingze)',
    },
    files: {
      materialsUsage: 'Enterprise Materials',
    },
    settings: {
      workflows: {
        title: 'Dingze Workflows',
      },
    },
    actions: {
      read: 'View',
      manage: 'Manage',
    },
    nav: {
      projects: 'My Projects',
      board: 'Consultant Board',
      sample: 'Sample Project',
      help: 'Quick Start',
      enterprise: 'Members',
      enterpriseMembers: 'Enterprise Members',
      enterpriseConsultants: 'Consultants',
      enterpriseInvites: 'Invite Registration',
      expert: 'Expert Consultation',
      ops: 'Operations',
      opsBoard: 'Ops Dashboard',
      opsEnterprises: 'Enterprises',
      opsCamps: 'Training Camps',
      opsTeam: 'Consulting Team',
      opsMethods: 'Methodology & Rules',
    },
    objects: {
      projects: {
        title: 'Consulting Projects',
        actions: {
          view: {
            title: 'View',
            description: 'Read authorized consulting projects and progress.',
          },
          create: {
            title: 'Create',
            description: 'Create new consulting or self-service projects.',
          },
          edit: {
            title: 'Edit',
            description: 'Update project settings, year, and service mode.',
          },
          archive: {
            title: 'Archive',
            description: 'Archive or restore projects.',
          },
          delete: {
            title: 'Delete',
            description: 'Permanently delete a project after confirmation.',
          },
          manageMembers: {
            title: 'Manage members',
            description: 'Add, remove, or assign project member roles.',
          },
        },
      },
      artifacts: {
        title: 'Strategy Artifacts',
        actions: {
          view: {
            title: 'View',
            description: 'Read artifacts, version history, and diffs.',
          },
          edit: {
            title: 'Edit',
            description: 'Save artifact drafts and record comments.',
          },
          transition: {
            title: 'Transition',
            description:
              'Complete steps, submit for review, approve, return, or lock.',
          },
          forceTransition: {
            title: 'Force transition',
            description:
              'Force lock or force return artifacts as a consulting admin.',
          },
          export: {
            title: 'Export',
            description: 'Export Excel, Word plan books, and diagrams.',
          },
        },
      },
      materials: {
        title: 'Enterprise Materials',
        actions: {
          view: {
            title: 'View',
            description: 'Browse, search, and download authorized materials.',
          },
          upload: {
            title: 'Upload',
            description: 'Upload table attachments during artifact editing.',
          },
          manage: {
            title: 'Manage',
            description:
              'Manage project library, enterprise sharing, and profile items.',
          },
        },
      },
      enterprises: {
        title: 'Enterprises',
        actions: {
          view: {
            title: 'View',
            description: 'View enterprise details, org units, and members.',
          },
          provision: {
            title: 'Provision',
            description: 'Provision new enterprises and initial admins.',
          },
          edit: {
            title: 'Edit',
            description: 'Update enterprise status and self-project settings.',
          },
          manageMembers: {
            title: 'Manage members',
            description: 'Create accounts, manage invites, and assign roles.',
          },
        },
      },
      camps: {
        title: 'Training Camps',
        actions: {
          view: {
            title: 'View',
            description: 'Inspect training camp readiness and live boards.',
          },
          manage: {
            title: 'Manage',
            description:
              'Create camps, bulk enroll enterprises, issue invites, and close camps.',
          },
        },
      },
      expertRequests: {
        title: 'Expert Requests',
        actions: {
          view: {
            title: 'View',
            description: 'Read authorized expert consultation requests.',
          },
          create: {
            title: 'Create',
            description: 'Submit expert requests citing locked artifacts.',
          },
          handle: {
            title: 'Handle',
            description:
              'Assign experts, schedule meetings, and post opinions.',
          },
        },
      },
      guidanceGaps: {
        title: 'Guidance Gaps',
        actions: {
          view: {
            title: 'View',
            description: 'View reported methodology and AI guidance gaps.',
          },
          report: {
            title: 'Report',
            description: 'Submit guidance gaps observed during consulting.',
          },
          review: {
            title: 'Review',
            description: 'Review, accept, reject, or ship guidance gaps.',
          },
        },
      },
    },
    workflows: {
      refresh: 'Refresh',
      viewExecutions: 'View executions',
      parameterSettings: 'Parameter settings',
      parameterHint:
        'Changes take effect immediately for subsequent transitions without altering source-defined workflow structure.',
      saveParameters: 'Save parameters',
      saving: 'Saving…',
      parametersSaved: 'Workflow parameters saved',
      readOnlyParameters:
        'You have read-only access to workflow definitions and parameters.',
      allWorkflows: 'All workflows',
      searchPlaceholder: 'Search record or status…',
      colWorkflow: 'Workflow',
      colRecord: 'Record',
      colStatus: 'Current stage',
      colUpdated: 'Updated',
      colInspect: 'Details',
      inspectHistory: 'Inspect',
      transitionHistory: 'Transition history',
      noTransitions: 'No recorded transitions yet.',
    },
    auth: {
      freeTrial: 'Free trial',
      inviteRegister: 'Register with invite code',
    },
  },
};

export type AppResource = LocaleResource<typeof enUS>;

export default enUS;
