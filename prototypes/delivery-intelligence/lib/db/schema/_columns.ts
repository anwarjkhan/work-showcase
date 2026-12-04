/**
 * Shared column builders and re-exports, so every schema file uses the same
 * date and timestamp conventions.
 *
 * Dates and timestamps are read back as strings (`mode: 'string'`) because the
 * domain model in lib/types.ts uses ISO strings, never Date objects. Postgres
 * returns timestamptz as "2027-03-08 09:00:00+00"; DbSource converts that to
 * the model's "2027-03-08T09:00:00.000Z" form.
 */
import { boolean, date, timestamp } from 'drizzle-orm/pg-core';
import { recordSourceEnum } from './enums';

export {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  check,
} from 'drizzle-orm/pg-core';
export { core, app, sync, raw } from './enums';

/** IsoDate column: "YYYY-MM-DD". */
export const isoDate = (name: string) => date(name, { mode: 'string' });
/** IsoDateTime column: timestamp with time zone. */
export const isoTs = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/**
 * Columns every core table carries:
 * - source: which feed wrote the row;
 * - syncedAt: when it was last written;
 * - deletedAt: soft delete. DbSource reads only rows where deleted_at is null.
 */
export const lineage = () => ({
  source: recordSourceEnum('source').notNull(),
  syncedAt: isoTs('synced_at').notNull().defaultNow(),
  deletedAt: isoTs('deleted_at'),
});

/** Marks a boolean as non-null with a default, the common case. */
export const flag = (name: string, value = false) => boolean(name).notNull().default(value);
