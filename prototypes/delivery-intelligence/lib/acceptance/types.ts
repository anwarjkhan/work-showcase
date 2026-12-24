/**
 * The acceptance check's output (packet 15, section 4). The shape is a contract: 15.2's sheet is built from it.
 */
import type { DeferredReasonId } from './rules';

/** What a compared value can be, after the rule has read it. */
export type Value = string | number | boolean | string[] | null;

export type Result = 'pass' | 'pass with exceptions' | 'fail' | 'run the sync and try again';

export interface CountRow {
  what: string;
  source: number;
  database: number;
  /** In the source, not in the database. */
  missing: string[];
  /** In the database, not in the source. */
  extra: string[];
  state: 'match' | 'different';
}

export interface FieldRow {
  record: string;
  key: string;
  field: string;
  source: Value;
  database: Value;
  state: 'different';
}

export interface AcceptanceOutput {
  format: 1;
  result: Result;
  checkedAt: string;
  seed: string;
  projects: string[];
  extractId: string;
  syncRunIds: Array<{ project: string; runId: string; startedAt: string }>;
  counts: CountRow[];
  /** Only what is not a match. */
  fields: FieldRow[];
  leftOut: Array<{ key: string; reason: string }>;
  changedSince: Array<{ key: string; because: string }>;
  notChecked: Array<{ what: string; reason: string }>;
  notApplicable: Array<{ what: string; reason: string }>;
  deferred: Array<{ what: string; reason: DeferredReasonId; why: string; until: string }>;
  forReview: Array<{ record: string; key: string; values: Array<{ field: string; value: Value }> }>;
  totals: { records: number; fieldsCompared: number; different: number };
}

/** The check stopped before it compared anything: the message says what a person does next. */
export class AcceptanceStop extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AcceptanceStop';
  }
}
