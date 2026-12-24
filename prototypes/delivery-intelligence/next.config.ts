import path from 'node:path';
import type { NextConfig } from 'next';
import { clockModeFor, dataSourceMode, loadDotEnv, PORTFOLIO_BUNDLE_ALIAS, portfolioBundleFile } from './scripts/data-source-alias.mjs';
import { sectionsPreview, sectionsProfile } from './scripts/sections-profile.mjs';
import { TERMINOLOGY_ALIAS, terminologyOverrideFile } from './scripts/terminology-alias.mjs';

// No network at build or run time: opt out of Next.js telemetry before the
// build initialises it. (scripts/next.mjs also sets this for every command.)
process.env.NEXT_TELEMETRY_DISABLED = '1';

const rootDir = process.cwd();
const overrideFile = terminologyOverrideFile(rootDir);

// DATA_SOURCE picks the portfolio bundle; APP_CLOCK picks the clock. Both are
// fixed at build time and reach the browser bundle through `env` below.
loadDotEnv(rootDir);
const dataSource = dataSourceMode();
// The section-switch profile and the preview flag are checked here, so a bad value stops the build.
const sectionsProfileName = sectionsProfile(dataSource);
const sectionsPreviewFlag = sectionsPreview();
const bundleFile = portfolioBundleFile(rootDir, dataSource);
const toTurbopackPath = (file: string) => `./${path.relative(rootDir, file).split(path.sep).join('/')}`;

const nextConfig: NextConfig = {
  // Fully static: `next build` writes plain files to out/ for internal hosting.
  output: 'export',
  // Each route becomes <route>/index.html, which any static file server serves.
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // `next dev` would otherwise write an AGENTS.md into the project folder.
  agentRules: false,
  env: {
    DATA_SOURCE: dataSource,
    APP_CLOCK: clockModeFor(dataSource),
    NEXT_PUBLIC_SECTIONS_PROFILE: sectionsProfileName,
    NEXT_PUBLIC_SECTIONS_PREVIEW: sectionsPreviewFlag,
  },
  turbopack: {
    root: rootDir,
    resolveAlias: {
      // Turbopack wants a project-relative path here.
      [TERMINOLOGY_ALIAS]: toTurbopackPath(overrideFile),
      [PORTFOLIO_BUNDLE_ALIAS]: toTurbopackPath(bundleFile),
    },
  },
  // Only used with `next build --webpack`; kept so both bundlers agree.
  webpack(config: { resolve: { alias: Record<string, string> } }) {
    config.resolve.alias[TERMINOLOGY_ALIAS] = overrideFile;
    config.resolve.alias[PORTFOLIO_BUNDLE_ALIAS] = bundleFile;
    return config;
  },
};

export default nextConfig;
