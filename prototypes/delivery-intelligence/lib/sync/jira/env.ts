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
  /** `JIRA_BOARD_PROJECTS`: which projects each board belongs to. Unset means every board belongs to every project. */
  boardProjects?: Map<number, string[]>;
  auth: JiraAuth;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Jira Cloud's own rule: a capital, then capitals and digits, 2 to 10 in all. The keys go into JQL, so nothing looser. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const BOARD_ID = /^[1-9][0-9]*$/;
/** Only what would break sign-in or shows a bad paste. A colon would split the Basic pair in the wrong place. */
const EMAIL = /^[^\s\p{C}:@]+@[^\s\p{C}:@]+$/u;
/** No whitespace, control or invisible characters. */
const CREDENTIAL = /^[^\s\p{C}]+$/u;

/** The sync's own sign-in, and the estate scan's, which never stand in for each other. */
type Prefix = 'JIRA' | 'JIRA_DISCOVERY';
const methodVariables = (prefix: Prefix) => ({
  'api-token': [`${prefix}_EMAIL`, `${prefix}_API_TOKEN`],
  'client-credentials': [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`],
});
type Method = 'api-token' | 'client-credentials';

/** Reads one variable, adding to `problems` when it is missing or not valid. */
export type ReadRequired = (name: string, valid: (value: string) => boolean, hint: string) => string;

export function envReader(env: Readonly<Record<string, string | undefined>>, problems: string[]): { read: (name: string) => string; required: ReadRequired } {
  // Trimmed, because a .env file with Windows line ends can leave a carriage return on every value.
  const read = (name: string) => (env[name] ?? '').trim();
  return {
    read,
    required: (name, valid, hint) => {
      const value = read(name);
      if (value === '') problems.push(`${name} is missing`);
      else if (!valid(value)) problems.push(`${name} is not valid (${hint})`);
      return value;
    },
  };
}

export function readJiraEnv(env: Readonly<Record<string, string | undefined>> = process.env): JiraEnv {
  const problems: string[] = [];
  const { read, required } = envReader(env, problems);

  const items = (value: string) => [...new Set(value.split(',').map((item) => item.trim()))];
  const isBoardId = (item: string) => BOARD_ID.test(item) && Number.isSafeInteger(Number(item));

  const cloudId = required('JIRA_CLOUD_ID', (v) => UUID.test(v), 'it must be a UUID');
  const projectKeys = items(
    required('JIRA_PROJECT_KEYS', (v) => items(v).every((key) => PROJECT_KEY.test(key)), 'it must be comma-separated project keys in capitals'),
  );
  const boardText = read('JIRA_BOARD_IDS');
  const boardItems = boardText === '' ? [] : items(boardText);
  if (!boardItems.every(isBoardId)) problems.push('JIRA_BOARD_IDS is not valid (it must be comma-separated positive whole numbers)');

  const boardProjects = readBoardProjects(read('JIRA_BOARD_PROJECTS'), boardItems.filter(isBoardId).map(Number), projectKeys, problems);

  const makeAuth = readSignIn(read, required, 'JIRA', problems);
  if (problems.length > 0 || !makeAuth) throw new JiraError(`The Jira environment cannot be used: ${problems.join('; ')}.`);
  return { cloudId, projectKeys, boardIds: boardItems.map(Number), ...(boardProjects ? { boardProjects } : {}), auth: makeAuth() };
}

/** `12:PAY,13:PAY,20:CARD`. Every configured board must be in it, and it names only configured boards and projects. */
function readBoardProjects(text: string, boardIds: number[], projectKeys: string[], problems: string[]) {
  if (text === '') return undefined;
  const map = new Map<number, string[]>();
  for (const pair of text.split(',').map((p) => p.trim())) {
    const found = /^([1-9][0-9]*):([A-Z][A-Z0-9]{1,9})$/.exec(pair);
    if (!found) {
      problems.push('JIRA_BOARD_PROJECTS is not valid (it must be comma-separated board:PROJECT pairs, such as 12:PAY)');
      return undefined;
    }
    const [, board, project] = found;
    const id = Number(board);
    map.set(id, [...(map.get(id) ?? []), project!]);
  }
  if ([...map.keys()].some((id) => !boardIds.includes(id))) problems.push('JIRA_BOARD_PROJECTS names a board that is not in JIRA_BOARD_IDS');
  if (boardIds.some((id) => !map.has(id))) problems.push('JIRA_BOARD_PROJECTS does not name every board in JIRA_BOARD_IDS');
  if ([...map.values()].flat().some((key) => !projectKeys.includes(key))) problems.push('JIRA_BOARD_PROJECTS names a project that is not in JIRA_PROJECT_KEYS');
  return map;
}

/** The sign-in, made only when asked for. Null, with a problem added, when no method can be chosen. */
export function readSignIn(read: (name: string) => string, required: ReadRequired, prefix: Prefix, problems: string[]): (() => JiraAuth) | null {
  const method = chooseMethod(read, prefix, problems);
  if (method === 'api-token') {
    const email = required(`${prefix}_EMAIL`, (v) => EMAIL.test(v), 'it must be an email address');
    const apiToken = required(`${prefix}_API_TOKEN`, (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    return () => apiTokenAuth({ email, apiToken });
  }
  if (method === 'client-credentials') {
    const clientId = required(`${prefix}_CLIENT_ID`, (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    const clientSecret = required(`${prefix}_CLIENT_SECRET`, (v) => CREDENTIAL.test(v), 'it must not hold spaces or control characters');
    return () => clientCredentialsAuth({ clientId, clientSecret });
  }
  return null;
}

/** The method the `_AUTH` variable names, or else the one whose variables are set. Null, with a problem added, when that is not clear. */
function chooseMethod(read: (name: string) => string, prefix: Prefix, problems: string[]): Method | null {
  const variables = methodVariables(prefix);
  const chosen = read(`${prefix}_AUTH`);
  if (chosen === 'api-token' || chosen === 'client-credentials') return chosen;
  if (chosen !== '') {
    problems.push(`${prefix}_AUTH is not valid (it must be api-token or client-credentials)`);
    return null;
  }
  const apiToken = variables['api-token'].filter((name) => read(name) !== '');
  const clientCredentials = variables['client-credentials'].filter((name) => read(name) !== '');
  if (apiToken.length > 0 && clientCredentials.length > 0) {
    problems.push(`variables for both sign-in methods are set (${[...apiToken, ...clientCredentials].join(', ')}): set ${prefix}_AUTH to api-token or client-credentials`);
    return null;
  }
  if (apiToken.length > 0) return 'api-token';
  if (clientCredentials.length > 0) return 'client-credentials';
  problems.push(`the sign-in variables are missing (${variables['api-token'].join(' and ')}, or ${variables['client-credentials'].join(' and ')})`);
  return null;
}
