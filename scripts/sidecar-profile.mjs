import { parse, stringify } from 'smol-toml';
import { spawnSync } from 'node:child_process';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

const CHILD_EVENTS = ['SubagentStart', 'SubagentStop'];
const EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd'];

export function configureSidecarProfile(text, { node, hook, itemId, context = '', supportsChildHooks = false }) {
    if (!isAbsolute(node) || !isAbsolute(hook)) throw new Error('Sidecar hook executables must be absolute');
    if (typeof itemId !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/.test(itemId)) throw new Error('An explicit card is required');
    const profile = parse(text);
    const ownership = profile.agenfk_sidecar;
    if (ownership) {
        if (ownership.version !== 2 || typeof ownership.context_suffix !== 'string') {
            throw new Error('Use the original Sidecar profile. This copy has no reliable card boundaries.');
        }
        if (ownership.context_suffix && !stripOwnedContext(profile, ownership)) {
            throw new Error('The generated card instructions changed. Select the original Sidecar profile.');
        }
    }
    const previousCommands = ownership?.commands ?? [];
    const baseInline = profile.instructions?.inline ?? '';
    const hooks = profile.hooks ?? { version: 1 };
    if (hooks.version !== 1) throw new Error('Unsupported Sidecar hook version');
    // Older releases reject unknown hook names. A resolved profile declares
    // both child callback arrays on releases that support the lifecycle.
    const events = supportsChildHooks || CHILD_EVENTS.every(event => Array.isArray(hooks[event]))
        ? [...EVENTS, ...CHILD_EVENTS] : EVENTS;
    for (const event of events) {
        const existing = hooks[event] ?? [];
        if (!Array.isArray(existing)) throw new Error(`Invalid hooks.${event}`);
        const unrelated = existing.filter(handler => !(Array.isArray(handler.command)
            && ((handler.command[0] === node && handler.command[1] === hook)
                || previousCommands.some(command => JSON.stringify(command) === JSON.stringify(handler.command)))));
        const handler = {
            command: [node, hook, itemId],
            timeout_ms: 60000,
            on_error: event === 'PreToolUse' ? 'deny' : event === 'Stop' ? 'accept' : 'warn',
            agents: CHILD_EVENTS.includes(event) ? ['subagent'] : event === 'SessionEnd' ? ['root'] : ['root', 'subagent'],
        };
        if (event === 'PreToolUse') handler.tools = ['write', 'edit', 'read', 'bash'];
        hooks[event] = [...unrelated, handler];
        if (hooks[event].length > 16) throw new Error(`Too many ${event} handlers`);
    }
    profile.hooks = hooks;
    profile.agenfk_sidecar = { version: 2, base_inline: baseInline, context_suffix: '', commands: [[node, hook, itemId]] };
    if (context) {
        profile.instructions ??= {};
        const block = `AgEnFK card: ${itemId}\n${context}`;
        const previous = profile.instructions.inline ?? '';
        const suffix = previous ? `\n\n${block}` : block;
        profile.instructions.inline = previous + suffix;
        profile.agenfk_sidecar.context_suffix = suffix;
    }
    return stringify(profile);
}

// Capability discovery is read-only: never upgrade or run a model to probe support.
export function checkSidecarCapabilities({ executable = 'sidecar', cwd, requireInitialPrompt = false } = {}) {
    const runHelp = args => {
        const result = spawnSync(executable, args, { cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
        if (result.error || result.status !== 0) {
            throw new Error(`Cannot inspect Sidecar (${executable} ${args.join(' ')}). Select a compatible executable on PATH; no update was attempted. ${result.error?.message ?? result.stderr}`);
        }
        return result.stdout;
    };
    const help = runHelp(['--help']);
    const missing = ['--allow-host-hooks', '--profile', ...(requireInitialPrompt ? ['--initial-prompt'] : [])]
        .filter(flag => !new RegExp(`(^|\\s)${flag}(?=[\\s=]|$)`, 'm').test(help));
    if (!/^\s*profile\s/m.test(help)) missing.push('profile');
    if (!missing.includes('profile')) {
        const profileHelp = runHelp(['profile', '--help']);
        if (!/^\s*dump(?:\s|$)/m.test(profileHelp)) missing.push('profile dump');
    }
    if (missing.length) throw new Error(`Incompatible Sidecar executable "${executable}": missing ${missing.join(', ')}. Select a build with native hooks and profile dump support${requireInitialPrompt ? ' and interactive --initial-prompt' : ''}. No update was attempted.`);
    return { supportsChildHooks: CHILD_EVENTS.every(event => help.includes(event)), supportsSessionId: /(?:^|\s)--session-id(?=[\s=]|$)/m.test(help) };
}

function stripOwnedContext(profile, ownership) {
    const inline = profile.instructions?.inline;
    if (typeof inline !== 'string' || typeof ownership.base_inline !== 'string') return;
    if (ownership.version === 2 && typeof ownership.context_suffix === 'string') {
        const suffix = ownership.context_suffix;
        // Exact insertion only; never reset the whole instructions value to a stale snapshot.
        if (suffix && inline.split(suffix).length === 2) {
            profile.instructions.inline = inline.replace(suffix, '');
            return true;
        }
    }
    // v1 did not record the inserted suffix. Its boundaries cannot be recovered
    // safely after user edits, so preserve legacy instructions rather than guess.
}

export function removeSidecarIntegration(text) {
    const profile = parse(text);
    const ownership = profile.agenfk_sidecar;
    if (![1, 2].includes(ownership?.version) || !Array.isArray(ownership.commands)) return text;
    for (const event of [...EVENTS, ...CHILD_EVENTS]) {
        const handlers = profile.hooks?.[event];
        if (!Array.isArray(handlers)) continue;
        profile.hooks[event] = handlers.filter(handler => !ownership.commands.some(command =>
            Array.isArray(command) && JSON.stringify(command) === JSON.stringify(handler.command)));
    }
    stripOwnedContext(profile, ownership);
    delete profile.agenfk_sidecar;
    return stringify(profile);
}

export function inspectSidecarProfile({ executable = 'sidecar', profile, cwd, requireInitialPrompt = false }) {
    const capabilities = checkSidecarCapabilities({ executable, cwd, requireInitialPrompt });
    const args = [...(profile ? ['-c', profile] : []), 'profile', 'dump'];
    const result = spawnSync(executable, args, { cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr ?? 'Sidecar profile dump failed');
    parse(result.stdout);
    return { dump: result.stdout, ...capabilities };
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
