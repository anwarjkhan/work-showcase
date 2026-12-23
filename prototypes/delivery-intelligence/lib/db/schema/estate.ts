/**
 * The `estate` Postgres schema: what a scan of the Jira configuration found (work packet 08, section 7).
 *
 * Every row but an approved map belongs to one scan, so a failed or partial scan never
 * disturbs the last complete one. "Not read" is always stored as such: a null, never a 0 or a guess.
 * People appear only as account ids. Names, emails and personal boards are dropped before anything is written.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  CHANGE_KINDS,
  CONFIG_DIMENSIONS,
  DIMENSIONS,
  ESTATE_CLASSES,
  GAP_KINDS,
  MAP_ITEMS,
  MAP_MATCHES,
  PROJECT_STYLES,
  SCAN_KINDS,
  SCAN_STATUSES,
  SCHEME_KINDS,
  UNIT_STATES,
  type EstateReason,
} from '@/lib/estate/types';

export const estateSchema = pgSchema('estate');

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const runId = () =>
  uuid('run_id')
    .notNull()
    .references(() => estateScanRun.id, { onDelete: 'cascade' });
const reasons = (name: string) =>
  jsonb(name)
    .$type<EstateReason[]>()
    .notNull()
    .default(sql`'[]'::jsonb`);
/** The values are constants from lib/estate/types.ts, never input. */
const oneOf = (name: string, column: AnyPgColumn, values: readonly string[]) =>
  check(name, sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`);
const isSha256 = (name: string, column: AnyPgColumn): ReturnType<typeof check> => check(name, sql`${column} ~ '^[0-9a-f]{64}$'` as SQL);

export const estateScanRun = estateSchema.table(
  'scan_run',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    /** The Jira cloud id. */
    site: text('site').notNull(),
    kind: text('kind', { enum: SCAN_KINDS }).notNull(),
    status: text('status', { enum: SCAN_STATUSES }).notNull(),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    /** Null only while it runs. Cleared again when a partial scan carries on. */
    finishedAt: timestamptz('finished_at'),
    /** The complete scan a delta copied its unchanged rows from. Null once that scan is deleted: the delta has its own copy. */
    basedOn: uuid('based_on').references((): AnyPgColumn => estateScanRun.id, { onDelete: 'set null' }),
    /** Only for a scan of one project. */
    projectKey: text('project_key'),
    templateVersion: text('template_version').notNull(),
    /** Raised when the matching rules change, so old and new fingerprints are never compared. */
    fingerprintVersion: integer('fingerprint_version').notNull(),
    requestBudget: integer('request_budget').notNull(),
    /** Over every session of the scan, retries included. */
    requestCount: integer('request_count').notNull().default(0),
    errors: reasons('errors'),
    /** About the whole site, such as two fields with one template name. They change no class. */
    warnings: reasons('warnings'),
  },
  (t) => [
    oneOf('scan_run_kind_ck', t.kind, SCAN_KINDS),
    oneOf('scan_run_status_ck', t.status, SCAN_STATUSES),
    check('scan_run_finished_ck', sql`(${t.finishedAt} IS NULL) = (${t.status} = 'running')`),
    check('scan_run_based_on_ck', sql`${t.basedOn} IS NULL OR ${t.kind} = 'delta'`),
    check('scan_run_project_ck', sql`(${t.projectKey} IS NOT NULL) = (${t.kind} = 'project')`),
    check('scan_run_budget_ck', sql`${t.requestBudget} > 0 AND ${t.requestCount} >= 0`),
    // The current view: see lib/estate/current.ts.
    index('scan_run_current_idx')
      .on(t.site, t.finishedAt.desc())
      .where(sql`status = 'complete' AND kind <> 'project'`),
  ],
);

/** What a scan still has to fetch, so a partial one can carry on under its own id. */
export const estateScanUnit = estateSchema.table(
  'scan_unit',
  {
    runId: runId(),
    /** A scheme kind, or a step such as `projects` or `usage`. */
    kind: text('kind').notNull(),
    externalId: text('external_id').notNull(),
    state: text('state', { enum: UNIT_STATES }).notNull().default('pending'),
    reason: text('reason'),
  },
  (t) => [
    primaryKey({ name: 'scan_unit_pk', columns: [t.runId, t.kind, t.externalId] }),
    oneOf('scan_unit_state_ck', t.state, UNIT_STATES),
    check('scan_unit_reason_ck', sql`(${t.reason} IS NOT NULL) = (${t.state} = 'not-read')`),
  ],
);

export const estateProject = estateSchema.table(
  'project',
  {
    runId: runId(),
    projectId: text('project_id').notNull(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    style: text('style', { enum: PROJECT_STYLES }).notNull(),
    /** The project category in Jira. */
    silo: text('silo'),
    leadAccountId: text('lead_account_id'),
    /** For the next five, null means not read. */
    archived: boolean('archived'),
    issueCount: integer('issue_count'),
    /** Issues of any type at hierarchy level 1. */
    epicLevelCount: integer('epic_level_count'),
    /** Issues of types the template does not have. */
    extraTypeCount: integer('extra_type_count'),
    boardCount: integer('board_count'),
    /** Null when not read, and when the project has no issues. */
    lastIssueUpdate: timestamptz('last_issue_update'),
    /** Null until the scan has classed it. */
    class: text('class', { enum: ESTATE_CLASSES }),
    reasons: reasons('reasons'),
    /** Set when a complete full scan no longer lists it. Not counted in any total. */
    goneAt: timestamptz('gone_at'),
  },
  (t) => [
    primaryKey({ name: 'project_pk', columns: [t.runId, t.projectId] }),
    // A deleted project's key can be used again.
    uniqueIndex('project_key_uq')
      .on(t.runId, t.key)
      .where(sql`gone_at IS NULL`),
    oneOf('project_style_ck', t.style, PROJECT_STYLES),
    oneOf('project_class_ck', t.class, ESTATE_CLASSES),
    check(
      'project_counts_ck',
      sql`${t.issueCount} >= 0 AND ${t.epicLevelCount} >= 0 AND ${t.extraTypeCount} >= 0 AND ${t.boardCount} >= 0`,
    ),
  ],
);

/** One piece of shared configuration, as Jira sent it, less any personal data. */
export const estateScheme = estateSchema.table(
  'scheme',
  {
    runId: runId(),
    kind: text('kind', { enum: SCHEME_KINDS }).notNull(),
    externalId: text('external_id').notNull(),
    name: text('name'),
    /** Null when it could not be read. */
    raw: jsonb('raw'),
    contentHash: text('content_hash'),
  },
  (t) => [
    primaryKey({ name: 'scheme_pk', columns: [t.runId, t.kind, t.externalId] }),
    oneOf('scheme_kind_ck', t.kind, SCHEME_KINDS),
    check('scheme_read_ck', sql`(${t.raw} IS NULL) = (${t.contentHash} IS NULL)`),
    isSha256('scheme_hash_ck', t.contentHash),
  ],
);

/** Which schemes a project uses. The fix backlog is grouped by these, because that is what an admin changes. */
export const estateProjectScheme = estateSchema.table(
  'project_scheme',
  {
    runId: runId(),
    projectId: text('project_id').notNull(),
    kind: text('kind', { enum: SCHEME_KINDS }).notNull(),
    externalId: text('external_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'project_scheme_pk', columns: [t.runId, t.projectId, t.kind, t.externalId] }),
    foreignKey({ name: 'project_scheme_project_fk', columns: [t.runId, t.projectId], foreignColumns: [estateProject.runId, estateProject.projectId] }).onDelete('cascade'),
    foreignKey({ name: 'project_scheme_scheme_fk', columns: [t.runId, t.kind, t.externalId], foreignColumns: [estateScheme.runId, estateScheme.kind, estateScheme.externalId] }).onDelete('cascade'),
    index('project_scheme_scheme_idx').on(t.runId, t.kind, t.externalId),
  ],
);

/** One setup shared by one or more projects. Team-managed projects have none. */
export const estateConfiguration = estateSchema.table(
  'configuration',
  {
    runId: runId(),
    fingerprint: text('fingerprint').notNull(),
    /** `cfg-` and the shortest prefix that is unique in this scan. */
    shortId: text('short_id').notNull(),
    /** The `ResolvedConfig` the fingerprint was made from. */
    resolved: jsonb('resolved').notNull(),
    /** Never `incompatible`: those rules belong to the project. Null until classed. */
    class: text('class', { enum: ESTATE_CLASSES }),
    reasons: reasons('reasons'),
  },
  (t) => [
    primaryKey({ name: 'configuration_pk', columns: [t.runId, t.fingerprint] }),
    unique('configuration_short_id_uq').on(t.runId, t.shortId),
    isSha256('configuration_fingerprint_ck', t.fingerprint),
    check('configuration_short_id_ck', sql`${t.shortId} ~ '^cfg-[0-9a-f]{4,64}$' AND starts_with(${t.fingerprint}, substr(${t.shortId}, 5))`),
    oneOf('configuration_class_ck', t.class, ESTATE_CLASSES.filter((c) => c !== 'incompatible')),
  ],
);

const configurationFk = (name: string, run: AnyPgColumn, fingerprint: AnyPgColumn) =>
  foreignKey({ name, columns: [run, fingerprint], foreignColumns: [estateConfiguration.runId, estateConfiguration.fingerprint] }).onDelete('cascade');
const projectFk = (name: string, run: AnyPgColumn, project: AnyPgColumn) =>
  foreignKey({ name, columns: [run, project], foreignColumns: [estateProject.runId, estateProject.projectId] }).onDelete('cascade');

export const estateProjectConfiguration = estateSchema.table(
  'project_configuration',
  {
    runId: runId(),
    projectId: text('project_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
  },
  (t) => [
    primaryKey({ name: 'project_configuration_pk', columns: [t.runId, t.projectId] }),
    projectFk('project_configuration_project_fk', t.runId, t.projectId),
    configurationFk('project_configuration_configuration_fk', t.runId, t.fingerprint),
    index('project_configuration_fingerprint_idx').on(t.runId, t.fingerprint),
  ],
);

/**
 * The sums behind a score. The percentage is worked out when read: 100 x total / items, rounded down.
 * A missing row means "not read", as nulls do. 0 items means nothing to score: no percentage, and no gap.
 */
export const estateDimensionScore = estateSchema.table(
  'dimension_score',
  {
    runId: runId(),
    fingerprint: text('fingerprint').notNull(),
    dimension: text('dimension', { enum: CONFIG_DIMENSIONS }).notNull(),
    /** Items score 1, 0.75 or 0. Both are null when the dimension was not read. */
    total: numeric('total', { precision: 10, scale: 2, mode: 'number' }),
    items: integer('items'),
  },
  (t) => [
    primaryKey({ name: 'dimension_score_pk', columns: [t.runId, t.fingerprint, t.dimension] }),
    configurationFk('dimension_score_configuration_fk', t.runId, t.fingerprint),
    oneOf('dimension_score_dimension_ck', t.dimension, CONFIG_DIMENSIONS),
    check('dimension_score_read_ck', sql`(${t.total} IS NULL) = (${t.items} IS NULL)`),
    check('dimension_score_total_ck', sql`${t.total} >= 0 AND ${t.total} <= ${t.items}`),
  ],
);

/** One difference from the template. It belongs to a configuration, or for usage to a project. */
export const estateGap = estateSchema.table(
  'gap',
  {
    runId: runId(),
    /** Set by the writer, in a stable order, so exports do not move about. */
    position: integer('position').notNull(),
    fingerprint: text('fingerprint'),
    projectId: text('project_id'),
    dimension: text('dimension', { enum: DIMENSIONS }).notNull(),
    kind: text('kind', { enum: GAP_KINDS }).notNull(),
    /** The template's name for it, such as `In review` or `Deliverable ID`. */
    item: text('item').notNull(),
    /** The template's names for the issue types it touches. One problem is one gap, however many types share it. Empty when none applies. */
    issueTypes: jsonb('issue_types')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** What the site has instead, every candidate when there are several. */
    found: jsonb('found')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** What to change, in plain words. */
    action: text('action').notNull(),
  },
  (t) => [
    primaryKey({ name: 'gap_pk', columns: [t.runId, t.position] }),
    configurationFk('gap_configuration_fk', t.runId, t.fingerprint),
    projectFk('gap_project_fk', t.runId, t.projectId),
    oneOf('gap_dimension_ck', t.dimension, DIMENSIONS),
    oneOf('gap_kind_ck', t.kind, GAP_KINDS),
    check('gap_usage_ck', sql`(${t.dimension} = 'usage') = (${t.kind} = 'low-usage')`),
    check(
      'gap_owner_ck',
      sql`(${t.projectId} IS NOT NULL) = (${t.dimension} = 'usage') AND (${t.fingerprint} IS NOT NULL) = (${t.dimension} <> 'usage')`,
    ),
    index('gap_fingerprint_idx').on(t.runId, t.fingerprint),
  ],
);

/**
 * The things to change to close a gap, and the projects on each: one configuration can sit on two workflow schemes.
 * Every project using the thing is listed; the fix backlog leaves out those that are set aside.
 * A gap has no rows when a map is enough, and for usage.
 */
export const estateGapTarget = estateSchema.table(
  'gap_target',
  {
    runId: runId(),
    position: integer('position').notNull(),
    kind: text('kind', { enum: CHANGE_KINDS }).notNull(),
    /** Jira's id for it, `default` for the Default Workflow Scheme, `site` for the site. */
    externalId: text('external_id').notNull(),
    projectId: text('project_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'gap_target_pk', columns: [t.runId, t.position, t.kind, t.externalId, t.projectId] }),
    foreignKey({ name: 'gap_target_gap_fk', columns: [t.runId, t.position], foreignColumns: [estateGap.runId, estateGap.position] }).onDelete('cascade'),
    projectFk('gap_target_project_fk', t.runId, t.projectId),
    oneOf('gap_target_kind_ck', t.kind, CHANGE_KINDS),
    // The fix backlog has one row for each thing to change.
    index('gap_target_thing_idx').on(t.runId, t.kind, t.externalId),
  ],
);

/** How often a project fills a field. Jira's counts are approximate. */
export const estateUsageCount = estateSchema.table(
  'usage_count',
  {
    runId: runId(),
    projectId: text('project_id').notNull(),
    /** The template's name for the field. */
    field: text('field').notNull(),
    /** Both null when not read. */
    filled: integer('filled'),
    /** The issues the field applies to. 0 means there is nothing to measure. */
    total: integer('total'),
  },
  (t) => [
    primaryKey({ name: 'usage_count_pk', columns: [t.runId, t.projectId, t.field] }),
    projectFk('usage_count_project_fk', t.runId, t.projectId),
    // Not `filled <= total`: the two counts are approximate and taken one after the other.
    check('usage_count_ck', sql`(${t.filled} IS NULL) = (${t.total} IS NULL) AND ${t.filled} >= 0 AND ${t.total} >= 0`),
  ],
);

/** What the scan thinks could stand for a template item. It never applies itself. */
export const estateSuggestedMap = estateSchema.table(
  'suggested_map',
  {
    runId: runId(),
    fingerprint: text('fingerprint').notNull(),
    itemKind: text('item_kind', { enum: MAP_ITEMS }).notNull(),
    /**
     * The template's name for the issue type whose workflow the status is in. Empty for anything but a status.
     * Two issue types can stand on different workflows, where one name means different things.
     */
    issueType: text('issue_type').notNull().default(''),
    templateItem: text('template_item').notNull(),
    candidate: text('candidate').notNull(),
    match: text('match', { enum: MAP_MATCHES }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'suggested_map_pk', columns: [t.runId, t.fingerprint, t.itemKind, t.issueType, t.templateItem, t.candidate] }),
    configurationFk('suggested_map_configuration_fk', t.runId, t.fingerprint),
    oneOf('suggested_map_item_kind_ck', t.itemKind, MAP_ITEMS),
    oneOf('suggested_map_match_ck', t.match, MAP_MATCHES),
    check('suggested_map_issue_type_ck', sql`(${t.issueType} <> '') = (${t.itemKind} = 'status')`),
  ],
);

/** A map a named person approved. It outlives scans, so it points at none, and lapses when the fingerprint changes. */
export const estateApprovedMap = estateSchema.table(
  'approved_map',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    site: text('site').notNull(),
    fingerprint: text('fingerprint').notNull(),
    itemKind: text('item_kind', { enum: MAP_ITEMS }).notNull(),
    /** As in `suggested_map`. */
    issueType: text('issue_type').notNull().default(''),
    templateItem: text('template_item').notNull(),
    candidate: text('candidate').notNull(),
    approvedBy: text('approved_by').notNull(),
    approvedAt: timestamptz('approved_at').notNull(),
    lapsedAt: timestamptz('lapsed_at'),
    /** The person who withdrew it. Null while it is live, and when it lapsed because its configuration changed. */
    withdrawnBy: text('withdrawn_by'),
  },
  (t) => [
    oneOf('approved_map_item_kind_ck', t.itemKind, MAP_ITEMS),
    isSha256('approved_map_fingerprint_ck', t.fingerprint),
    check('approved_map_issue_type_ck', sql`(${t.issueType} <> '') = (${t.itemKind} = 'status')`),
    check('approved_map_person_ck', sql`btrim(${t.approvedBy}) <> ''`),
    check('approved_map_withdrawn_ck', sql`${t.withdrawnBy} IS NULL OR (btrim(${t.withdrawnBy}) <> '' AND ${t.lapsedAt} IS NOT NULL)`),
    // One live map for each template item, and one template item for each candidate.
    uniqueIndex('approved_map_item_uq')
      .on(t.site, t.fingerprint, t.itemKind, t.issueType, t.templateItem)
      .where(sql`lapsed_at IS NULL`),
    uniqueIndex('approved_map_candidate_uq')
      .on(t.site, t.fingerprint, t.itemKind, t.issueType, t.candidate)
      .where(sql`lapsed_at IS NULL`),
  ],
);
