#!/usr/bin/env node
import { resolve, dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, realpath, lstat } from 'node:fs/promises';
import { parse, stringify } from 'smol-toml';
import { dumpSidecarProfile, configureSidecarProfile, writeSidecarProfile } from './sidecar-profile.mjs';

import { registerSidecarProfile } from './sidecar-lifecycle.mjs';

export async function setupSidecarProfile({ itemId, destination, profile, context = '', executable = 'sidecar', cwd = process.cwd(), requireInitialPrompt = true }) {
    if (!destination) throw new Error('An explicit destination profile is required');
    const output = resolve(cwd, destination);
    if (profile && resolve(cwd, profile) === output) throw new Error('The generated profile must not overwrite its source');
    const defaultProfile = join(process.env.XDG_CONFIG_HOME || join(process.env.HOME || '', '.config'), 'sidecar', 'profile.toml');
    if (output === resolve(cwd, '.sidecar', 'profile.toml') || output === resolve(defaultProfile)) {
        throw new Error('The generated profile must not overwrite a default profile');
    }
    // Resolve parent symlinks too: lexical comparisons alone can overwrite a source.
    const canonical = async value => {
        try { return await realpath(value); } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            const parent = dirname(value);
            if (parent === value) return value;
            return join(await canonical(parent), basename(value));
        }
    };
    const canonicalOutput = await canonical(output);
    const protectedPaths = [resolve(cwd, '.sidecar', 'profile.toml'), resolve(defaultProfile), ...(profile ? [resolve(cwd, profile)] : [])];
    for (const protectedPath of protectedPaths) {
        if (canonicalOutput === await canonical(protectedPath)) throw new Error('The generated profile must not overwrite a source or default profile');
    }
    try {
        const info = await lstat(output);
        if (!info.isFile()) throw new Error('The generated profile destination must be a regular file');
        const existing = parse(await readFile(output, 'utf8'));
        if (![1, 2].includes(existing.agenfk_sidecar?.version)) throw new Error('Refusing to overwrite an unmanaged profile');
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    let dump = dumpSidecarProfile({ executable, profile, cwd, requireInitialPrompt });
    if (profile) {
        try {
            const source = parse(await readFile(resolve(cwd, profile), 'utf8'));
            if (source.agenfk_sidecar) {
                const effective = parse(dump);
                effective.agenfk_sidecar = source.agenfk_sidecar;
                dump = stringify(effective);
            }
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    const text = configureSidecarProfile(dump, {
        node: process.execPath,
        hook: join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agenfk-sidecar-hook.mjs'),
        itemId, context,
    });
    // Register first so a failed/interrupted write cannot leave undiscoverable hooks.
    await registerSidecarProfile(canonicalOutput);
    await writeSidecarProfile(output, text);
    return output;
}
