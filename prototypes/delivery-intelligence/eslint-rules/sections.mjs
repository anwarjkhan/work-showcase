// Local lint rule for work packet 32: every link and every move to another screen goes through the helpers
// in components/sections (SectionLink, useSectionNav) with an address from `hrefs`, so a hidden screen can
// never be linked to by accident. Refuses next/link, router.push and router.replace, and a literal internal
// address, anywhere in app/ or components/ outside components/sections/ and app/not-found.tsx.
const SCREENS = ['agents', 'approvals', 'about', 'blueprint', 'deliverables', 'evidence', 'global', 'hierarchy', 'lifecycle', 'plan', 'roles', 'slides'];
const INTERNAL = new RegExp(`^/(${SCREENS.join('|')})(/|#|\\?|$)`);

const MESSAGE = {
  link: 'Use SectionLink from components/sections instead of next/link, so a link to a hidden screen is not drawn.',
  router: 'Use useSectionNav().push from components/sections instead of the router, so a hidden screen is never opened.',
  literal: 'Build the address with hrefs (lib/config/routes) instead of writing it out.',
};

const rule = {
  meta: { type: 'problem', schema: [], messages: MESSAGE },
  create(context) {
    const literal = (node, value) => {
      if (typeof value === 'string' && INTERNAL.test(value)) context.report({ node, messageId: 'literal' });
    };
    return {
      ImportDeclaration(node) {
        if (node.source.value === 'next/link') context.report({ node, messageId: 'link' });
      },
      CallExpression(node) {
        const c = node.callee;
        if (c.type === 'MemberExpression' && c.object.type === 'Identifier' && /^router$/i.test(c.object.name) && c.property.type === 'Identifier' && (c.property.name === 'push' || c.property.name === 'replace')) {
          context.report({ node, messageId: 'router' });
        }
      },
      Literal(node) {
        literal(node, node.value);
      },
      TemplateElement(node) {
        literal(node, node.value.cooked);
      },
    };
  },
};

const plugin = { rules: { 'no-raw-navigation': rule } };
export default plugin;
