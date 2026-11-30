import { describe, expect, it } from 'vitest';
import { AGENT_IDS, canDictateSessionId, canResume, listAgents, resolveAgentCommand, printCommandFor } from '../main/agents';

describe('Sidecar as a native agent choice', () => {
  it('offers the executable without bypassing host-hook trust or sandbox permissions', () => {
    expect(AGENT_IDS).toContain('sidecar');
    expect(listAgents().find(agent => agent.id === 'sidecar')).toEqual({
      id: 'sidecar', label: 'Sidecar', supportsAutoApprove: false,
    });
    expect(resolveAgentCommand('sidecar')).toEqual({ file: 'sidecar', args: [] });
  });

  it('uses the native interactive bootstrap without inventing a session-id override', () => {
    expect(resolveAgentCommand('sidecar', { prompt: 'Investigate this card' }))
      .toEqual({ file: 'sidecar', args: ['--initial-prompt', 'Investigate this card'] });
    expect(resolveAgentCommand('sidecar', { autoApprove: true }))
      .toEqual({ file: 'sidecar', args: [] });
    expect(canDictateSessionId('sidecar')).toBe(false);
  });

  it('resumes a specific recorded session and supports one-shot queries separately', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(canResume('sidecar')).toBe(true);
    expect(resolveAgentCommand('sidecar', { agentSessionId: id, resume: true }))
      .toEqual({ file: 'sidecar', args: ['--resume', id] });
    expect(printCommandFor('sidecar', 'Plan this card'))
      .toEqual({ file: 'sidecar', args: ['-p', 'Plan this card'] });
  });
});
