// Loads the app's TypeScript sources in plain Node, without a new dependency.
//
// The app's TS sources are loaded through Node's own type stripping
// (`module.stripTypeScriptTypes`, in "strip" mode: Node 26 removed "transform",
// so tsconfig sets `erasableSyntaxOnly` to keep enums and constructor parameter
// properties out of the code), wired in with synchronous module hooks
// (`module.registerHooks`) that also resolve the `@/` and `@local/terminology`
// aliases and extensionless imports the same way tsconfig and vitest.config do.
// Both APIs are built into Node >= 22.15 (package.json requires >= 22.12; the
// command says so if they are missing). JSX is not supported, so only .ts
// modules (no .tsx) may be on this path.
//
// Used by scripts/slides.mjs and scripts/jira-template.mjs.
import module from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PORTFOLIO_BUNDLE_ALIAS, syntheticBundleFile } from './data-source-alias.mjs';
import { TERMINOLOGY_ALIAS, terminologyOverrideFile } from './terminology-alias.mjs';

const CANDIDATES = ['', '.ts', '/index.ts', '.mjs', '.js'];

function resolveFile(base) {
  for (const ext of CANDIDATES) {
    const file = base + ext;
    if (ext === '' && !/\.(ts|mjs|js|cjs|json)$/.test(file)) continue;
    if (existsSync(file)) return file;
  }
  return null;
}

const isAppTs = (url) => url.startsWith('file:') && url.endsWith('.ts') && !url.includes('/node_modules/');

/**
 * Registers the hooks once.
 * @param {string} rootDir absolute path of the app folder
 * @param {(message: string) => never} fail prints a message and exits
 * @param {{ bundleFile?: string }} [options] `bundleFile`: the portfolio bundle `@di/portfolio-bundle` resolves to (default: the synthetic one)
 */
export function registerTsLoader(rootDir, fail, options = {}) {
  if (typeof module.registerHooks !== 'function' || typeof module.stripTypeScriptTypes !== 'function') {
    fail(`needs Node 22.15 or later for built-in TypeScript loading (this is ${process.version}).`);
  }

  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      let base = null;
      if (specifier === TERMINOLOGY_ALIAS) return { url: pathToFileURL(terminologyOverrideFile(rootDir)).href, format: 'module', shortCircuit: true };
      // Scripts (slides, snapshot) read the synthetic bundle unless they name another (the section check reads the build's own).
      if (specifier === PORTFOLIO_BUNDLE_ALIAS) return { url: pathToFileURL(options.bundleFile ?? syntheticBundleFile(rootDir)).href, format: 'module', shortCircuit: true };
      if (specifier.startsWith('@/')) base = path.join(rootDir, specifier.slice(2));
      else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL && isAppTs(context.parentURL)) {
        base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      }
      if (base) {
        const file = resolveFile(base);
        if (file) return { url: pathToFileURL(file).href, format: file.endsWith('.ts') ? 'module' : undefined, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (!isAppTs(url)) return nextLoad(url, context);
      const loaded = nextLoad(url, { ...context, format: 'module' });
      const source = module.stripTypeScriptTypes(String(loaded.source), { mode: 'strip', sourceUrl: url });
      return { format: 'module', source, shortCircuit: true };
    },
  });

  // stripTypeScriptTypes prints an ExperimentalWarning once; it is expected here.
  const emitWarning = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (text && text.includes('stripTypeScriptTypes')) return;
    emitWarning.call(process, warning, ...rest);
  };
}
