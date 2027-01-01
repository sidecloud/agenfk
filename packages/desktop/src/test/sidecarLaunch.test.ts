import { describe, expect, it } from 'vitest';
import { prepareSidecarLaunch } from '../main/sidecarLaunch';

const request = { itemId: 'card', sessionId: 'fresh', cwd: '/workspace', prompt: 'Card scope', command: { file: 'sidecar', args: ['--initial-prompt', 'Card scope'] } };

describe('Sidecar card launch preparation', () => {
  it('requires explicit host consent before generating a profile', async () => {
    let prepared = false;
    await expect(prepareSidecarLaunch(request, {
      executable: '/bin/sidecar', directory: '/private/profiles',
      consent: async () => ({ approved: false }),
      prepare: async () => { prepared = true; return { profile: '/generated', supportsSessionId: false }; },
    })).rejects.toThrow('not authorized');
    expect(prepared).toBe(false);
  });

  it('puts scope in a private profile and bootstraps the interactive session', async () => {
    let input;
    const command = await prepareSidecarLaunch(request, {
      executable: '/bin/sidecar', directory: '/private/profiles',
      consent: async () => ({ approved: true, profile: '/chosen.toml' }),
      prepare: async value => { input = value; return { profile: value.destination, supportsSessionId: false }; },
    });
    expect(input).toMatchObject({ itemId: 'card', cwd: '/workspace', profile: '/chosen.toml', context: 'Card scope', destination: '/private/profiles/card.toml' });
    expect(command.args).toContain('--allow-host-hooks');
    expect(command.args).toContain('--initial-prompt');
    expect(command.args).not.toContain('-p');
    expect(command.args).not.toContain('--no-sandbox');
    expect(command.args).not.toContain('Card scope');
  });
});

it('uses the public fresh ID only for a capable Sidecar and never on resume', async () => {
  for (const [supportsSessionId, resume] of [[true, false], [false, false], [true, true]]) {
    const launch = await prepareSidecarLaunch({
      ...request, sessionId: 'session-1',
      command: resume ? { file: 'sidecar', args: ['--resume', 'session-1'] } : request.command,
    }, {
      executable: '/bin/sidecar', directory: '/profiles',
      consent: async () => ({ approved: true }),
      prepare: async () => ({ profile: '/profile', supportsSessionId }),
    });
    expect(launch.args.includes('--session-id')).toBe(supportsSessionId && !resume);
    expect(launch.args.includes('--resume')).toBe(resume);
    expect(launch.args.filter(arg => arg === 'session-1')).toHaveLength(supportsSessionId || resume ? 1 : 0);
  }
});
