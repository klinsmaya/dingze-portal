import { defineCompositeResource } from '@nocobase/authorization/core';
import { defineDatabasePermission } from '@nocobase/app-plugin-authorization/server';

const NS = 'dingze-portal';

const t = (key: string) => ({ key, ns: NS });

const projectData = defineDatabasePermission((p) =>
  p
    .collection('dz_projects')
    .title(t('dingze.objects.projects.title'))
    .read('*'),
);

const artifactData = defineDatabasePermission((p) =>
  p
    .collection('dz_artifacts')
    .title(t('dingze.objects.artifacts.title'))
    .read('*'),
);

const materialData = defineDatabasePermission((p) =>
  p
    .collection('dz_materials')
    .title(t('dingze.objects.materials.title'))
    .read('*'),
);

const enterpriseData = defineDatabasePermission((p) =>
  p
    .collection('dz_enterprises')
    .title(t('dingze.objects.enterprises.title'))
    .read('*'),
);

const campData = defineDatabasePermission((p) =>
  p.collection('dz_camps').title(t('dingze.objects.camps.title')).read('*'),
);

const expertData = defineDatabasePermission((p) =>
  p
    .collection('dz_expert_requests')
    .title(t('dingze.objects.expertRequests.title'))
    .read('*'),
);

const gapData = defineDatabasePermission((p) =>
  p
    .collection('dz_guidance_gaps')
    .title(t('dingze.objects.guidanceGaps.title'))
    .read('*'),
);

export const dingzeProjectsResource = defineCompositeResource(
  'dingze.projects',
  (r) =>
    r
      .title(t('dingze.objects.projects.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.projects.actions.view.title'))
          .grant('projects', projectData),
      )
      .action('create', (a) =>
        a
          .title(t('dingze.objects.projects.actions.create.title'))
          .grant('projects', projectData.create('*')),
      )
      .action('edit', (a) =>
        a
          .title(t('dingze.objects.projects.actions.edit.title'))
          .grant('projects', projectData.update('*')),
      )
      .action('archive', (a) =>
        a
          .title(t('dingze.objects.projects.actions.archive.title'))
          .grant('projects', projectData.update(['status', 'updatedAt'])),
      )
      .action('delete', (a) =>
        a
          .title(t('dingze.objects.projects.actions.delete.title'))
          .grant('projects', projectData.delete()),
      )
      .action('manageMembers', (a) =>
        a
          .title(t('dingze.objects.projects.actions.manageMembers.title'))
          .grant('projects', projectData),
      ),
);

export const dingzeArtifactsResource = defineCompositeResource(
  'dingze.artifacts',
  (r) =>
    r
      .title(t('dingze.objects.artifacts.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.artifacts.actions.view.title'))
          .grant('artifacts', artifactData),
      )
      .action('edit', (a) =>
        a
          .title(t('dingze.objects.artifacts.actions.edit.title'))
          .grant('artifacts', artifactData.update('*')),
      )
      .action('transition', (a) =>
        a
          .title(t('dingze.objects.artifacts.actions.transition.title'))
          .grant('artifacts', artifactData.update('*')),
      )
      .action('forceTransition', (a) =>
        a
          .title(t('dingze.objects.artifacts.actions.forceTransition.title'))
          .grant('artifacts', artifactData.update('*')),
      )
      .action('export', (a) =>
        a
          .title(t('dingze.objects.artifacts.actions.export.title'))
          .grant('artifacts', artifactData),
      ),
);

export const dingzeMaterialsResource = defineCompositeResource(
  'dingze.materials',
  (r) =>
    r
      .title(t('dingze.objects.materials.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.materials.actions.view.title'))
          .grant('materials', materialData),
      )
      .action('upload', (a) =>
        a
          .title(t('dingze.objects.materials.actions.upload.title'))
          .grant('materials', materialData.create('*')),
      )
      .action('manage', (a) =>
        a
          .title(t('dingze.objects.materials.actions.manage.title'))
          .grant('materials', materialData.create('*').update('*').delete()),
      ),
);

export const dingzeEnterprisesResource = defineCompositeResource(
  'dingze.enterprises',
  (r) =>
    r
      .title(t('dingze.objects.enterprises.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.enterprises.actions.view.title'))
          .grant('enterprises', enterpriseData),
      )
      .action('provision', (a) =>
        a
          .title(t('dingze.objects.enterprises.actions.provision.title'))
          .grant('enterprises', enterpriseData.create('*')),
      )
      .action('edit', (a) =>
        a
          .title(t('dingze.objects.enterprises.actions.edit.title'))
          .grant('enterprises', enterpriseData.update('*')),
      )
      .action('manageMembers', (a) =>
        a
          .title(t('dingze.objects.enterprises.actions.manageMembers.title'))
          .grant('enterprises', enterpriseData),
      ),
);

export const dingzeCampsResource = defineCompositeResource(
  'dingze.camps',
  (r) =>
    r
      .title(t('dingze.objects.camps.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.camps.actions.view.title'))
          .grant('camps', campData),
      )
      .action('manage', (a) =>
        a
          .title(t('dingze.objects.camps.actions.manage.title'))
          .grant('camps', campData.create('*').update('*')),
      ),
);

export const dingzeExpertRequestsResource = defineCompositeResource(
  'dingze.expertRequests',
  (r) =>
    r
      .title(t('dingze.objects.expertRequests.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.expertRequests.actions.view.title'))
          .grant('expertRequests', expertData),
      )
      .action('create', (a) =>
        a
          .title(t('dingze.objects.expertRequests.actions.create.title'))
          .grant('expertRequests', expertData.create('*')),
      )
      .action('handle', (a) =>
        a
          .title(t('dingze.objects.expertRequests.actions.handle.title'))
          .grant('expertRequests', expertData.update('*')),
      ),
);

export const dingzeGuidanceGapsResource = defineCompositeResource(
  'dingze.guidanceGaps',
  (r) =>
    r
      .title(t('dingze.objects.guidanceGaps.title'))
      .action('view', (a) =>
        a
          .title(t('dingze.objects.guidanceGaps.actions.view.title'))
          .grant('guidanceGaps', gapData),
      )
      .action('report', (a) =>
        a
          .title(t('dingze.objects.guidanceGaps.actions.report.title'))
          .grant('guidanceGaps', gapData.create('*')),
      )
      .action('review', (a) =>
        a
          .title(t('dingze.objects.guidanceGaps.actions.review.title'))
          .grant('guidanceGaps', gapData.update('*')),
      ),
);

export const DINGZE_COMPOSITES = [
  dingzeProjectsResource,
  dingzeArtifactsResource,
  dingzeMaterialsResource,
  dingzeEnterprisesResource,
  dingzeCampsResource,
  dingzeExpertRequestsResource,
  dingzeGuidanceGapsResource,
] as const;

export const DINGZE_COLLECTIONS = [
  { name: 'dz_projects', title: t('dingze.objects.projects.title') },
  { name: 'dz_artifacts', title: t('dingze.objects.artifacts.title') },
  { name: 'dz_materials', title: t('dingze.objects.materials.title') },
  { name: 'dz_enterprises', title: t('dingze.objects.enterprises.title') },
  { name: 'dz_camps', title: t('dingze.objects.camps.title') },
  {
    name: 'dz_expert_requests',
    title: t('dingze.objects.expertRequests.title'),
  },
  { name: 'dz_guidance_gaps', title: t('dingze.objects.guidanceGaps.title') },
] as const;

export const DINGZE_SETTINGS_WORKFLOWS = 'dingze.workflows';
