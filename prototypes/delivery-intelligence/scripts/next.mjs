#!/usr/bin/env node
// Runs the Next.js CLI with networking switched off (telemetry disabled and the
// offline guard preloaded). Cross-platform replacement for `VAR=1 next ...`.
import { spawn, spawnSync } from 'node:child_process';
import { readdir, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataSourceMode, loadDotEnv } from './data-source-alias.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const nextBin = require.resolve('next/dist/bin/next');
const guard = path.join(here, 'offline-guard.cjs');

// NODE_OPTIONS treats a backslash inside double quotes as an escape character,
// so a Windows path such as D:\dev\app\scripts\offline-guard.cjs would lose its
// separators. Escape backslashes and quotes so the path survives on every platform.
const quotedGuard = `"${guard.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// A database build bundles a snapshot. Next loads .env itself, but the snapshot
// runs before Next, so read DATA_SOURCE (and DATABASE_URL) from .env here too.
if (process.argv[2] === 'build') {
  const rootDir = path.join(here, '..');
  loadDotEnv(rootDir);
  let mode;
  try {
    mode = dataSourceMode();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (mode === 'db') {
    const result = spawnSync(process.execPath, [path.join(here, 'snapshot.mjs')], { cwd: rootDir, stdio: 'inherit' });
    if (result.status !== 0) {
      console.error('Build stopped: the database snapshot failed, so nothing was built.');
      process.exit(result.status ?? 1);
    }
  }
}

// The section switches must be sound for this build's own portfolios, or nothing is built.
if (process.argv[2] === 'build') {
  const check = spawnSync(process.execPath, [path.join(here, 'sections-check.mjs')], { cwd: path.join(here, '..'), stdio: 'inherit' });
  if (check.status !== 0) process.exit(check.status ?? 1);
}

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${quotedGuard}`].filter(Boolean).join(' '),
};

/**
 * Next.js names each static-export prefetch file by replacing "/" with "." in the
 * segment path, but on Windows that path uses "\\", so the dots become folders:
 * out/hierarchy/__next.hierarchy/__PAGE__.txt instead of
 * out/hierarchy/__next.hierarchy.__PAGE__.txt, and every client prefetch 404s.
 * Flatten any such folders after a build. A no-op where the names are already right.
 */
async function flattenSegmentFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('__next.')) {
      await flattenSegmentFiles(full);
      continue;
    }
    const moves = [];
    const walk = async (d, prefix) => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        if (e.isDirectory()) await walk(path.join(d, e.name), `${prefix}.${e.name}`);
        else moves.push([path.join(d, e.name), path.join(dir, `${prefix}.${e.name}`)]);
      }
    };
    await walk(full, entry.name);
    for (const [from, to] of moves) await rename(from, to);
    await rm(full, { recursive: true, force: true });
  }
}

const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', async (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  if (code === 0 && process.argv[2] === 'build' && process.platform === 'win32') {
    await flattenSegmentFiles(path.join(here, '..', 'out')).catch((err) => {
      console.error(`Could not flatten the export's prefetch files: ${err.message}`);
      process.exit(1);
    });
  }
  process.exit(code ?? 1);
});
