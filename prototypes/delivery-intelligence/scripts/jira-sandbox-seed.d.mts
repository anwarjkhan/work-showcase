export function seedSandbox(options: {
  project: string;
  dry?: boolean;
  confirmation?: string;
  env?: Record<string, string | undefined>;
  transport?: typeof fetch;
  log?: (value: string) => void;
}): Promise<{ created: Map<string, string>; blocked: Set<string> }>;
