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
        expect(reply).toEqual({ additional_context: 'update sizing' });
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
