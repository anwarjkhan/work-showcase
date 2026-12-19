// Node command for the Jira template (phase 0 of the Jira Cloud data model spec).
//
//   npm run jira:template -- guide [--out <file>]
//       Writes the admin build guide (default ../../jira/pm-simplification/BUILD.md)
//       and template.json beside it.
//
//   npm run jira:template -- verify --from <folder>
//       Checks a sandbox's exported configuration against the template. The
//       folder holds issuetypes.json, fields.json, statuses.json, linktypes.json
//       and (optionally) workflows.json, saved from the browser as the guide
//       describes. Exits 1 when any check fails: that is phase 0's gate.
//
// Neither mode calls Jira. The offline guard stays on, as for every command here.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultGuide = path.resolve(rootDir, '../../jira/pm-simplification/BUILD.md');

createRequire(import.meta.url)('./offline-guard.cjs');

function fail(message) {
  console.error(`jira:template: ${message}`);
  process.exit(1);
}

registerTsLoader(rootDir, fail);

const USAGE = 'usage: npm run jira:template -- guide [--out FILE]\n       npm run jira:template -- verify --from FOLDER';

const { values: args, positionals } = parseArgs({
  options: {
    out: { type: 'string' },
    from: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
  allowPositionals: true,
  strict: true,
});

const mode = positionals[0];
if (args.help || !mode) {
  console.log(USAGE);
  process.exit(args.help ? 0 : 1);
}

if (mode === 'guide') {
  const { buildGuide } = await import('@/lib/jira/guide');
  const template = await import('@/lib/jira/template');
  const out = path.resolve(args.out ?? defaultGuide);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, buildGuide(), 'utf8');
  const json = {
    name: template.TEMPLATE_NAME,
    version: template.TEMPLATE_VERSION,
    issueTypes: template.ISSUE_TYPES,
    customFields: template.CUSTOM_FIELDS,
    systemFields: template.SYSTEM_FIELDS,
    workflows: template.WORKFLOWS,
    linkTypes: template.LINK_TYPES,
    automations: template.AUTOMATIONS,
    reviewOrder: template.REVIEW_ORDER,
    sandboxTests: template.SANDBOX_TESTS,
  };
  const jsonOut = path.join(path.dirname(out), 'template.json');
  writeFileSync(jsonOut, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), out)} and ${path.relative(process.cwd(), jsonOut)}.`);
} else if (mode === 'verify') {
  if (!args.from) fail(`--from is required.\n${USAGE}`);
  const folder = path.resolve(args.from);
  if (!existsSync(folder)) fail(`no folder at ${folder}.`);
  const read = (name) => {
    const file = path.join(folder, name);
    if (!existsSync(file)) return undefined;
    try {
      return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch (err) {
      fail(`${name} is not valid JSON (${err.message}). Save the raw response, not the browser's formatted view.`);
    }
  };
  const { verifyExports, summarize } = await import('@/lib/jira/verify');
  const results = verifyExports({
    issuetypes: read('issuetypes.json'),
    fields: read('fields.json'),
    statuses: read('statuses.json'),
    linktypes: read('linktypes.json'),
    workflows: read('workflows.json'),
  });
  const mark = { pass: 'ok  ', warn: 'WARN', fail: 'FAIL' };
  let area = '';
  for (const r of results) {
    if (r.area !== area) {
      area = r.area;
      console.log(`\n${area}`);
    }
    console.log(`  ${mark[r.status]}  ${r.subject}${r.detail ? `: ${r.detail}` : ''}`);
  }
  const sum = summarize(results);
  console.log(`\n${sum.pass} passed, ${sum.warn} warnings, ${sum.fail} failed.`);
  console.log(sum.ok ? 'The exports match the template. Now walk the sandbox tests in the guide.' : 'Fix the failures in the sandbox, export again and rerun.');
  process.exit(sum.ok ? 0 : 1);
} else {
  fail(`unknown mode "${mode}".\n${USAGE}`);
}
