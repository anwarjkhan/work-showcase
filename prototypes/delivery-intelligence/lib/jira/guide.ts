/**
 * Writes the Jira admin build guide for the template, as Markdown, in the order
 * an admin builds it. Generated from `template.ts`; never edit the output by hand.
 */
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { CATEGORY_LABEL } from './labels';
import {
  AUTOMATIONS,
  CUSTOM_FIELDS,
  FIELD_KIND_LABEL,
  ISSUE_TYPES,
  LEVEL_NAMES,
  LINK_TYPES,
  REVIEW_ORDER,
  SANDBOX_TESTS,
  SPEC_CHANGES,
  SYSTEM_FIELDS,
  TEMPLATE_NAME,
  TEMPLATE_VERSION,
  WORKFLOWS,
  editableFieldsFor,
  readOnlyFieldsFor,
  type FieldWriter,
  type IssueTypeId,
} from './template';

const typeName = (id: IssueTypeId) => ISSUE_TYPES.find((t) => t.id === id)!.name;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const row = (cells: string[]) => `| ${cells.map(cell).join(' | ')} |`;
const table = (head: string[], rows: string[][]) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

const WRITER_LABEL: Record<FieldWriter, string> = {
  people: 'People',
  automation: 'Automation only',
  integration: 'Integrations only',
  'portfolio-feed': 'Portfolio feed only',
  transition: 'Transition screen',
};

