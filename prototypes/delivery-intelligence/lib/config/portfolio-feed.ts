/** Sample defaults, replaced at onboarding. Only initialise the example portfolio when absent. */
export const PORTFOLIO_FEED = {
  defaultPortfolioId: 'pf-ccr',
  /** An import pauses when a file would lose more than this share of its records. */
  maxDeletionShare: 0.1,
  /**
   * An extract is rejected when a file has more than `maxRejectedRows` rows that fail their checks and they are more
   * than this share of the file, or when every row fails. Up to five bad rows are normal, as in the Jira sync's pause.
   */
  maxRejectedShare: 0.1,
  maxRejectedRows: 5,
  maxFileBytes: 20 * 1024 * 1024,
  /** An extract whose as-of is this many minutes old or more is stale: 26 hours, a daily feed with two hours' grace. */
  staleAfterMinutes: 1560,
} as const;

/**
 * The column of the PTS extract that will carry the deliverable owner (decision 18; packet 15, `owner-pts`). A seam,
 * set when the firm's extract adds it. While no file the extract's manifest lists has a column of this name, the
 * acceptance check defers the deliverable owner; once one does, the owner is compared like any other PTS field.
 */
export const PTS_OWNER_COLUMN = 'Deliverable Owner';
