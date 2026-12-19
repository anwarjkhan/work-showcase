/**
 * One typed record per PTS CSV file, as the row checkers return them. Column
 * names are the file's snake_case headers in camelCase. Dates are `YYYY-MM-DD`
 * and timestamps are `YYYY-MM-DDTHH:MM:SSZ`, both held as strings.
 */
import type { ActivityRisk, InvestmentRequest, PmNodeLevel, RagStatus } from '@/lib/types';

export type InvestmentRequestRoute = InvestmentRequest['route'];
export type InvestmentRequestStatus = InvestmentRequest['status'];

/** investment_requests.csv */
export interface InvestmentRequestRecord {
  irRef: string;
  title: string;
  objective: string | null;
  /** Lower-cased and trimmed. */
  ownerEmail: string;
  activityRisk: ActivityRisk;
  route: InvestmentRequestRoute;
  status: InvestmentRequestStatus;
  approvedOn: string | null;
  ptsUpdatedAt: string;
  /** Not in the spec: to confirm with the PTS owner. */
  theme: string | null;
}

export type LinkTargetType = 'initiative' | 'deliverable' | 'node';

/** investment_request_links.csv */
export interface InvestmentRequestLinkRecord {
  irRef: string;
  targetType: LinkTargetType;
  targetRef: string;
}

export type ReportedStatusTargetType = 'investment_request' | 'initiative' | 'deliverable' | 'node';

/** reported_status.csv */
export interface ReportedStatusRecord {
  targetType: ReportedStatusTargetType;
  targetRef: string;
  periodEnd: string;
  rag: RagStatus;
  commentary: string | null;
  forecastEnd: string | null;
  /** Lower-cased and trimmed. */
  reportedByEmail: string;
  reportedAt: string;
}

/** portfolio_nodes.csv (optional file) */
export interface PortfolioNodeRecord {
  nodeRef: string;
  level: PmNodeLevel;
  name: string;
  parentRef: string | null;
  /** Lower-cased and trimmed. */
  ownerEmail: string;
  plannedStart: string | null;
  plannedEnd: string | null;
}

/** manifest.csv: one row per data file. */
export interface ManifestRecord {
  extractId: string;
  asOf: string;
  file: string;
  rowCount: number;
  sha256: string;
}
