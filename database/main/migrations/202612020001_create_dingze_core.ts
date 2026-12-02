import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Self-contained initial migration for the Dingze ("自驱战略 · 定三责") NocoBase 3 Core application.
 *
 * Covers:
 * - Multi-enterprise isolation (`dz_enterprises`, `dz_enterprise_members`, `dz_accounts`)
 *   replacing NocoBase 2's external `plugin-multi-space` (`x-spaces`) dependency.
 * - Organization, camps, invites, registrations, projects, project members.
 * - Artifacts, version snapshots, proposals, dissents, step exceptions, audit events, exports.
 * - Collaboration: comments, notifications, materials, file originals (app-plugin-file), profiles,
 *   expert consultation requests, guidance gaps, AI session attribution.
 * - `@nocobase/lifecycle` persistence tables (`lifecycleTransitions`, `lifecycleEffectRuns`,
 *   `lifecycleCreationRequests`, `lifecycleDefinitionParameters`).
 */
const migration: MigrationDefinition = defineMigration({
  name: '202612020001_create_dingze_core',

  async up({ builder }) {
    // ── Lifecycle runtime tables ────────────────────────────────────────────
    await builder.createCollection('lifecycleTransitions', (collection) => {
      collection.bigInt('id').primary().autoIncrement();
      collection.string('lifecycle', { length: 120 }).notNull();
      collection.string('recordId', { length: 120 }).notNull();
      collection.string('transition', { length: 120 }).notNull();
      collection.string('from', { length: 64 }).nullable();
      collection.string('to', { length: 64 }).notNull();
      collection.string('actorId', { length: 64 }).notNull();
      collection.json('input').nullable();
      collection.datetimeTz('at').notNull();
      collection.integer('version').notNull();
      collection.string('requestId', { length: 128 }).nullable();
      collection.string('requestKey', { length: 191 }).notNull();

      collection.unique(['lifecycle', 'recordId', 'version'], {
        name: 'uq_lc_transitions_version',
      });
      collection.unique(['lifecycle', 'recordId', 'requestKey'], {
        name: 'uq_lc_transitions_reqkey',
      });
      collection.index(['lifecycle', 'recordId', 'id'], {
        name: 'ix_lc_transitions_record',
      });
    });

    await builder.createCollection('lifecycleEffectRuns', (collection) => {
      collection.bigInt('id').primary().autoIncrement();
      collection.bigInt('transitionId').notNull();
      collection.string('lifecycle', { length: 120 }).notNull();
      collection.string('recordId', { length: 120 }).notNull();
      collection.string('effect', { length: 160 }).notNull();
      collection.boolean('stayBound').notNull().defaultTo(false);
      collection.string('status', { length: 32 }).notNull();
      collection.integer('attempts').notNull().defaultTo(0);
      collection.integer('maxAttempts').notNull().defaultTo(1);
      collection.json('result').nullable();
      collection.text('error').nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();
      collection.datetimeTz('claimedAt').nullable();
      collection.datetimeTz('runAfter').nullable();
      collection.json('continuation').nullable();
      collection.datetimeTz('continuationDueAt').nullable();
      collection.datetimeTz('continuationAbandonedAt').nullable();

      collection.index(['status', 'id'], { name: 'ix_lc_effects_status' });
      collection.index(['lifecycle', 'recordId', 'id'], {
        name: 'ix_lc_effects_record',
      });
      collection.index('continuationDueAt', { name: 'ix_lc_effects_cont_due' });
      collection.index('continuationAbandonedAt', {
        name: 'ix_lc_effects_cont_abandoned',
      });
    });

    await builder.createCollection('lifecycleCreationRequests', (collection) => {
      collection.string('id', { length: 64 }).primary().notNull();
      collection.string('status', { length: 32 }).notNull();
      collection.integer('revision').notNull();
      collection.string('actorId', { length: 64 }).notNull();
      collection.text('fingerprint').notNull();
      collection.string('recordId', { length: 120 }).nullable();
      collection.string('entryId', { length: 120 }).nullable();
      collection.datetimeTz('at').notNull();
    });

    await builder.createCollection(
      'lifecycleDefinitionParameters',
      (collection) => {
        collection.string('definitionName', { length: 120 }).primary().notNull();
        collection.string('lifecycleKey', { length: 120 }).notNull();
        collection.integer('version').notNull().defaultTo(1);
        collection.integer('revision').notNull().defaultTo(1);
        collection.json('parameters').notNull();
        collection.string('updatedById', { length: 64 }).nullable();
        collection.datetimeTz('createdAt').notNull();
        collection.datetimeTz('updatedAt').notNull();

        collection.index(['lifecycleKey', 'version'], {
          name: 'ix_lc_def_params_key_ver',
        });
      },
    );

    // ── Dingze core tables ──────────────────────────────────────────────────
    await builder.createCollection('dz_camps', (collection) => {
      collection.increments('id');
      collection.string('name', { length: 120 }).notNull();
      collection.string('startDate', { length: 20 }).nullable();
      collection.string('endDate', { length: 20 }).nullable();
      collection.string('location', { length: 120 }).nullable();
      collection.string('status', { length: 32 }).notNull().defaultTo('planning');
      collection.json('focusCodes').nullable();
      collection.text('note').nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index('status', { name: 'ix_dz_camps_status' });
    });

    await builder.createCollection('dz_enterprises', (collection) => {
      collection.increments('id');
      collection.string('name', { length: 120 }).notNull();
      collection.string('shortName', { length: 40 }).notNull();
      collection.string('size', { length: 20 }).notNull().defaultTo('sme');
      collection.string('status', { length: 20 }).notNull().defaultTo('active');
      collection.boolean('selfProjectOff').notNull().defaultTo(false);
      collection.boolean('allowSelfProject').notNull().defaultTo(false);
      collection.boolean('trial').notNull().defaultTo(false);
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique('spaceName', { name: 'uq_dz_enterprises_space' });
      collection.index('status', { name: 'ix_dz_enterprises_status' });
    });

    // Replaces V2 `spaces.users` for clean native multi-enterprise membership isolation.
    await builder.createCollection('dz_enterprise_members', (collection) => {
      collection.increments('id');
      collection.integer('enterpriseId').notNull();
      collection.string('userId', { length: 64 }).notNull();
      collection.string('createdById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();

      collection.unique(['enterpriseId', 'userId'], {
        name: 'uq_dz_enterprise_members_pair',
      });
      collection.index('userId', { name: 'ix_dz_enterprise_members_user' });
      collection.foreignKey('enterpriseId', {
        references: { collection: 'dz_enterprises', fields: ['id'] },
        name: 'fk_dz_ent_members_ent',
      });
    });

    await builder.createCollection('dz_org_units', (collection) => {
      collection.increments('id');
      collection.integer('enterpriseId').notNull();
      collection.string('name', { length: 80 }).notNull();
      collection.string('kind', { length: 32 }).notNull().defaultTo('department');
      collection.string('kindName', { length: 40 }).nullable();
      collection.integer('parentId').nullable();
      collection.string('headId', { length: 64 }).nullable();
      collection.string('headName', { length: 60 }).nullable();
      collection.text('duty').nullable();
      collection.integer('sort').notNull().defaultTo(0);
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['enterpriseId', 'sort'], {
        name: 'ix_dz_org_units_ent_sort',
      });
      collection.foreignKey('enterpriseId', {
        references: { collection: 'dz_enterprises', fields: ['id'] },
        name: 'fk_dz_org_units_ent',
      });
    });

    await builder.createCollection('dz_accounts', (collection) => {
      collection.increments('id');
      collection.string('userId', { length: 64 }).notNull();
      collection.integer('enterpriseId').nullable();
      collection.integer('orgUnitId').nullable();
      collection.string('phone', { length: 32 }).nullable();
      collection.datetimeTz('disabledAt').nullable();
      collection.string('disabledById', { length: 64 }).nullable();
      collection.boolean('mustChangePassword').notNull().defaultTo(false);
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique('userId', { name: 'uq_dz_accounts_user' });
      collection.index('enterpriseId', { name: 'ix_dz_accounts_ent' });
      collection.index('phone', { name: 'ix_dz_accounts_phone' });
    });

    await builder.createCollection('dz_projects', (collection) => {
      collection.increments('id');
      collection.integer('enterpriseId').notNull();
      collection.string('name', { length: 120 }).notNull();
      collection.integer('year').notNull();
      collection.string('scene', { length: 24 }).notNull().defaultTo('camp');
      collection.string('service', { length: 24 }).notNull().defaultTo('guided');
      collection.integer('campId').nullable();
      collection
        .string('primaryExpression', { length: 24 })
        .notNull()
        .defaultTo('sixfold');
      collection.integer('keyProjectLevel').notNull().defaultTo(2);
      collection
        .string('scheduleScale', { length: 24 })
        .notNull()
        .defaultTo('month');
      collection.string('status', { length: 24 }).notNull().defaultTo('active');
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['enterpriseId', 'status'], {
        name: 'ix_dz_projects_ent_status',
      });
      collection.index('campId', { name: 'ix_dz_projects_camp' });
      collection.foreignKey('enterpriseId', {
        references: { collection: 'dz_enterprises', fields: ['id'] },
        name: 'fk_dz_projects_ent',
      });
    });

    await builder.createCollection('dz_project_members', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('userId', { length: 64 }).notNull();
      collection.string('projectRole', { length: 32 }).notNull();
      collection.integer('orgUnitId').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique(['projectId', 'userId'], {
        name: 'uq_dz_project_members_pair',
      });
      collection.index('userId', { name: 'ix_dz_project_members_user' });
      collection.foreignKey('projectId', {
        references: { collection: 'dz_projects', fields: ['id'] },
        name: 'fk_dz_proj_members_proj',
      });
    });

    await builder.createCollection('dz_artifacts', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection
        .string('status', { length: 32 })
        .notNull()
        .defaultTo('not_started');
      collection.datetimeTz('statusChangedAt').notNull();
      collection.integer('lifecycleVersion').notNull().defaultTo(0);
      collection.string('lifecycleDefinition', { length: 120 }).nullable();
      collection.boolean('stale').notNull().defaultTo(false);
      collection.text('staleReason').nullable();
      collection.text('orgNotice').nullable();
      collection.json('upstreamBase').nullable();
      collection.boolean('exception').notNull().defaultTo(false);
      collection.integer('currentRev').notNull().defaultTo(0);
      collection.integer('currentVersionId').nullable();
      collection.integer('stepDoneVersionId').nullable();
      collection.integer('lockedVersionId').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique(['projectId', 'code'], {
        name: 'uq_dz_artifacts_proj_code',
      });
      collection.index(['status', 'statusChangedAt'], {
        name: 'ix_dz_artifacts_status_at',
      });
      collection.foreignKey('projectId', {
        references: { collection: 'dz_projects', fields: ['id'] },
        name: 'fk_dz_artifacts_proj',
      });
    });

    await builder.createCollection('dz_artifact_versions', (collection) => {
      collection.increments('id');
      collection.integer('artifactId').notNull();
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.integer('rev').notNull();
      collection.string('kind', { length: 32 }).notNull();
      collection.json('payload').nullable();
      collection.integer('schemaVersion').notNull().defaultTo(1);
      collection.json('upstreamRefs').nullable();
      collection.json('sources').nullable();
      collection.text('note').nullable();
      collection.json('changes').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique(['artifactId', 'rev'], {
        name: 'uq_dz_artifact_versions_rev',
      });
      collection.index(['projectId', 'code', 'rev'], {
        name: 'ix_dz_artifact_versions_proj_code',
      });
      collection.foreignKey('artifactId', {
        references: { collection: 'dz_artifacts', fields: ['id'] },
        name: 'fk_dz_artifact_versions_art',
      });
    });

    await builder.createCollection('dz_proposals', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.string('summary', { length: 255 }).nullable();
      collection.json('ops').nullable();
      collection.string('status', { length: 24 }).notNull().defaultTo('pending');
      collection.string('source', { length: 24 }).notNull().defaultTo('ai');
      collection.json('meta').nullable();
      collection.string('decidedById', { length: 64 }).nullable();
      collection.datetimeTz('decidedAt').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'code'], {
        name: 'ix_dz_proposals_proj_code',
      });
    });

    await builder.createCollection('dz_dissents', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.integer('versionId').nullable();
      collection.text('content').notNull();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'code'], {
        name: 'ix_dz_dissents_proj_code',
      });
    });

    await builder.createCollection('dz_step_exceptions', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.text('reason').notNull();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'code'], {
        name: 'ix_dz_step_exceptions_proj_code',
      });
    });

    await builder.createCollection('dz_audit_events', (collection) => {
      collection.increments('id');
      collection.integer('projectId').nullable();
      collection.string('code', { length: 32 }).nullable();
      collection.string('action', { length: 64 }).notNull();
      collection.text('reason').nullable();
      collection.string('fromStatus', { length: 32 }).nullable();
      collection.string('toStatus', { length: 32 }).nullable();
      collection.integer('rev').nullable();
      collection.json('meta').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'code', 'id'], {
        name: 'ix_dz_audit_proj_code',
      });
      collection.index('action', { name: 'ix_dz_audit_action' });
    });

    await builder.createCollection('dz_exports', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.integer('rev').nullable();
      collection.string('format', { length: 16 }).notNull();
      collection.string('fileName', { length: 255 }).nullable();
      collection.boolean('draft').notNull().defaultTo(false);
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'createdAt'], {
        name: 'ix_dz_exports_proj_at',
      });
    });

    await builder.createCollection('dz_notifications', (collection) => {
      collection.increments('id');
      collection.string('userId', { length: 64 }).notNull();
      collection.integer('projectId').nullable();
      collection.string('code', { length: 32 }).nullable();
      collection.string('kind', { length: 32 }).notNull();
      collection.string('title', { length: 255 }).notNull();
      collection.text('content').nullable();
      collection.string('link', { length: 255 }).nullable();
      collection.datetimeTz('readAt').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['userId', 'readAt', 'createdAt'], {
        name: 'ix_dz_notifications_user_read',
      });
    });

    await builder.createCollection('dz_comments', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('code', { length: 32 }).notNull();
      collection.json('anchors').nullable();
      collection.string('anchor', { length: 255 }).nullable();
      collection.string('anchorLabel', { length: 255 }).nullable();
      collection.text('content').notNull();
      collection.integer('parentId').nullable();
      collection.json('mentions').nullable();
      collection.integer('rev').nullable();
      collection.boolean('resolved').notNull().defaultTo(false);
      collection.string('resolvedById', { length: 64 }).nullable();
      collection.datetimeTz('resolvedAt').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'code', 'resolved'], {
        name: 'ix_dz_comments_proj_code',
      });
    });

    // Conforms to `@nocobase/app-plugin-file` fixed file columns plus Dingze claim metadata.
    await builder.createCollection('dz_material_files', (collection) => {
      collection.uuid('id').primary().notNull();
      collection.string('disk', { length: 255 }).notNull();
      collection.text('key').notNull();
      collection.text('filename').notNull();
      collection.string('ext', { length: 32 }).notNull();
      collection.string('mimeType', { length: 255 }).notNull();
      collection.bigInt('size').notNull();
      collection.integer('projectId').nullable();
      collection.string('uploadedById', { length: 64 }).nullable();
      collection.datetime('createdAt').notNull();
      collection.datetime('updatedAt').notNull();

      collection.index('projectId', { name: 'ix_dz_material_files_proj' });
    });

    await builder.createCollection('dz_materials', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('title', { length: 255 }).notNull();
      collection.string('kind', { length: 24 }).notNull().defaultTo('file');
      collection.string('artifactCode', { length: 32 }).nullable();
      collection.boolean('inLibrary').notNull().defaultTo(true);
      collection.boolean('shared').notNull().defaultTo(false);
      collection.string('fileName', { length: 255 }).nullable();
      collection.integer('size').nullable();
      collection.text('text').nullable();
      collection.integer('chars').nullable();
      collection.string('fileId', { length: 64 }).nullable();
      collection.string('mimetype', { length: 120 }).nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'kind', 'inLibrary'], {
        name: 'ix_dz_materials_proj_kind',
      });
      collection.index(['shared', 'projectId'], {
        name: 'ix_dz_materials_shared',
      });
    });

    await builder.createCollection('dz_profiles', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.json('items').nullable();
      collection.integer('rev').notNull().defaultTo(0);
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique('projectId', { name: 'uq_dz_profiles_proj' });
    });

    await builder.createCollection('dz_expert_requests', (collection) => {
      collection.increments('id');
      collection.integer('projectId').notNull();
      collection.string('topic', { length: 32 }).notNull().defaultTo('other');
      collection.string('title', { length: 160 }).notNull();
      collection.text('question').notNull();
      collection.json('refs').nullable();
      collection
        .string('status', { length: 32 })
        .notNull()
        .defaultTo('submitted');
      collection.datetimeTz('statusChangedAt').notNull();
      collection.integer('lifecycleVersion').notNull().defaultTo(0);
      collection.string('lifecycleDefinition', { length: 120 }).nullable();
      collection.string('expertId', { length: 64 }).nullable();
      collection.datetimeTz('scheduledAt').nullable();
      collection.string('channel', { length: 255 }).nullable();
      collection.text('minutes').nullable();
      collection.text('opinion').nullable();
      collection.datetimeTz('answeredAt').nullable();
      collection.text('closeNote').nullable();
      collection.datetimeTz('closedAt').nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['projectId', 'status'], {
        name: 'ix_dz_expert_proj_status',
      });
      collection.index(['status', 'statusChangedAt'], {
        name: 'ix_dz_expert_status_at',
      });
      collection.index('expertId', { name: 'ix_dz_expert_expert' });
    });

    await builder.createCollection('dz_invites', (collection) => {
      collection.increments('id');
      collection.string('code', { length: 32 }).notNull();
      collection.integer('enterpriseId').notNull();
      collection.integer('projectId').nullable();
      collection.string('projectRole', { length: 32 }).nullable();
      collection.integer('orgUnitId').nullable();
      collection.integer('maxUses').notNull().defaultTo(20);
      collection.datetimeTz('expiresAt').nullable();
      collection.string('status', { length: 24 }).notNull().defaultTo('active');
      collection.string('note', { length: 120 }).nullable();
      collection.boolean('autoApprove').notNull().defaultTo(false);
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.unique('code', { name: 'uq_dz_invites_code' });
      collection.index(['enterpriseId', 'status'], {
        name: 'ix_dz_invites_ent_status',
      });
    });

    await builder.createCollection('dz_registrations', (collection) => {
      collection.increments('id');
      collection.integer('inviteId').notNull();
      collection.integer('enterpriseId').notNull();
      collection.string('nickname', { length: 80 }).notNull();
      collection.string('username', { length: 80 }).notNull();
      collection.string('phone', { length: 32 }).nullable();
      collection.string('email', { length: 160 }).nullable();
      collection.text('passwordHash').nullable();
      collection.string('remark', { length: 200 }).nullable();
      collection.string('status', { length: 24 }).notNull().defaultTo('pending');
      collection.string('userId', { length: 64 }).nullable();
      collection.string('reviewedById', { length: 64 }).nullable();
      collection.datetimeTz('reviewedAt').nullable();
      collection.string('reason', { length: 255 }).nullable();
      collection.string('spaceName', { length: 64 }).nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index(['enterpriseId', 'status'], {
        name: 'ix_dz_regs_ent_status',
      });
      collection.index(['username', 'status'], {
        name: 'ix_dz_regs_username_status',
      });
    });

    await builder.createCollection('dz_guidance_gaps', (collection) => {
      collection.increments('id');
      collection.integer('projectId').nullable();
      collection.string('code', { length: 32 }).nullable();
      collection.string('stage', { length: 32 }).nullable();
      collection
        .string('category', { length: 32 })
        .notNull()
        .defaultTo('missing');
      collection.text('description').nullable();
      collection.text('expected').nullable();
      collection.text('excerpt').nullable();
      collection.string('pluginVersion', { length: 40 }).nullable();
      collection.string('status', { length: 24 }).notNull().defaultTo('open');
      collection.text('reviewNote').nullable();
      collection.string('shippedVersion', { length: 40 }).nullable();
      collection.string('reviewedById', { length: 64 }).nullable();
      collection.datetimeTz('reviewedAt').nullable();
      collection.string('createdById', { length: 64 }).nullable();
      collection.string('updatedById', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();
      collection.datetimeTz('updatedAt').notNull();

      collection.index('status', { name: 'ix_dz_guidance_gaps_status' });
    });

    await builder.createCollection('dz_ai_sessions', (collection) => {
      collection.increments('id');
      collection.string('sessionId', { length: 120 }).notNull();
      collection.integer('projectId').nullable();
      collection.string('stage', { length: 32 }).nullable();
      collection.string('coachScope', { length: 64 }).nullable();
      collection.datetimeTz('createdAt').notNull();

      collection.unique('sessionId', { name: 'uq_dz_ai_sessions_sid' });
      collection.index('projectId', { name: 'ix_dz_ai_sessions_proj' });
    });
  },

  async down({ builder }) {
    await builder.dropCollection('dz_ai_sessions');
    await builder.dropCollection('dz_guidance_gaps');
    await builder.dropCollection('dz_registrations');
    await builder.dropCollection('dz_invites');
    await builder.dropCollection('dz_expert_requests');
    await builder.dropCollection('dz_profiles');
    await builder.dropCollection('dz_materials');
    await builder.dropCollection('dz_material_files');
    await builder.dropCollection('dz_comments');
    await builder.dropCollection('dz_notifications');
    await builder.dropCollection('dz_exports');
    await builder.dropCollection('dz_audit_events');
    await builder.dropCollection('dz_step_exceptions');
    await builder.dropCollection('dz_dissents');
    await builder.dropCollection('dz_proposals');
    await builder.dropCollection('dz_artifact_versions');
    await builder.dropCollection('dz_artifacts');
    await builder.dropCollection('dz_project_members');
    await builder.dropCollection('dz_projects');
    await builder.dropCollection('dz_accounts');
    await builder.dropCollection('dz_org_units');
    await builder.dropCollection('dz_enterprise_members');
    await builder.dropCollection('dz_enterprises');
    await builder.dropCollection('dz_camps');
    await builder.dropCollection('lifecycleDefinitionParameters');
    await builder.dropCollection('lifecycleCreationRequests');
    await builder.dropCollection('lifecycleEffectRuns');
    await builder.dropCollection('lifecycleTransitions');
  },
});

export default migration;