export function buildGuide(): string {
  const s: string[] = [];
  s.push(`# ${TEMPLATE_NAME} Jira template: admin build guide`);
  s.push(
    `Template version ${TEMPLATE_VERSION}. Generated from \`prototypes/delivery-intelligence/lib/jira/template.ts\` by \`npm run jira:template -- guide\`. Do not edit by hand; change the template and regenerate.`,
  );
  s.push(
    'Build it in a **sandbox site first**, in a company-managed project. Phase 0 of the Jira Cloud data model spec closes when `npm run jira:template -- verify` passes against the sandbox exports and every sandbox test below behaves as written.',
  );

  s.push('## 0. Before you start');
  s.push(
    [
      '- **Plan.** Theme and Initiative are levels above Epic, which needs Jira Premium or Enterprise. On Standard, skip steps for those two types; Initiatives then come from the portfolio CSV (`portfolio_nodes.csv`).',
      '- **Epic level.** The template puts Tech Deliverable at the Epic level beside Epic. Check that your site lets a second type sit at the Epic level (Settings > Work items > Work type hierarchy). If it does not, put Tech Deliverable on its own level between Epic and Initiative and make Epics its children. Tell the developer: the sync then reads the Epic join from the parent as well as the Deliverable ID.',
      '- **Group.** Create the group `delivery-intel-integrations` and put only the integration service accounts in it (CI, release tool). Automation A8 uses it.',
      '- **Names matter.** The sync finds issue types, fields, statuses and link types by name. Use the names below exactly, and keep one of each: a duplicate name fails the check.',
    ].join('\n'),
  );

  // Issue types
  s.push('## 1. Issue types and hierarchy');
  s.push('Reuse the standard types where your site has them. Add the rest, then place each type at its level.');
  s.push(
    table(
      ['Issue type', 'Level', 'Parent', 'New?', 'Becomes', 'Purpose'],
      ISSUE_TYPES.map((t) => [t.name, LEVEL_NAMES[t.level], t.parents.map(typeName).join(', ') || '(top)', t.standard ? 'Reuse' : 'Create', t.mapsTo, t.purpose]),
    ),
  );

  // Fields
  s.push('## 2. Custom fields');
  s.push(
    'Create each field once, with one context limited to the issue types listed. Select lists get exactly these options, in this order. "Who writes it" decides the screens in step 5.',
  );
  s.push(
    table(
      ['Field', 'Type', 'Issue types (context)', 'Options or format', 'Who writes it', 'Maps to'],
      CUSTOM_FIELDS.map((f) => [
        f.name,
        FIELD_KIND_LABEL[f.kind],
        f.on.map(typeName).join(', '),
        // Semicolons: some stage names contain commas.
        f.options ? (f.options.length ? f.options.join('; ') : 'Your pods, one option each') : f.pattern ? `Matches ${f.pattern}` : '',
        WRITER_LABEL[f.writer],
        f.mapsTo,
      ]),
    ),
  );
  s.push(
    '**Outcome ID.** Jira Cloud has no built-in single-issue picker. Use a Short text field holding the Outcome\'s key (the check accepts it), or an approved app\'s issue picker if your site has one.',
  );
  s.push(
    '**Work Product Type.** The option decides the PDLC stage, so a Work Product has no PDLC Stage field. Each option belongs to one stage:',
  );
  s.push(table(['Stage', 'Work Product Type options'], PDLC_STAGES.map((st) => [st.name, st.workProducts.map((wp) => wp.label).join('; ')])));
  s.push('System fields the sync reads; put them on the screens of the types that use them:');
  s.push(SYSTEM_FIELDS.map((f) => `- **${f.name}**: ${f.mapsTo}.${'note' in f && f.note ? ` ${f.note}` : ''}`).join('\n'));

  // Statuses and workflows
  s.push('## 3. Statuses and workflows');
  s.push(
    'Create the statuses with the category shown; the sync reads the category, so teams may rename a status later without breaking progress figures, but the category must stay. Then build each workflow with exactly these transitions and no others. Only the Task workflow may keep an "any status" transition.',
  );
  for (const wf of WORKFLOWS) {
    s.push(`### ${wf.name} workflow`);
    s.push(`Issue types: ${wf.issueTypes.map(typeName).join(', ')}.`);
    s.push(table(['Status', 'Category', 'Sync reads it as'], wf.statuses.map((st) => [st.name, CATEGORY_LABEL[st.category], st.mapsTo ?? ''])));
    if (wf.createRules?.length) s.push(`On **Create**: ${wf.createRules.map((r) => `${r.text} (${r.enforcement})`).join(' ')}`);
    if (wf.transitions.length) {
      s.push(
        table(
          ['Transition', 'From', 'To', 'Rule', 'How'],
          wf.transitions.map((t) => [t.name, t.from, t.to, t.rules.map((r) => r.text).join(' ') || '', t.rules.map((r) => r.enforcement).join(', ')]),
        ),
      );
    } else {
      s.push('No transitions: an Evidence item is created in Recorded and stays there. Its result is a field.');
    }
  }
  s.push(
    '**How, in the tables above.** *validator*: a transition validator, so Jira refuses the move. *condition*: a transition condition, so the button is hidden. *transition-screen*: the transition shows a screen with the field and a Field required validator. *automation*: a rule in step 6 moves the item back and comments; Jira cannot block these natively. *structure*: there is no such transition.',
  );

  // Links
  s.push('## 4. Issue link types');
  s.push(table(['Link type', 'Outward', 'Inward', 'From', 'To', 'Maps to'], LINK_TYPES.map((l) => [l.name, l.outward, l.inward, l.from.map(typeName).join(', '), l.to.map(typeName).join(', '), l.mapsTo])));
  s.push('A Dependency is linked twice: the deliverable that provides it ("provides") and the one that needs it ("needs").');

  // Screens
  s.push('## 5. Screens');
  s.push(
    'One screen scheme per issue type. Create and edit screens carry the fields people write; view screens add the read-only ones. Fields written by automation, integrations or the portfolio feed go on **no** create or edit screen, which also stops edits through the REST API.',
  );
  s.push(
    table(
      ['Issue type', 'Create and edit', 'View only'],
      ISSUE_TYPES.map((t) => [t.name, editableFieldsFor(t.id).map((f) => f.name).join(', ') || '(system fields only)', readOnlyFieldsFor(t.id).map((f) => f.name).join(', ')]),
    ),
  );
  s.push('Transition screens: **Return Reason** on every "Return to" transition and on PDLC Review "Return"; **Rejection Reason** on Criterion "Reject".');

  // Automation
  s.push('## 6. Automation rules');
  s.push('Run them as the automation actor. Comments start with "[Delivery Intelligence]" so people and the sync can tell them apart.');
  for (const a of AUTOMATIONS) {
    s.push(`### ${a.id}. ${a.name}`);
    s.push(
      [
        `- **When:** ${a.trigger}`,
        ...(a.conditions.length ? [`- **If:** ${a.conditions.join('; ')}`] : []),
        `- **Then:** ${a.actions.join(' ')}`,
        `- **Why:** ${a.why}`,
      ].join('\n'),
    );
  }
  s.push('Review order per stage, for A1 and A2 (left to right; the last is the gate decision):');
  s.push(table(['Stage', 'Reviews in order'], REVIEW_ORDER.map((r) => [r.stage, r.order.join(' → ')])));

  // Verify
  s.push('## 7. Check the sandbox');
  s.push(
    [
      'Signed in to the sandbox as an admin, open each URL in the browser and save the response as the file named, all in one folder outside the repository:',
      '',
      table(
        ['File', 'URL (after https://YOUR-SITE.atlassian.net)'],
        [
          ['issuetypes.json', '/rest/api/3/issuetype'],
          ['fields.json', '/rest/api/3/field'],
          ['statuses.json', '/rest/api/3/status'],
          ['linktypes.json', '/rest/api/3/issueLinkType'],
          ['workflows.json', '/rest/api/3/workflows/search?expand=values.transitions&maxResults=50'],
        ],
      ),
      '',
      'Then, in `prototypes/delivery-intelligence`: `npm run jira:template -- verify --from <that folder>`. It reads the files only; it never calls Jira. Select options, field contexts, screens and automation are not in these exports, so the sandbox tests cover them.',
    ].join('\n'),
  );
  s.push('### Sandbox tests');
  s.push(table(['#', 'Do', 'Expect'], SANDBOX_TESTS.map((t) => [t.id, t.steps, t.expect])));

  s.push('## 8. Where this departs from the spec');
  s.push(SPEC_CHANGES.map((c) => `- ${c}`).join('\n'));

  return `${s.join('\n\n')}\n`;
}
