export interface ScanRule {
  id: string;
  kind: string;
  re: RegExp;
  group?: number;
  skip?: (value: string) => boolean;
}
export interface ScanHit {
  rule: string;
  kind: string;
  line: number;
  length: number;
  print: string;
}
export interface ScanFinding extends ScanHit {
  where: string;
  current: boolean;
  versions: number;
  accepted: string | null;
}
export interface AllowEntry {
  rule: string;
  print: string;
  /** Path patterns where the value is accepted: `**` crosses folders, `*` does not, case counts. */
  paths?: string[];
  reason: string;
}
export declare const RULES: ScanRule[];
export declare function termRules(text: string): ScanRule[];
export declare function scanText(text: string, rules?: ScanRule[]): ScanHit[];
export declare function zipText(buffer: Buffer, depth?: number): { text: string; skipped: string[] };
export declare function globMatch(patterns: string[] | undefined, where: string): boolean;
export declare function scanRepository(
  root: string,
  options?: { rules?: ScanRule[]; allow?: AllowEntry[] },
): { counts: { files: number; commits: number }; findings: ScanFinding[]; unread: string[]; unusedAllow: AllowEntry[] };
