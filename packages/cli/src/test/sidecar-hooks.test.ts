import { mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { handleEvent, translateEvent } from '../../../../bin/agenfk-sidecar-hook.mjs';

const event = (name = 'PreToolUse', tool = 'write') => ({
    version: 1, event: name, session_id: 'session', model: 'model', cwd: '/workspace',
    call_id: 'call', tool_name: tool, tool_input: { path: 'src/file.ts', command: 'git push' },
});

describe('native Sidecar hook adapter', () => {
    it('preserves native identity and translates file arguments for shared handlers', () => {
        const translated = translateEvent(event());
        expect(translated.tool_name).toBe('Write');
        expect(translated.tool_input.file_path).toBe('/workspace/src/file.ts');
        expect(translated.session_id).toBe('session');
        expect(() => translateEvent({ ...event(), version: 2 })).toThrow('Unsupported');
    });

    it('requires a specific card rather than picking any active card', () => {
        const reply = handleEvent(event(), { run: () => ({}) });
        expect(reply.decision).toBe('deny');
        expect(reply.reason).toContain('explicit');
    });

    it('authorizes the selected card using the native session', () => {
        let requested;
        const reply = handleEvent(event(), {
            itemId: 'card', run: () => ({}),
            authorize: (item, session) => { requested = [item, session]; return { authorized: true }; },
        });
        expect(requested).toEqual(['card', 'session']);
        expect(reply).toEqual({ decision: 'allow' });
    });

    it('preserves enforcement denials before authorizing edits', () => {
        const reply = handleEvent(event(), { run: () => ({ decision: 'block', reason: 'database' }) });
        expect(reply).toEqual({ decision: 'deny', reason: 'database' });
    });

    it('records successful tools and returns PR feedback in the native envelope', () => {
        const scripts = [];
        const reply = handleEvent(event('PostToolUse', 'bash'), {
            run: (script) => { scripts.push(script); return { message: 'update sizing' }; },
        });
        expect(scripts).toEqual(['agenfk-run-hook.mjs', 'agenfk-pr-hook.mjs']);
        expect(reply).toEqual({ additional_context: 'update sizing\nSidecar model: "model"' });
    });

    it('records failed pushes without nudging the model about PR sizing', () => {
        const scripts = [];
        const reply = handleEvent({ ...event('PostToolUse', 'bash'), tool_output: 'fatal: no remote\nexit code:128\n' }, {
            run: script => { scripts.push(script); return {}; },
        });
        expect(scripts).toEqual(['agenfk-run-hook.mjs']);
        expect(reply.additional_context).toBe('');
    });

    it('rejects writes outside the workspace through traversal and symlinks', () => {
        const root = mkdtempSync(join(tmpdir(), 'sidecar-hook-'));
        try {
            const cwd = join(root, 'project');
            mkdirSync(cwd);
            symlinkSync(root, join(cwd, 'escape'), 'junction');
            for (const path of ['../new', 'escape/new/sub/file']) {
                const reply = handleEvent({ ...event(), cwd, tool_input: { path } }, { itemId: 'card', run: () => ({}) });
                expect(reply.decision).toBe('deny');
            }
        } finally { rmSync(root, { recursive: true, force: true }); }
    });

    it('does not close runs on Stop and closes only on SessionEnd', () => {
        const scripts = [];
        const dependencies = { run: script => { scripts.push(script); return {}; } };
        expect(handleEvent(event('Stop'), dependencies)).toEqual({ decision: 'accept' });
        expect(scripts).toEqual([]);
        expect(handleEvent(event('SessionEnd'), dependencies)).toEqual({});
        expect(scripts).toEqual(['agenfk-run-hook.mjs']);
    });
});

it.each([
    [{ success: false }, false],
    [{ success: true, exit_code: 1 }, false],
    [{ error: 'spawn failed' }, false],
    [{ exit_code: 128 }, false],
    [{ success: true, exit_code: 0, tool_output: 'exit code: 1' }, true],
    [{ success: true, tool_output: 'exit code: 128' }, true],
])('prefers structured Sidecar outcomes %j for push feedback', (result, notify) => {
    const called: string[] = [];
    handleEvent({ ...event('PostToolUse', 'bash'), ...result }, {
        run: (script: string) => { called.push(script); return {}; },
    });
    expect(called.includes('agenfk-pr-hook.mjs')).toBe(notify);
    expect(called).toContain('agenfk-run-hook.mjs');
});

it('registers only a separately identified read-only review and closes its own run', () => {
    const calls: any[] = [];
    const dispatch = (change: object) => handleEvent({
        ...event('SubagentStart'), role: 'reviewer', agent_scope: 'subagent',
        parent_session_id: 'author', ...change,
    }, { itemId: 'card', run: (file: string, data: any) => calls.push({ file, data }) });
    dispatch({ parent_session_id: 'session' });
    dispatch({ role: 'worker' });
    expect(calls).toEqual([]);
    dispatch({});
    dispatch({ event: 'SubagentStop', status: 'cancelled' });
    dispatch({ event: 'SubagentStop', status: 'error' });
    dispatch({ event: 'SubagentStop', status: 'timed_out' });
    dispatch({ event: 'SubagentStop', status: 'completed' });
    expect(calls.map(c => c.data)).toMatchObject([
        { session_id: 'session', hook_event_name: 'SubagentStart', sidecar_item_id: 'card', parent_session_id: 'author' },
        { session_id: 'session', hook_event_name: 'SubagentStop', sidecar_item_id: 'card', sidecar_failed: true },
        { sidecar_failed: true }, { sidecar_failed: true }, { sidecar_failed: false },
    ]);
});
