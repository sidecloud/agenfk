import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isInstallableMarkdown, isRepoPrivateCommand, sameDirectory, withSkillName } from './install-helpers.mjs';
import { writePrivateFileSync } from './private-file.mjs';

const root = () => join(homedir(), '.config', 'sidecar', 'skills');
export const sharesClaudeSkills = () => sameDirectory(root(), join(homedir(), '.claude', 'skills'));
const digest = text => createHash('sha256').update(text).digest('hex');

async function optionalFile(file) {
    try {
        if (!(await lstat(file)).isFile()) throw new Error('Expected a regular file: ' + file);
        return await readFile(file, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

// A user's Sidecar directory may itself be a Git repository, and Claude can
// share it via symlink. Never infer ownership from a filename prefix.
export async function syncSidecarSkills(repo, clients, remove = false) {
    const manifest = join(homedir(), '.agenfk', 'sidecar-skills.json');
    const previous = JSON.parse(await optionalFile(manifest) ?? 'null');
    if (remove && !previous) return false;
    if (!remove) await mkdir(root(), { recursive: true });
    const directory = await realpath(root()).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
    });
    if (!directory) return false;
    if (previous && previous.directory !== directory) throw new Error('Sidecar skills directory changed. Check ' + manifest);
    const state = previous ?? { directory, clients: [], skills: {} };
    state.clients = remove ? state.clients.filter(c => !clients.includes(c)) : [...new Set([...state.clients, ...clients])];
    const commands = join(repo, 'commands');
    const names = remove ? Object.keys(state.skills) : (await readdir(commands))
        .filter(file => isInstallableMarkdown(file) && !isRepoPrivateCommand(file)).map(file => file.slice(0, -3));
    for (const name of names) {
        if (!/^agenfk(?:-[a-z0-9-]+)?$/.test(name)) continue;
        const dir = join(directory, name);
        const file = join(dir, 'SKILL.md');
        const exists = await lstat(dir).catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return null;
        });
        if (exists && !exists.isDirectory()) continue;
        if (exists && !state.skills[name]) continue;
        const original = await optionalFile(file);
        if (original !== null && digest(original) !== state.skills[name]) continue;
        if (remove) {
            if (state.clients.length) continue;
            if (original !== null) await unlink(file);
            if (exists && !(await readdir(dir)).length) await rmdir(dir);
            delete state.skills[name];
        } else {
            const text = withSkillName(await readFile(join(commands, name + '.md'), 'utf8'), name);
            // S3 reads the universal skills directly. A shared Claude directory
            // must still work for Claude, and an owned private install keeps
            // receiving updates even if a universal copy appeared later.
            if (!exists && !state.skills[name] && !state.clients.includes('claude')) {
                const shared = join(homedir(), '.agents', 'skills', name, 'SKILL.md');
                const matching = await readFile(shared, 'utf8').then(data => data === text, () => false);
                if (matching) continue;
            }
            if (original !== text) writePrivateFileSync(file, text);
            state.skills[name] = digest(text);
        }
    }
    writePrivateFileSync(manifest, JSON.stringify(state, null, 2));
    return true;
}

// Append a single owned block. Never reserialize a user's other MCP servers,
// and never enable a command from previously edited configuration.
export async function syncSidecarMcp(repo, action) {
    const config = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'sidecar', 'mcp.toml');
    const manifest = join(homedir(), '.agenfk', 'sidecar-mcp.json');
    const previous = JSON.parse(await optionalFile(manifest) ?? 'null');
    if (!previous && action !== 'enable') return false;
    const { parse, stringify } = await import('smol-toml');
    if (previous && previous.config !== config) throw new Error('Sidecar MCP config location changed');
    const original = await optionalFile(config) ?? '';
    const block = previous?.block;
    if (block && original.split(block).length !== 2) {
        throw new Error('Sidecar MCP entry changed. Preserved ' + config);
    }
    const base = block ? original.replace(block, '') : original;
    const settings = parse(base);
    let next = '';
    if (action === 'enable' || action === 'resume') {
        if (settings.servers?.some(s => s.name === 'agenfk')) {
            throw new Error('An unmanaged agenfk MCP entry already exists in ' + config);
        }
        const transport = { type: 'stdio', command: process.execPath, args: [join(repo, 'packages/server/dist/mcp-bundle.js')] };
        // validate_progress may wait for a queued suite before the server's
        // default one-hour verification budget even starts.
        const server = { name: 'agenfk', tool_prefix: 'mcp__agenfk', tool_timeout_secs: 7200, transport };
        next = '\n# AgEnFK managed Sidecar server\n' + stringify({ servers: [server] }) + '\n';
    }
    const updated = base + next;
    parse(updated);
    if (original !== updated) writePrivateFileSync(config, updated);
    if (action === 'remove') await unlink(manifest);
    else writePrivateFileSync(manifest, JSON.stringify({ config, block: next }));
    return true;
}
