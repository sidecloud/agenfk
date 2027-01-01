#!/usr/bin/env node
// Preserve the layout used by the standalone hooks. No dependency resolution
// through the checkout, user home, or the Electron ASAR at runtime.
import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dest = join(root, 'packages/desktop/build/sidecar');

async function copy(file) {
  await mkdir(dirname(join(dest, file)), { recursive: true });
  await copyFile(join(root, file), join(dest, file));
}

for (const script of ['sidecar-hook', 'run-hook', 'mcp-enforcer', 'pr-hook']) {
  await copy('bin/agenfk-' + script + '.mjs');
}
await copy('packages/cli/package.json');
const options = { bundle: true, platform: 'node', target: 'node22', absWorkingDir: root };
await build({
  ...options, format: 'esm', entryPoints: ['scripts/sidecar-setup.mjs'],
  outfile: join(dest, 'scripts/sidecar-setup.mjs'),
});
await build({
  ...options, format: 'cjs', outbase: root, outdir: dest,
  entryPoints: [
    'packages/cli/bin/agenfk.js',
    'packages/server/dist/agent-runs/activeWork.js',
    'packages/server/dist/agent-runs/claude-events.js',
  ],
});
