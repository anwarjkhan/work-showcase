/**
 * Reads the screens' source and reports the test ids they render and the blocks
 * that carry none. Used by lib/config/sections.test.ts only: it needs the
 * TypeScript compiler, so nothing in the app may import it.
 *
 * Rules (work packet 32, section 2):
 *  - every id is lower case words joined by hyphens;
 *  - an id built from a template is accepted only when its static start is a listed prefix,
 *    and an id built from anything else (a condition, a call, another variable) is refused;
 *    passing a `testId` prop down is fine, because the caller's own literal is read;
 *  - a Card, Section, section, footer, details or aside with no id of its own, whose
 *    nearest ancestor with an id is a screen body or does not exist in the file, is a
 *    top-level block and must have one.
 */
import ts from 'typescript';

export interface ScannedId {
  file: string;
  line: number;
  kind: 'literal' | 'prefix' | 'pass-through' | 'refused';
  /** The id, the static prefix or the refused expression. */
  value: string;
}

export interface UnmarkedBlock {
  file: string;
  line: number;
  tag: string;
  title: string;
}

export const BLOCK_TAGS: ReadonlySet<string> = new Set(['Card', 'Section', 'section', 'footer', 'details', 'aside']);
const ID_ATTRIBUTES: ReadonlySet<string> = new Set(['data-testid', 'testId']);
/** An id on a screen's own root. A block below it, with no id of its own, is top level. */
const isScreenBody = (id: string): boolean => id.endsWith('-screen');

export const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function idOf(attr: ts.JsxAttribute, file: string, line: number): ScannedId | null {
  const init = attr.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return { file, line, kind: 'literal', value: init.text };
  if (!ts.isJsxExpression(init) || !init.expression) return null;
  const e = init.expression;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { file, line, kind: 'literal', value: e.text };
  if (ts.isTemplateExpression(e)) {
    const prefix = e.head.text;
    // `${testId}-suffix` extends an id the caller already names.
    if (prefix === '' && e.templateSpans[0] && ts.isIdentifier(e.templateSpans[0].expression) && e.templateSpans[0].expression.text === 'testId') return { file, line, kind: 'pass-through', value: e.getText() };
    return prefix === '' ? { file, line, kind: 'refused', value: e.getText() } : { file, line, kind: 'prefix', value: prefix };
  }
  if (ts.isIdentifier(e) && e.text === 'testId') return { file, line, kind: 'pass-through', value: 'testId' };
  return { file, line, kind: 'refused', value: e.getText() };
}

export function scanSource(file: string, text: string): { ids: ScannedId[]; unmarked: UnmarkedBlock[] } {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const ids: ScannedId[] = [];
  const unmarked: UnmarkedBlock[] = [];
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;

  const visit = (node: ts.Node, shielded: boolean): void => {
    let next = shielded;
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (opening) {
      let screenBody = false;
      let hasId = false;
      for (const a of opening.attributes.properties) {
        if (!ts.isJsxAttribute(a) || !ID_ATTRIBUTES.has(a.name.getText())) continue;
        hasId = true;
        const found = idOf(a, file, lineOf(a)) ?? { file, line: lineOf(a), kind: 'refused' as const, value: a.getText() };
        ids.push(found);
        if (found.kind === 'literal' && isScreenBody(found.value)) screenBody = true;
      }
      const tag = opening.tagName.getText();
      if (BLOCK_TAGS.has(tag) && !hasId && !shielded) {
        const title = opening.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === 'title');
        unmarked.push({ file, line: lineOf(opening), tag, title: title?.initializer?.getText().slice(0, 60) ?? '' });
      }
      // Below an element with an id that is not a screen body, blocks sit inside a marked block.
      if (hasId && !screenBody) next = true;
    }
    ts.forEachChild(node, (c) => visit(c, next));
  };
  visit(sf, false);
  return { ids, unmarked };
}
