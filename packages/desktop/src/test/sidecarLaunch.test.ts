import { describe, expect, it } from 'vitest';
import { prepareSidecarLaunch } from '../main/sidecarLaunch';

const request = { itemId: 'card', cwd: '/workspace', prompt: 'Card scope', command: { file: 'sidecar', args: ['--initial-prompt', 'Card scope'] } };

describe('Sidecar card launch preparation', () => {
  it('requires explicit host consent before generating a profile', async () => {
    let prepared = false;
    await expect(prepareSidecarLaunch(request, {
      executable: '/bin/sidecar', directory: '/private/profiles',
      consent: async () => ({ approved: false }),
      prepare: async () => { prepared = true; return '/generated'; },
    })).rejects.toThrow('not authorized');
    expect(prepared).toBe(false);
  });

  it('puts scope in a private profile and bootstraps the interactive session', async () => {
    let input;
    const command = await prepareSidecarLaunch(request, {
      executable: '/bin/sidecar', directory: '/private/profiles',
      consent: async () => ({ approved: true, profile: '/chosen.toml' }),
      prepare: async value => { input = value; return value.destination; },
    });
    expect(input).toMatchObject({ itemId: 'card', cwd: '/workspace', profile: '/chosen.toml', context: 'Card scope', destination: '/private/profiles/card.toml' });
    expect(command.args).toContain('--allow-host-hooks');
    expect(command.args).toContain('--initial-prompt');
    expect(command.args).not.toContain('-p');
    expect(command.args).not.toContain('--no-sandbox');
    expect(command.args).not.toContain('Card scope');
  });
});
