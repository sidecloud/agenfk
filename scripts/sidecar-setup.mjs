#!/usr/bin/env node
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dumpSidecarProfile, configureSidecarProfile, writeSidecarProfile } from './sidecar-profile.mjs';

export async function setupSidecarProfile({ itemId, destination, profile, context = '', executable = 'sidecar', cwd = process.cwd() }) {
    if (!destination) throw new Error('An explicit destination profile is required');
    const output = resolve(cwd, destination);
    if (profile && resolve(cwd, profile) === output) throw new Error('The generated profile must not overwrite its source');
    const dump = dumpSidecarProfile({ executable, profile, cwd });
    const text = configureSidecarProfile(dump, {
        node: process.execPath,
        hook: join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agenfk-sidecar-hook.mjs'),
        itemId, context,
    });
    await writeSidecarProfile(output, text);
    return output;
}
