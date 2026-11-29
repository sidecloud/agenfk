import { parse, stringify } from 'smol-toml';
import { spawnSync } from 'node:child_process';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

const EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd'];

export function configureSidecarProfile(text, { node, hook, itemId, context = '' }) {
    if (!isAbsolute(node) || !isAbsolute(hook)) throw new Error('Sidecar hook executables must be absolute');
    if (!itemId || typeof itemId !== 'string') throw new Error('An explicit card is required');
    const profile = parse(text);
    const ownership = profile.agenfk_sidecar;
    if (ownership?.base_inline !== undefined) {
        profile.instructions ??= {};
        profile.instructions.inline = ownership.base_inline;
    }
    const previousCommands = ownership?.commands ?? [];
    const baseInline = profile.instructions?.inline ?? '';
    const hooks = profile.hooks ?? { version: 1 };
    if (hooks.version !== 1) throw new Error('Unsupported Sidecar hook version');
    for (const event of EVENTS) {
        const existing = hooks[event] ?? [];
        if (!Array.isArray(existing)) throw new Error(`Invalid hooks.${event}`);
        const unrelated = existing.filter(handler => !(Array.isArray(handler.command)
            && ((handler.command[0] === node && handler.command[1] === hook)
                || previousCommands.some(command => JSON.stringify(command) === JSON.stringify(handler.command)))));
        const handler = {
            command: [node, hook, itemId],
            timeout_ms: 60000,
            on_error: event === 'PreToolUse' ? 'deny' : event === 'Stop' ? 'accept' : 'warn',
            agents: event === 'SessionEnd' ? ['root'] : ['root', 'subagent'],
        };
        if (event === 'PreToolUse') handler.tools = ['write', 'edit', 'read', 'bash'];
        hooks[event] = [...unrelated, handler];
        if (hooks[event].length > 16) throw new Error(`Too many ${event} handlers`);
    }
    profile.hooks = hooks;
    profile.agenfk_sidecar = { version: 1, base_inline: baseInline, commands: [[node, hook, itemId]] };
    if (context) {
        profile.instructions ??= {};
        const block = `AgEnFK card: ${itemId}\n${context}`;
        const previous = profile.instructions.inline ?? '';
        if (!previous.endsWith(block)) profile.instructions.inline = previous ? `${previous}\n\n${block}` : block;
    }
    return stringify(profile);
}

export function dumpSidecarProfile({ executable = 'sidecar', profile, cwd }) {
    const args = [...(profile ? ['-c', profile] : []), 'profile', 'dump'];
    const result = spawnSync(executable, args, { cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr ?? 'Sidecar profile dump failed');
    parse(result.stdout);
    return result.stdout;
}

export async function writeSidecarProfile(destination, text) {
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
    const file = await open(temporary, 'wx', 0o600);
    try {
        await file.writeFile(text, 'utf8');
        await file.close();
        await rename(temporary, destination);
    } catch (error) {
        await file.close().catch(() => {});
        await unlink(temporary).catch(() => {});
        throw error;
    }
}
