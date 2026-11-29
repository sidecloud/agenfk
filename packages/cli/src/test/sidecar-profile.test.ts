import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'smol-toml';
import { configureSidecarProfile, writeSidecarProfile } from '../../../../scripts/sidecar-profile.mjs';

const options = { node: '/usr/bin/node', hook: '/opt/agenfk/bin/agenfk-sidecar-hook.mjs', itemId: 'card', context: 'Description: "quoted"\nMultiline task' };
const original = '[model]\nid="user-model"\n[instructions]\ninline="original instructions"\nfiles=["/absolute/instructions.md"]\n[advisor.model]\nid="reviewer"\n';

describe('Sidecar profile setup', () => {
    it('preserves the native dump and reconciles owned hooks idempotently', () => {
        const once = configureSidecarProfile(original, options);
        const twice = configureSidecarProfile(once, options);
        expect(parse(twice)).toEqual(parse(once));
        const profile = parse(once);
        expect(profile.model.id).toBe('user-model');
        expect(profile.advisor.model.id).toBe('reviewer');
        expect(profile.instructions.files).toEqual(['/absolute/instructions.md']);
        expect(profile.instructions.inline).toContain('original instructions');
        expect(profile.instructions.inline).toContain(options.context);
        expect(profile.hooks.PreToolUse[0].command).toEqual([options.node, options.hook, 'card']);
    });

    it('preserves unrelated handlers and rejects unsupported profiles', () => {
        const text = `${original}\n[hooks]\nversion=1\n[[hooks.PreToolUse]]\ncommand=["other"]\n`;
        expect(parse(configureSidecarProfile(text, options)).hooks.PreToolUse[0].command).toEqual(['other']);
        expect(() => configureSidecarProfile('[hooks]\nversion=2', options)).toThrow('Unsupported');
        expect(() => configureSidecarProfile(original, { ...options, itemId: '' })).toThrow('explicit card');
    });

    it('replaces managed scope and commands after changing card and executable paths', () => {
        const first = configureSidecarProfile(original, options);
        const changed = configureSidecarProfile(first, { ...options, node: '/new/node', hook: '/new/adapter.mjs', itemId: 'other-card', context: 'new scope' });
        const profile = parse(changed);
        expect(profile.instructions.inline).toBe('original instructions\n\nAgEnFK card: other-card\nnew scope');
        expect(profile.hooks.PreToolUse).toHaveLength(1);
        expect(profile.hooks.PreToolUse[0].command).toEqual(['/new/node', '/new/adapter.mjs', 'other-card']);
    });

    it('writes only the generated profile with restricted permissions', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'agenfk-sidecar-profile-'));
        try {
            const destination = join(directory, 'execution.toml');
            await writeSidecarProfile(destination, configureSidecarProfile(original, options));
            expect(parse(await readFile(destination, 'utf8')).model.id).toBe('user-model');
            if (process.platform !== 'win32') expect((await stat(destination)).mode & 0o777).toBe(0o600);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
});
