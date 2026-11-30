#!/usr/bin/env node
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const names = { write: 'Write', edit: 'Edit', read: 'Read', bash: 'Bash' };

export function translateEvent(input) {
    if (input?.version !== 1 || !['PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd'].includes(input.event)) {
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

export function handleEvent(input, dependencies) {
    const payload = translateEvent(input);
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
            const verdict = dependencies.authorize(dependencies.itemId, input.session_id);
            if (!verdict?.authorized) return { decision: 'deny', reason: verdict?.message ?? 'AgEnFK did not authorize this card.' };
        }
        return { decision: 'allow' };
    }
    dependencies.run('agenfk-run-hook.mjs', payload, ['--client', 'sidecar']);
    if (input.tool_name === 'bash') {
        const feedback = dependencies.run('agenfk-pr-hook.mjs', payload, ['--client', 'sidecar']);
        if (feedback?.message) return { additional_context: feedback.message };
    }
    return { additional_context: '' };
}

function execute(file, args, payload, context) {
    const result = spawnSync(process.execPath, [file, ...args], {
        input: JSON.stringify(payload), encoding: 'utf8', cwd: context.cwd,
        env: { ...process.env, AGENFK_SESSION_ID: context.session_id, AGENFK_MODEL: context.model, AGENFK_HARNESS: 'sidecar' },
        timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr ?? 'AgEnFK handler failed');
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
        if (settings.pausedIntegrations?.includes('sidecar') && input.event !== 'SessionEnd') {
            process.stdout.write(JSON.stringify(input.event === 'Stop' ? { decision: 'accept' } : input.event === 'PostToolUse' ? { additional_context: '' } : input.event === 'PreToolUse' ? { decision: 'allow' } : {}));
            return;
        }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const reply = handleEvent(input, {
        itemId: process.argv[2],
        run: (script, payload, args = []) => execute(join(directory, script), args, payload, input),
        authorize: (itemId, sessionId) => execute(join(directory, '..', 'packages', 'cli', 'bin', 'agenfk.js'),
            ['gatekeeper', '--item-id', itemId, '--session', sessionId, '--json'], {}, input),
    });
    process.stdout.write(JSON.stringify(reply));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch(error => {
        process.stderr.write(`Sidecar integration: ${error.message}\n`);
        process.exitCode = 1;
    });
}
