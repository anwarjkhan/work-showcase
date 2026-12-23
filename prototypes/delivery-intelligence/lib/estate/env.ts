/** Reads the estate scan's Jira settings. They are its own: a missing one is never taken from the sync's. */
import type { JiraAuth } from '@/lib/sync/jira/client';
import { envReader, readSignIn, UUID } from '@/lib/sync/jira/env';
import { JiraError } from '@/lib/sync/jira/errors';
import { ESTATE_SCOPES } from './client';

export interface EstateEnv {
  cloudId: string;
  auth: JiraAuth;
  /** Scopes the scan uses that the operator did not list. What needs them will be not read. */
  missingScopes: string[];
}

const items = (value: string) => value.split(/[\s,]+/).filter((item) => item !== '');

/**
 * The scope list is what the operator says the token has. Nothing here can see what it really has,
 * so this catches a token made with the wrong scopes only when its list was copied faithfully.
 */
export function readEstateEnv(env: Readonly<Record<string, string | undefined>> = process.env): EstateEnv {
  const problems: string[] = [];
  const { read, required } = envReader(env, problems);
  const cloudId = required('JIRA_DISCOVERY_CLOUD_ID', (v) => UUID.test(v), 'it must be a UUID');
  const scopes = items(required('JIRA_DISCOVERY_SCOPES', (v) => items(v).length > 0 && items(v).every((s) => /^read:[a-z0-9:._-]+$/.test(s)), 'every scope must start with read:, because the scan must not be able to change Jira'));
  const makeAuth = readSignIn(read, required, 'JIRA_DISCOVERY', problems);
  if (problems.length > 0 || !makeAuth) throw new JiraError(`The estate scan's environment cannot be used: ${problems.join('; ')}.`);
  return { cloudId, auth: makeAuth(), missingScopes: ESTATE_SCOPES.filter((s) => !scopes.includes(s)) };
}
