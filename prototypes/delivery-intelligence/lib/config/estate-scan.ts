/** Limits of the Jira estate scan (work packet 08). Not to be confused with `estate.ts`, the blueprint's placeholder projects. */
export const ESTATE_SCAN = {
  /** Requests one run may send, retries included. The scan then stops and the next run carries on. */
  requestBudget: 5_000,
  /** A scan that stopped part-way can carry on for this long. After that a new one starts. */
  carryOnDays: 7,
} as const;
