export function seedSandbox(options: {
  project: string;
  dry?: boolean;
  confirmation?: string;
  site?: string;
  env?: Record<string, string | undefined>;
  transport?: typeof fetch;
  log?: (value: string) => void;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ created: Map<string, string>; blocked: Set<string> }>;
