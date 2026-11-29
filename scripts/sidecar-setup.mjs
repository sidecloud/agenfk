#!/usr/bin/env node
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { parse, stringify } from 'smol-toml';
import { dumpSidecarProfile, configureSidecarProfile, writeSidecarProfile } from './sidecar-profile.mjs';

export async function setupSidecarProfile({ itemId, destination, profile, context = '', executable = 'sidecar', cwd = process.cwd() }) {
    if (!destination) throw new Error('An explicit destination profile is required');
    const output = resolve(cwd, destination);
    if (profile && resolve(cwd, profile) === output) throw new Error('The generated profile must not overwrite its source');
    const defaultProfile = join(process.env.XDG_CONFIG_HOME || join(process.env.HOME || '', '.config'), 'sidecar', 'profile.toml');
    if (output === resolve(cwd, '.sidecar', 'profile.toml') || output === resolve(defaultProfile)) {
        throw new Error('The generated profile must not overwrite a default profile');
    }
    let dump = dumpSidecarProfile({ executable, profile, cwd });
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
    await writeSidecarProfile(output, text);
    return output;
}
