#!/usr/bin/env node
import { homedir } from 'node:os';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const names = { write: 'Write', edit: 'Edit', read: 'Read', bash: 'Bash' };

export function translateEvent(input) {
    if (input?.version !== 1 || !['PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd', 'SubagentStart', 'SubagentStop'].includes(input.event)) {
        throw new Error('Unsupported Sidecar hook envelope');
    }
    if (!input.session_id || !input.cwd || !input.model) throw new Error('Missing Sidecar session context');
    return {
        hook_event_name: input.event,
        session_id: input.session_id,
        cwd: input.cwd,
        tool_name: names[input.tool_name] ?? input.tool_name,
        tool_input: { ...input.tool_input, ...(input.tool_input?.path ? { file_path: resolve(input.cwd, input.tool_input.path) } : {}) },
        tool_use_id: input.call_id,
    };
}

// Resolve the nearest existing ancestor too, including for new files.
function physicalPath(file) {
    try { return realpathSync(file); } catch (error) {
        if (error.code !== 'ENOENT' || dirname(file) === file) throw error;
        if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Cannot authorize a dangling symlink');
        return join(physicalPath(dirname(file)), relative(dirname(file), file));
    }
}

function toolSucceeded(input) {
    if (input.error != null || input.success === false) return false;
    if (input.exit_code != null) return input.exit_code === 0;
    if (input.success != null) return input.success === true;
    // Legacy Sidecar only reports the shell status in the last output line.
    return !/\bexit code:\s*-?[1-9]\d*\s*$/i.test(input.tool_output ?? '');
}

export function handleEvent(input, dependencies) {
    const payload = translateEvent(input);
    if (input.event === 'SubagentStart' || input.event === 'SubagentStop') {
        // Reviewer sessions may do nothing but read, so no edit gate will ever
        // supply an active-work note. Bind them to this profile's explicit card.
        if (input.role !== 'reviewer' || input.agent_scope !== 'subagent' || !dependencies.itemId
            || !input.parent_session_id || input.parent_session_id === input.session_id) return {};
        dependencies.run('agenfk-run-hook.mjs', {
            ...payload, sidecar_item_id: dependencies.itemId, parent_session_id: input.parent_session_id,
            sidecar_failed: input.event === 'SubagentStop' && input.status !== 'completed',
        }, ['--client', 'sidecar']);
        return {};
    }
    if (input.event === 'Stop') return { decision: 'accept' };
    if (input.event === 'SessionEnd') {
        dependencies.run('agenfk-run-hook.mjs', payload, ['--client', 'sidecar']);
        return {};
    }
    if (input.event === 'PreToolUse') {
        const enforcement = dependencies.run('agenfk-mcp-enforcer.mjs', payload);
        if (enforcement?.decision === 'block') return { decision: 'deny', reason: enforcement.reason };
        if (['write', 'edit'].includes(input.tool_name)) {
            if (!dependencies.itemId) return { decision: 'deny', reason: 'An explicit AgEnFK card is required for Sidecar edits.' };
            const file = payload.tool_input.file_path;
            if (!file) return { decision: 'deny', reason: 'Sidecar edit is missing its target path.' };
            const target = physicalPath(file);
            const rel = relative(physicalPath(input.cwd), target);
            if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
                return { decision: 'deny', reason: 'This edit is outside the Sidecar card workspace.' };
            }
            const verdict = dependencies.authorize(dependencies.itemId, input.session_id, target);
            if (verdict?.authorized !== true) return { decision: 'deny', reason: verdict?.message ?? 'AgEnFK did not authorize this card.' };
        }
        return { decision: 'allow' };
    }
    if (input.agent_scope === 'subagent') payload.sidecar_item_id = dependencies.itemId;
    dependencies.run('agenfk-run-hook.mjs', payload, ['--client', 'sidecar']);
    if (input.tool_name === 'bash' && toolSucceeded(input)) {
        const feedback = dependencies.run('agenfk-pr-hook.mjs', payload, ['--client', 'sidecar']);
        if (feedback?.message) return { additional_context: feedback.message + '\nSidecar model: ' + JSON.stringify(input.model) };
    }
    return { additional_context: '' };
}

function execute(file, args, payload, context) {
    const result = spawnSync(process.execPath, [file, ...args], {
        input: JSON.stringify(payload), encoding: 'utf8', cwd: context.cwd,
        env: { ...process.env, AGENFK_SESSION_ID: context.session_id, AGENFK_MODEL: context.model, AGENFK_HARNESS: 'sidecar' },
        timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    // gatekeeper --json exits 1 for a policy denial. Preserve its explanation.
    if (!result.error && result.status === 1 && args[0] === 'gatekeeper' && result.stdout.trim()) {
        const verdict = JSON.parse(result.stdout);
        if (verdict?.authorized === false) return verdict;
    }
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr?.trim() || 'AgEnFK handler failed');
    return result.stdout.trim() ? JSON.parse(result.stdout) : {};
}

async function main() {
    let text = '';
    for await (const chunk of process.stdin) {
        text += chunk;
        if (text.length > 1024 * 1024) throw new Error('Sidecar event is too large');
    }
    const input = JSON.parse(text);
    try {
        const settings = JSON.parse(readFileSync(join(homedir(), '.agenfk', 'config.json'), 'utf8'));
        if (settings.pausedIntegrations?.includes('sidecar') && !['SessionEnd', 'SubagentStop'].includes(input.event)) {
            process.stdout.write(JSON.stringify(input.event === 'Stop' ? { decision: 'accept' } : input.event === 'PostToolUse' ? { additional_context: '' } : input.event === 'PreToolUse' ? { decision: 'allow' } : {}));
            return;
        }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const reply = handleEvent(input, {
        itemId: process.argv[2],
        run: (script, payload, args = []) => execute(join(directory, script), args, payload, input),
        authorize: (itemId, sessionId, file) => execute(join(directory, '..', 'packages', 'cli', 'bin', 'agenfk.js'),
            ['gatekeeper', '--item-id', itemId, '--session', sessionId, '--target-file', file, '--json'], {}, input),
    });
    process.stdout.write(JSON.stringify(reply));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch(error => {
        process.stderr.write(`Sidecar integration: ${error.message}\n`);
        process.exitCode = 1;
    });
}
