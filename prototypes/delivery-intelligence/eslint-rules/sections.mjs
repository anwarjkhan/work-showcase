// Local lint rule for work packet 32: every link and every move to another screen goes through the helpers
// in components/sections (SectionLink, useSectionNav) with an address from `hrefs`, so a hidden screen can
// never be linked to by accident. It looks at app/, components/ and the .tsx files of lib/, less
// components/sections/ and app/not-found.tsx, and refuses:
//  - next/link, however it is brought in (import, re-export, import(), require, with or without ".js");
//  - useRouter, redirect and permanentRedirect from next/navigation, so a router under any name is refused;
//  - writing to the browser's location (its fragment aside), location.assign and location.replace, and window.open,
//    history.pushState and history.replaceState to an address from `hrefs`;
//  - an address of a screen written out: whole, relative, in a template or joined from pieces;
//  - a plain <a> or <area> to an address from `hrefs` or `navHref`, or a <form> sent to one.
// It reads one file at a time, so an address handed over in a prop is not followed.
const SCREENS = ['agents', 'approvals', 'about', 'blueprint', 'deliverables', 'evidence', 'global', 'hierarchy', 'lifecycle', 'plan', 'roles', 'slides'];
const INTERNAL = new RegExp(`^(\\.{0,2}/)+(${SCREENS.join('|')})(/|#|\\?|$)`);
const LINK = /^next\/link(\.js)?$/;
const NAVIGATION = /^next\/(navigation|router)(\.js)?$/;
const MOVES = ['useRouter', 'redirect', 'permanentRedirect'];
const OUTSIDE = /^(#|[a-z]+:)/i;

const MESSAGE = {
  link: 'Use SectionLink from components/sections instead of next/link, so a link to a hidden screen is not drawn.',
  router: 'Use useSectionNav().push from components/sections instead of the router, so a hidden screen is never opened.',
  location: 'Use useSectionNav().push from components/sections instead of the browser location, so a hidden screen is never opened.',
  literal: 'Build the address with hrefs (lib/config/routes) instead of writing it out.',
  anchor: 'Use SectionLink from components/sections instead of a plain link, so a link to a hidden screen is not drawn.',
};

/** Something only known when the app runs. */
const UNKNOWN = '\u0000';
/** The text of an expression, with UNKNOWN for each piece that is not written out. */
function textOf(node) {
  if (node.type === 'Literal') return String(node.value);
  if (node.type === 'TemplateLiteral') return node.quasis.map((q, i) => q.value.cooked + (node.expressions[i] ? textOf(node.expressions[i]) : '')).join('');
  if (node.type === 'BinaryExpression' && node.operator === '+') return textOf(node.left) + textOf(node.right);
  return UNKNOWN;
}

const GLOBALS = ['window', 'globalThis', 'self'];
const isGlobal = (n) => n.type === 'Identifier' && GLOBALS.includes(n.name);
const isHistory = (n) => (n.type === 'Identifier' && n.name === 'history') || (n.type === 'MemberExpression' && isGlobal(n.object) && n.property.name === 'history');
const isLocation = (n) => (n.type === 'Identifier' && n.name === 'location') || (n.type === 'MemberExpression' && n.object.type === 'Identifier' && ['window', 'document', 'globalThis', 'self'].includes(n.object.name) && n.property.name === 'location');

/** Does the expression read an address from `hrefs` or `navHref`, itself or through a constant of the same file? */
function readsHref(node, scope, deep = true) {
  if (!node || typeof node.type !== 'string') return false;
  if (node.type === 'Identifier') {
    if (node.name === 'hrefs' || node.name === 'navHref') return true;
    for (let s = scope; deep && s; s = s.upper) {
      const init = s.set.get(node.name)?.defs[0]?.node.init;
      if (init) return readsHref(init, scope, false);
    }
    return false;
  }
  return Object.entries(node).some(([key, v]) => key !== 'parent' && (Array.isArray(v) ? v.some((x) => readsHref(x, scope, deep)) : readsHref(v, scope, deep)));
}

const rule = {
  meta: { type: 'problem', schema: [], messages: MESSAGE },
  create(context) {
    const report = (node, messageId) => context.report({ node, messageId });
    /** A module brought in: `names` are what is taken from it, or null for all of it. */
    const brought = (node, source, names) => {
      if (typeof source !== 'string') return;
      if (LINK.test(source)) report(node, 'link');
      if (NAVIGATION.test(source) && (names === null || names.some((n) => MOVES.includes(n)))) report(node, 'router');
    };
    const nameOf = (n) => n?.name ?? n?.value;
    /** An address written out. Only the outermost text is judged, and module names are not addresses. */
    const address = (node) => {
      const p = node.parent;
      if (p.type === 'TemplateLiteral' || (p.type === 'BinaryExpression' && p.operator === '+')) return;
      if (/^(Import|Export|TSImport|TSExternal)/.test(p.type) || p.type === 'TSLiteralType') return;
      const text = textOf(node);
      if (INTERNAL.test(text) || text.startsWith(`/${UNKNOWN}`) || text.split(UNKNOWN).some((piece) => INTERNAL.test(piece))) report(node, 'literal');
    };
    return {
      ImportDeclaration: (node) => brought(node, node.source.value, node.specifiers.map((s) => (s.type === 'ImportNamespaceSpecifier' ? MOVES[0] : nameOf(s.imported)))),
      ExportNamedDeclaration: (node) => node.source && brought(node, node.source.value, node.specifiers.map((s) => nameOf(s.local))),
      ExportAllDeclaration: (node) => brought(node, node.source.value, null),
      ImportExpression: (node) => brought(node, node.source.value, null),
      CallExpression(node) {
        const c = node.callee;
        if (c.type === 'Identifier' && c.name === 'require') brought(node, node.arguments[0]?.value, null);
        if (c.type === 'MemberExpression' && isLocation(c.object) && ['assign', 'replace'].includes(nameOf(c.property))) report(node, 'location');
        // A window opened, or the history moved, to an address from `hrefs` (a fragment changed in place is not).
        if (c.type === 'MemberExpression') {
          const what = nameOf(c.property);
          const url = what === 'open' && isGlobal(c.object) ? node.arguments[0] : ['pushState', 'replaceState'].includes(what) && isHistory(c.object) ? node.arguments[2] : null;
          if (url && readsHref(url, context.sourceCode.getScope(node))) report(node, 'location');
        }
      },
      AssignmentExpression(node) {
        const to = node.left;
        if (isLocation(to) || (to.type === 'MemberExpression' && isLocation(to.object) && nameOf(to.property) !== 'hash')) report(node, 'location');
      },
      Literal: (node) => typeof node.value === 'string' && address(node),
      TemplateLiteral: address,
      BinaryExpression: (node) => node.operator === '+' && address(node),
      JSXAttribute(node) {
        // A plain <a> or image-map <area> to an address, and a <form> sent to one.
        const element = node.parent.name.name;
        const target = element === 'form' ? 'action' : element === 'a' || element === 'area' ? 'href' : null;
        if (node.name.name !== target || !node.value) return;
        if (node.value.type === 'Literal') {
          if (!OUTSIDE.test(node.value.value) && !INTERNAL.test(node.value.value)) report(node, 'anchor');
        } else if (readsHref(node.value.expression, context.sourceCode.getScope(node))) report(node, 'anchor');
      },
    };
  },
};

const plugin = { rules: { 'no-raw-navigation': rule } };
export default plugin;
