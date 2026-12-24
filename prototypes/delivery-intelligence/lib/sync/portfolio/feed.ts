import type { RawRow } from './checks';

export type PortfolioFile = 'investment_requests' | 'investment_request_links' | 'reported_status' | 'portfolio_nodes';

export interface PortfolioRows {
  /** Strings as sent, empty cells as null. */
  rows: RawRow[];
  /** rowNumbers[i] says where rows[i] is in its source: the line it starts on for a CSV file, the 1-based record number for any other transport. */
  rowNumbers: number[];
}

export interface PortfolioExtract {
  extractId: string;
  asOf: string;                                    // ISO 8601 UTC
  /** portfolio_nodes is absent when not sent. */
  files: Partial<Record<PortfolioFile, PortfolioRows>> & Pick<Record<PortfolioFile, PortfolioRows>, 'investment_requests' | 'investment_request_links' | 'reported_status'>;
  /** Things worth logging that do not stop the load, such as an unknown column. Each names its file. */
  notes: string[];
}

export type FeedResult =
  | { ok: true; extract: PortfolioExtract }
  | { ok: false; code: 'manifest' | 'structure' | 'transport'; message: string; details: string[] };

export interface PortfolioFeed {
  readonly kind: 'csv-folder' | 'pts-mcp';
  /** Transport and structure checks only (spec steps 2 and 4). Never row checks. */
  read(): Promise<FeedResult>;
}
