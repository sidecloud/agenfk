import { mkdtemp, writeFile, readFile, rm, mkdir, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'smol-toml';
import { sharesClaudeSkills, syncSidecarMcp, syncSidecarSkills } from '../../../../scripts/sidecar-files.mjs';
import { setupSidecarProfile } from '../../../../scripts/sidecar-setup.mjs';
import { checkSidecarCapabilities, configureSidecarProfile, removeSidecarIntegration } from '../../../../scripts/sidecar-profile.mjs';
import { uninstallSidecarProfiles } from '../../../../scripts/sidecar-lifecycle.mjs';

const original = '[model]\nid="chosen"\n[advisor.model]\nid="reviewer"\n[instructions]\ninline="user instructions"\nfiles=["instructions.md"]\n[hooks]\nversion=1\n[[hooks.PreToolUse]]\ncommand=["unrelated"]\n';
const options = { node: '/node', hook: '/agenfk/adapter', itemId: 'card', context: 'task context' };
let directory: string;
let oldHome: string | undefined;
let oldXdg: string | undefined;
let executable: string;

async function fake({ session = false, host = true, dump = true, initial = true, fail = false, output = original } = {}) {
    await writeFile(executable, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(join(directory, 'calls'))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const args = process.argv.slice(2);
if (args.includes('--help')) {
 console.log(args[0] === 'profile' ? ${JSON.stringify(dump ? 'Commands:\\n  dump  Dump profile'.replaceAll('\\n', '\n') : 'Commands:')} : ${JSON.stringify(`Options:\n${session ? '  --session-id <ID>\n' : ''}  --profile <PROFILE>\n${host ? '  --allow-host-hooks\n' : ''}${initial ? '  --initial-prompt <PROMPT>\n' : ''}Commands:\n  profile  Profile management`)});
} else { ${fail ? 'process.stderr.write("dump failed"); process.exit(1);' : `process.stdout.write(${JSON.stringify(output)});`} }
`, { mode: 0o700 });
}

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sidecar-cli-'));
    oldHome = process.env.HOME;
    oldXdg = process.env.XDG_CONFIG_HOME;
    process.env.HOME = directory;
    process.env.XDG_CONFIG_HOME = join(directory, 'config');
    executable = join(directory, 'sidecar.mjs');
    await fake();
});
afterEach(async () => {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldXdg;
    await rm(directory, { recursive: true, force: true });
});
const setup = (destination: string, extra = {}) => setupSidecarProfile({ ...options, executable, destination, cwd: directory, ...extra });

describe('Sidecar CLI compatibility and lifecycle', () => {
    it.each([{ host: false }, { dump: false }, { initial: false }])('rejects missing capability before dumping or writing: %j', async capabilities => {
        await fake(capabilities);
        await expect(setup('generated.toml')).rejects.toThrow(/Incompatible Sidecar.*No update was attempted/);
        const calls = await readFile(join(directory, 'calls'), 'utf8');
        expect(calls).not.toContain('["profile","dump"]');
        await expect(readFile(join(directory, 'generated.toml'))).rejects.toThrow();
        await expect(readFile(join(directory, '.agenfk', 'sidecar-profiles.json'))).rejects.toThrow();
    });

    it('requires initial-prompt only for the interactive launcher contract', async () => {
        await fake({ initial: false });
        expect(() => checkSidecarCapabilities({ executable, cwd: directory })).not.toThrow();
        await expect(setup('generated.toml', { requireInitialPrompt: false })).resolves.toBe(join(directory, 'generated.toml'));
    });

    it('reports missing executable and failed dumps without registering a destination', async () => {
        expect(() => checkSidecarCapabilities({ executable: join(directory, 'missing') })).toThrow('Select a compatible executable');
        await fake({ fail: true });
        await expect(setup('generated.toml')).rejects.toThrow('dump failed');
        await expect(readFile(join(directory, '.agenfk', 'sidecar-profiles.json'))).rejects.toThrow();
    });

    it('registers only generated destinations; uninstall preserves original, settings and user additions', async () => {
        const source = join(directory, 'original.toml');
        await writeFile(source, original);
        const destination = await setup('generated.toml', { profile: source });
        const managed = parse(await readFile(destination, 'utf8'));
        managed.instructions.inline += '\nUser addition after setup';
        managed.model.id = 'new-choice';
        await writeFile(destination, stringify(managed));
        const unknown = join(directory, 'unregistered.toml');
        await writeFile(unknown, configureSidecarProfile(original, options));
        await mkdir(join(directory, '.agenfk'), { recursive: true });
        await writeFile(join(directory, '.agenfk', 'config.json'), '{"keep":"secret"}');
        expect(JSON.parse(await readFile(join(directory, '.agenfk', 'sidecar-profiles.json'), 'utf8')).profiles).toEqual([await realpath(destination)]);
        expect(await uninstallSidecarProfiles()).toBe(true);
        const cleaned = parse(await readFile(destination, 'utf8'));
        expect(cleaned.model.id).toBe('new-choice');
        expect(cleaned.advisor).toEqual(managed.advisor);
        expect(cleaned.instructions).toEqual({ inline: 'user instructions\nUser addition after setup', files: ['instructions.md'] });
        expect(cleaned.hooks.PreToolUse).toEqual([{ command: ['unrelated'] }]);
        expect(cleaned.agenfk_sidecar).toBeUndefined();
        expect(await readFile(source, 'utf8')).toBe(original);
        expect(parse(await readFile(unknown, 'utf8')).agenfk_sidecar).toBeDefined();
        expect(await readFile(join(directory, '.agenfk', 'config.json'), 'utf8')).toBe('{"keep":"secret"}');
        expect(await uninstallSidecarProfiles()).toBe(false);
    });

    it('refuses unmanaged output, default profiles and symlink aliases of a source', async () => {
        const source = join(directory, 'original.toml');
        await writeFile(source, original);
        await expect(setup(source)).rejects.toThrow('unmanaged');
        await expect(setup(join(directory, '.sidecar', 'profile.toml'))).rejects.toThrow('default');
        await expect(setup(join(directory, 'config', 'sidecar', 'profile.toml'))).rejects.toThrow('default');
        if (process.platform !== 'win32') {
            const alias = join(directory, 'alias');
            await symlink(directory, alias);
            await expect(setup(join(alias, 'original.toml'), { profile: source })).rejects.toThrow('source');
        }
        expect(await readFile(source, 'utf8')).toBe(original);
    });

    it('does not follow a registered destination replaced by a symlink', async () => {
        if (process.platform === 'win32') return;
        const destination = await setup('generated.toml');
        const target = join(directory, 'target.toml');
        await writeFile(target, configureSidecarProfile(original, options));
        const before = await readFile(target, 'utf8');
        await rm(destination);
        await symlink(target, destination);
        await expect(uninstallSidecarProfiles()).rejects.toThrow('not a regular file');
        expect(await readFile(target, 'utf8')).toBe(before);
    });

    it('uninstall entry point honors --only and needs no Sidecar executable', async () => {
        const destination = await setup('generated.toml');
        const script = resolve('scripts/uninstall.mjs');
        const run = (platform: string) => spawnSync(process.execPath, [script, '-y', `--only=${platform}`], {
            env: { ...process.env, HOME: directory, USERPROFILE: directory }, encoding: 'utf8', timeout: 15000,
        });
        expect(run('other').status).toBe(0);
        expect(parse(await readFile(destination, 'utf8')).agenfk_sidecar).toBeDefined();
        await rm(executable);
        const result = run('sidecar');
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(parse(await readFile(destination, 'utf8')).agenfk_sidecar).toBeUndefined();
    });

    it('retains metadata omitted by native dumps when selecting a managed source', async () => {
        const source = join(directory, 'managed-source.toml');
        await writeFile(source, configureSidecarProfile(original, options));
        const dumped = parse(await readFile(source, 'utf8'));
        delete dumped.agenfk_sidecar;
        await fake({ output: stringify(dumped) });
        const destination = await setup('next.toml', { profile: source, itemId: 'next-card', context: 'next context' });
        const generated = parse(await readFile(destination, 'utf8'));
        expect(generated.hooks.PreToolUse).toHaveLength(2);
        expect(generated.instructions.inline).toBe('user instructions\n\nAgEnFK card: next-card\nnext context');
        expect(generated.agenfk_sidecar.commands[0][2]).toBe('next-card');
    });

    it('checks other host commands before writing and protects a named source', async () => {
        const config = join(directory, 'config', 'sidecar');
        await mkdir(config, { recursive: true });
        const source = join(config, 'work.toml');
        await writeFile(source, original);
        await expect(setup(source, { profile: 'work' })).rejects.toThrow(/overwrite/);
        const commands = [];
        await expect(setup('out.toml', { profile: 'work', confirmHooks: async offered => {
            commands.push(...offered);
            return false;
        } })).rejects.toThrow(/not authorized/);
        expect(commands).toEqual(['["unrelated"]']);
        await expect(readFile(join(directory, 'out.toml'))).rejects.toThrow();
        expect(await readFile(source, 'utf8')).toBe(original);
    });

    it('preserves pre-existing and edited skills in a shared Claude and Sidecar directory', async () => {
        const root = join(directory, '.config', 'sidecar', 'skills');
        const skill = name => join(root, name, 'SKILL.md');
        await mkdir(join(root, 'agenfk-custom'), { recursive: true });
        await writeFile(skill('agenfk-custom'), 'my skill');
        await mkdir(join(directory, '.claude'));
        await symlink(root, join(directory, '.claude', 'skills'), 'junction');
        expect(sharesClaudeSkills()).toBe(true);
        await mkdir(join(directory, 'commands'));
        for (const name of ['agenfk', 'agenfk-custom', 'agenfk-code', 'agenfk-release']) {
            await writeFile(join(directory, 'commands', name + '.md'), '---\ndescription: Test\n---\ntext');
        }
        await syncSidecarSkills(directory, ['sidecar', 'claude']);
        await expect(readFile(skill('agenfk-release'))).rejects.toThrow();
        expect(await readFile(skill('agenfk-custom'), 'utf8')).toBe('my skill');
        await writeFile(skill('agenfk-code'), 'local edits');
        await syncSidecarSkills(directory, ['sidecar']);
        await syncSidecarSkills(directory, ['sidecar'], true);
        expect(await readFile(skill('agenfk'), 'utf8')).toContain('name: agenfk');
        await syncSidecarSkills(directory, ['claude'], true);
        await expect(readFile(skill('agenfk'))).rejects.toThrow();
        expect(await readFile(skill('agenfk-code'), 'utf8')).toBe('local edits');
        expect(await readFile(skill('agenfk-custom'), 'utf8')).toBe('my skill');
    });

    it('registers one opt-in MCP server and restores the exact previous bytes', async () => {
        const config = join(directory, 'config', 'sidecar');
        await mkdir(config, { recursive: true });
        const mcp = join(config, 'mcp.toml');
        const existing = '# keep\n[[servers]]\nname = "other"\n';
        await writeFile(mcp, existing);
        expect(await syncSidecarMcp(directory, 'resume')).toBe(false);
        await syncSidecarMcp(directory, 'enable');
        await syncSidecarMcp(directory, 'enable');
        const enabled = await readFile(mcp, 'utf8');
        expect(parse(enabled).servers.map(server => server.name)).toEqual(['other', 'agenfk']);
        await syncSidecarMcp(directory, 'pause');
        expect(await readFile(mcp, 'utf8')).toEqual(existing);
        await syncSidecarMcp(directory, 'resume');
        expect(await readFile(mcp, 'utf8')).toEqual(enabled);
        await syncSidecarMcp(directory, 'remove');
        expect(await readFile(mcp, 'utf8')).toEqual(existing);
        await writeFile(mcp, existing.replace('other', 'agenfk'));
        await expect(syncSidecarMcp(directory, 'enable')).rejects.toThrow(/unmanaged/);
    });

    it('fails closed on a corrupt registry and ignores missing registered files', async () => {
        expect(await uninstallSidecarProfiles()).toBe(false);
        const destination = await setup('generated.toml');
        await rm(destination);
        expect(await uninstallSidecarProfiles()).toBe(false);
        const registry = join(directory, '.agenfk', 'sidecar-profiles.json');
        await writeFile(registry, '{"version":1,"profiles":["relative.toml"]}');
        await expect(uninstallSidecarProfiles()).rejects.toThrow('Invalid Sidecar profile registry');
        await expect(setup('other.toml')).rejects.toThrow('Invalid Sidecar profile registry');
        await expect(readFile(join(directory, 'other.toml'))).rejects.toThrow();
    });

    it('preserves legacy instructions and unowned hooks rather than guessing boundaries', () => {
        const managed = parse(configureSidecarProfile(original, options));
        managed.agenfk_sidecar.version = 1;
        delete managed.agenfk_sidecar.context_suffix;
        managed.instructions.inline += '\nUser addition';
        managed.hooks.Stop.push({ command: ['/other/node', '/other/hook', 'card'] });
        const cleaned = parse(removeSidecarIntegration(stringify(managed)));
        expect(cleaned.instructions).toEqual(managed.instructions);
        expect(cleaned.hooks.Stop).toEqual([{ command: ['/other/node', '/other/hook', 'card'] }]);
        expect(removeSidecarIntegration(original)).toBe(original);
    });
});

it('discovers the optional public session ID flag from the selected binary', async () => {
    expect(checkSidecarCapabilities({ executable }).supportsSessionId).toBe(false);
    await fake({ session: true });
    expect(checkSidecarCapabilities({ executable }).supportsSessionId).toBe(true);
});

it('uses an identical shared skill without claiming it or replacing an older private installation', async () => {
    const commands = join(directory, 'commands');
    const shared = join(directory, '.agents', 'skills');
    const personal = join(directory, '.config', 'sidecar', 'skills');
    await mkdir(commands);
    const content = '---\nname: agenfk\ndescription: Test\n---\nbody';
    await writeFile(join(commands, 'agenfk.md'), content);
    await mkdir(join(shared, 'agenfk'), { recursive: true });
    await writeFile(join(shared, 'agenfk', 'SKILL.md'), content);
    await syncSidecarSkills(directory, ['sidecar']);
    await expect(readFile(join(personal, 'agenfk', 'SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' });
    await mkdir(join(personal, 'agenfk'), { recursive: true });
    await writeFile(join(personal, 'agenfk', 'SKILL.md'), 'personal override');
    await syncSidecarSkills(directory, ['sidecar']);
    await syncSidecarSkills(directory, ['sidecar'], true);
    expect(await readFile(join(personal, 'agenfk', 'SKILL.md'), 'utf8')).toBe('personal override');
    expect(await readFile(join(shared, 'agenfk', 'SKILL.md'), 'utf8')).toBe(content);
});

it('installs reviewer lifecycle handlers only when the native profile supports them', () => {
    const legacy = parse(configureSidecarProfile(original, options));
    expect(legacy.hooks.SubagentStart).toBeUndefined();
    const native = original.replace('[hooks]', '[hooks]\nSubagentStart = []\nSubagentStop = []');
    const enabled = configureSidecarProfile(native, options);
    const hooks = parse(enabled).hooks;
    for (const event of ['SubagentStart', 'SubagentStop']) {
        expect(hooks[event]).toMatchObject([{ agents: ['subagent'], command: [options.node, options.hook, options.itemId] }]);
        expect(parse(removeSidecarIntegration(enabled)).hooks[event]).toEqual([]);
    }
});
