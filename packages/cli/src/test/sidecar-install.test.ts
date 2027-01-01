import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { cleanupHome, makeHome, runInstall, runUninstall } from './helpers/runInstaller';

describe('Sidecar installer with shared personal skills', () => {
  it('preserves user files through install, pause, resume and uninstall', () => {
    const home = makeHome('sidecar-personal');
    try {
      const base = join(home, '.config', 'sidecar');
      const skills = join(base, 'skills');
      const custom = join(skills, 'agenfk-code', 'SKILL.md');
      const managed = join(skills, 'agenfk', 'SKILL.md');
      const mcp = join(base, 'mcp.toml');
      const original = '# local server\n[[servers]]\nname = "personal"\n';
      mkdirSync(join(skills, 'agenfk-code'), { recursive: true });
      mkdirSync(join(home, '.claude'));
      symlinkSync(skills, join(home, '.claude', 'skills'), 'junction');
      writeFileSync(custom, 'personal override');
      writeFileSync(mcp, original);

      for (const [run, args, enabled] of [
        [runInstall, ['--with-mcp'], true],
        [runUninstall, ['--yes', '--pause-sidecar'], false],
        [runInstall, ['--resume-sidecar'], true],
        [runUninstall, ['--yes'], false],
      ] as const) {
        const result = run(['--only=sidecar', ...args], home);
        expect(result.status, result.stderr + result.stdout).toBe(0);
        expect(readFileSync(custom, 'utf8')).toEqual('personal override');
        expect(existsSync(managed)).toBe(enabled);
        expect(existsSync(join(home, '.agents', 'skills', 'agenfk'))).toBe(false);
        const text = readFileSync(mcp, 'utf8');
        if (enabled) expect(parse(text).servers).toMatchObject([
          { name: 'personal' }, { name: 'agenfk', tool_timeout_secs: 7200 },
        ]);
        else expect(text).toBe(original);
      }
    } finally { cleanupHome(home); }
  });
});
