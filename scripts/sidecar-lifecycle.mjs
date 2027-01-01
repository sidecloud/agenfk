import { readFile, lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { writePrivateFileSync } from './private-file.mjs';

// Separate from config.json: registration must not overwrite concurrent server settings.
const registryPath = () => join(homedir(), '.agenfk', 'sidecar-profiles.json');
async function readRegistry() {
    try {
        const registry = JSON.parse(await readFile(registryPath(), 'utf8'));
        if (registry.version !== 1 || !Array.isArray(registry.profiles)
            || !registry.profiles.every(value => typeof value === 'string' && isAbsolute(value))) {
            throw new Error('Invalid Sidecar profile registry');
        }
        return registry;
    } catch (error) {
        if (error.code === 'ENOENT') return { version: 1, profiles: [] };
        throw error;
    }
}
export async function registerSidecarProfile(destination) {
    const registry = await readRegistry();
    registry.profiles = [...new Set([...registry.profiles, destination])];
    writePrivateFileSync(registryPath(), JSON.stringify(registry, null, 2));
}

export async function uninstallSidecarProfiles() {
    const registry = await readRegistry();
    let changed = false;
    const failures = [];
    for (const destination of registry.profiles) {
        try {
            // Never follow a replacement symlink to an unrelated profile.
            if (!(await lstat(destination)).isFile() || await realpath(destination) !== destination) {
                throw new Error('not a regular file at the registered canonical path');
            }
            const original = await readFile(destination, 'utf8');
            const { removeSidecarIntegration } = await import('./sidecar-profile.mjs');
            const cleaned = removeSidecarIntegration(original);
            if (cleaned !== original) {
                writePrivateFileSync(destination, cleaned);
                changed = true;
            }
        } catch (error) {
            if (error.code !== 'ENOENT') failures.push(`${destination}: ${error.message}`);
        }
    }
    // Keep the manifest for retries (and for profiles temporarily on unavailable disks).
    if (failures.length) throw new Error(`Sidecar profile cleanup incomplete: ${failures.join('; ')}`);
    return changed;
}
