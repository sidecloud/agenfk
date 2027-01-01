/**
 * efcacdeb (C3): MCP agents report agent checks through validate_progress.
 * The tool must advertise agentChecks, and its handler must forward it to the
 * REST verify - asserted through a real MCP client, not the source.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { connectMcpClient, type ConnectedMcpClient } from './helpers/mcpClient';

vi.mock('axios', () => {
  const mockAxios = vi.fn() as any;
  mockAxios.get = vi.fn();
  mockAxios.post = vi.fn();
  mockAxios.put = vi.fn();
  mockAxios.delete = vi.fn();
  mockAxios.interceptors = { request: { use: vi.fn() }, response: { use: vi.fn() } };
  mockAxios.create = vi.fn(() => mockAxios);
  return { default: mockAxios };
});

describe('validate_progress carries agent-check reports', () => {
  let mcp: ConnectedMcpClient;
  let tools: any[];
  beforeAll(async () => { mcp = await connectMcpClient(); tools = ((await mcp.client.listTools()) as any).tools; });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => { await mcp?.close?.(); });

  it('advertises agentChecks, optional, as a list of { name, outcome: pass|fail, note }', () => {
    const tool = tools.find(t => t.name === 'validate_progress');
    const p = tool?.inputSchema?.properties?.agentChecks;
    expect(p?.type).toBe('array');
    expect(p.items.properties.outcome.enum).toEqual(['pass', 'fail']);
    expect(tool.inputSchema.required ?? []).not.toContain('agentChecks');
  });

  it('forwards the reports to the verify route', async () => {
    const axiosMock: any = (await import('axios')).default;
    axiosMock.post.mockResolvedValue({ status: 200, data: { message: 'ok' } });
    await mcp.client.callTool({ name: 'validate_progress', arguments: { itemId: 'i1', evidence: 'e', agentChecks: [{ name: 'docs', outcome: 'pass', note: 'README updated' }] } });
    const call = axiosMock.post.mock.calls.find((c: any[]) => String(c[0]).includes('/validate'));
    expect(call?.[1]).toEqual(expect.objectContaining({ agentChecks: [{ name: 'docs', outcome: 'pass', note: 'README updated' }] }));
  });

  it.each(['started', 'joined'])('returns the bounded suite failure to the agent that %s the run', async mode => {
    vi.stubEnv('AGENFK_HARNESS', 'sidecar');
    const axiosMock: any = (await import('axios')).default;
    if (mode === 'started') axiosMock.post.mockResolvedValueOnce({ status: 202, data: { runId: 'r1' } });
    else axiosMock.post.mockRejectedValueOnce({ response: { data: { error: 'VALIDATE_RUN_ACTIVE', runId: 'r1' } } });
    axiosMock.get.mockImplementation(async (url: string) => ({ data: url === '/items/validate-runs/r1' ? {
      runId: 'r1', status: 'failed', message: 'exit 101', checks: [{ id: 'suite-green', outcome: 'fail', blocking: true }],
      output: 'raw head', tail: 'x'.repeat(7000) + '\r\n\x1b[31mSessionEnd needs warn\x1b[0m\n',
    } : {} }));
    const reply: any = await mcp.client.callTool({ name: 'validate_progress', arguments: { itemId: 'i1', evidence: 'e' } });
    expect(reply.isError).toBe(true);
    const text = reply.content[0].text;
    expect(text).toMatch(/exit 101.*Validation run r1.*SessionEnd needs warn/s);
    expect(text).not.toMatch(/raw head|\x1b/);
    expect(text.length).toBeLessThan(4300);
  });

  it('omits test output on unrelated refusals and successful runs', async () => {
    const axiosMock: any = (await import('axios')).default;
    for (const status of ['failed', 'passed']) {
      axiosMock.post.mockResolvedValueOnce({ status: 202, data: { runId: 'r2' } });
      axiosMock.get.mockImplementation(async (url: string) => ({ data: url === '/items/validate-runs/r2' ? {
        runId: 'r2', status, message: status, tail: 'irrelevant', checks: [{ id: 'on-card-branch', outcome: 'fail', blocking: true }],
      } : {} }));
      const reply: any = await mcp.client.callTool({ name: 'validate_progress', arguments: { itemId: 'i1', evidence: 'e' } });
      expect(reply.content[0].text).toBe(status);
    }
  });
});
