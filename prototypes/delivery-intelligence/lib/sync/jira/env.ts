/**
 * Reads the Jira settings from the environment: the only place they come from.
 * Every problem is reported in one message that names variables and never
 * quotes a value, since a value pasted into the wrong variable may be a secret.
 * The result holds a ready `JiraAuth`, not the secrets.
 */
import { apiTokenAuth, clientCredentialsAuth } from './auth';
import type { JiraAuth } from './client';
import { JiraError } from './errors';

export interface JiraEnv {
  cloudId: string;
  projectKeys: string[];
  /** Empty means no sprints are read. */
  boardIds: number[];
  auth: JiraAuth;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Jira Cloud's own rule: a capital, then capitals and digits, 2 to 10 in all. The keys go into JQL, so nothing looser. */
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const BOARD_ID = /^[1-9][0-9]*$/;
/** Only what would break sign-in or shows a bad paste. A colon would split the Basic pair in the wrong place. */
const EMAIL = /^[^\s\p{C}:@]+@[^\s\p{C}:@]+$/u;
/** No whitespace, control or invisible characters. */
const CREDENTIAL = /^[^\s\p{C}]+$/u;

const METHOD_VARIABLES = {
  'api-token': ['JIRA_EMAIL', 'JIRA_API_TOKEN'],
  'client-credentials': ['JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET'],
} as const;
type Method = keyof typeof METHOD_VARIABLES;

export function readJiraEnv(env: Readonly<Record<string, string | undefined>> = process.env): JiraEnv {
  const problems: string[] = [];
  // Trimmed, because a .env file with Windows line ends can leave a carriage return on every value.
  const read = (name: string) => (env[name] ?? '').trim();

  function required(name: string, valid: (value: string) => boolean, hint: string): string {
    const value = read(name);
    if (value === '') problems.push(`${name} is missing`);
    else if (!valid(value)) problems.push(`${name} is not valid (${hint})`);
    return value;
  }

  const items = (value: string) => [...new Set(value.split(',').map((item) => item.trim()))];
  const isBoardId = (item: string) => BOARD_ID.test(item) && Number.isSafeInteger(Number(item));

  const cloudId = required('JIRA_CLOUD_ID', (v) => UUID.test(v), 'it must be a UUID');
  const projectKeys = items(
    required('JIRA_PROJECT_KEYS', (v) => items(v).every((key) => PROJECT_KEY.test(key)), 'it must be comma-separated project keys in capitals'),
  );
  const boardText = read('JIRA_BOARD_IDS');
  const boardItems = boardText === '' ? [] : items(boardText);
  if (!boardItems.every(isBoardId)) problems.push('JIRA_BOARD_IDS is not valid (it must be comma-separated positive whole numbers)');

  const method = chooseMethod(read, problems);
  let makeAuth: (() => JiraAuth) | null = null;
  if (method === 'api-token') {
    const email = required('JIRA_EMAIL', (v) => EMAIL.test(v), 'it must be an email address');
    const apiToken = required('JIRA_API_TOKEN', (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    makeAuth = () => apiTokenAuth({ email, apiToken });
  } else if (method === 'client-credentials') {
    const clientId = required('JIRA_CLIENT_ID', (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    const clientSecret = required('JIRA_CLIENT_SECRET', (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    makeAuth = () => clientCredentialsAuth({ clientId, clientSecret });
  }

  if (problems.length > 0 || !makeAuth) throw new JiraError(`The Jira environment cannot be used: ${problems.join('; ')}.`);
  return { cloudId, projectKeys, boardIds: boardItems.map(Number), auth: makeAuth() };
}

/** The method `JIRA_AUTH` names, or else the one whose variables are set. Null, with a problem added, when that is not clear. */
function chooseMethod(read: (name: string) => string, problems: string[]): Method | null {
  const chosen = read('JIRA_AUTH');
  if (chosen === 'api-token' || chosen === 'client-credentials') return chosen;
  if (chosen !== '') {
    problems.push('JIRA_AUTH is not valid (it must be api-token or client-credentials)');
    return null;
  }
  const apiToken = METHOD_VARIABLES['api-token'].filter((name) => read(name) !== '');
  const clientCredentials = METHOD_VARIABLES['client-credentials'].filter((name) => read(name) !== '');
  if (apiToken.length > 0 && clientCredentials.length > 0) {
    problems.push(`variables for both sign-in methods are set (${[...apiToken, ...clientCredentials].join(', ')}): set JIRA_AUTH to api-token or client-credentials`);
    return null;
  }
  if (apiToken.length > 0) return 'api-token';
  if (clientCredentials.length > 0) return 'client-credentials';
  problems.push('the sign-in variables are missing (JIRA_EMAIL and JIRA_API_TOKEN, or JIRA_CLIENT_ID and JIRA_CLIENT_SECRET)');
  return null;
}
