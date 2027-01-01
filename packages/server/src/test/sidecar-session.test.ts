import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { actorFromEnv, completedSidecarReview, readTranscriptIdentity } from '../reviewRecords';
import { sidecarSessions } from '@agenfk/core';
import { parseSidecarJsonl } from '../token-ingestion/parsers/sidecar';
import { processFile } from '../token-ingestion/watcher';

const line = (event: unknown, second = 0) =>
  JSON.stringify({ at: `2026-11-26T00:00:0${second}.000Z`, event }) + '\n';
const decision = (record: object) => line({ Decision: { record: {
  version: '1', record: { request_id: 'session:1', ...record },
} } });
const request = decision({ kind: 'request', model: 'native', messages: [
  { name: 'write', input: { path: 'private-history' } },
] });
const response = decision({ kind: 'response', prompt_tokens: 70, completion_tokens: 12 });

afterEach(() => vi.unstubAllEnvs());

describe('Sidecar native session records', () => {
  it('joins request and response across partial reads without storing the prompt', () => {
    const file = '/logs/session.jsonl';
    const start = line({ SessionStarted: { workspace: '/projeto/ç' } }) + request;
    const pass = processFile(file, start + response.slice(0, 12), null, parseSidecarJsonl);
    expect(pass.events).toHaveLength(0);
    expect(pass.nextState.parserState).not.toContain('private-history');
    const next = processFile(file, start + response, pass.nextState, parseSidecarJsonl);
    expect(next.events).toMatchObject([{
      client: 'sidecar', sessionId: 'session', model: 'native', cwd: '/projeto/ç',
      input: 70, output: 12, total: 82, dedupKey: 'session:1', sourceOffset: Buffer.byteLength(start),
    }]);
    expect(processFile(file, start + response, next.nextState, parseSidecarJsonl).events).toEqual([]);
  });

  it('skips malformed lines, missing usage and mismatched identities', () => {
    expect(parseSidecarJsonl('bad\n' + request + response, 'different.jsonl', 0)).toEqual([]);
    expect(parseSidecarJsonl(decision({ kind: 'response', prompt_tokens: -1 }), 'session.jsonl', 0)).toEqual([]);
  });

  it('uses the native actor over inherited parent sessions', () => {
    expect(actorFromEnv({ AGENFK_HARNESS: 'sidecar', AGENFK_SESSION_ID: 'session', CLAUDE_CODE_SESSION_ID: 'parent' }))
      .toEqual({ client: 'sidecar', sessionId: 'session' });
  });

  it('distinguishes a Sidecar reviewer reading the plan from an author moving a card over MCP', () => {
    const home = mkdtempSync(join(tmpdir(), 'sidecar-review-mcp-'));
    try {
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      vi.stubEnv('XDG_DATA_HOME', join(home, 'data'));
      const dir = sidecarSessions(home, process.env);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, 'session.jsonl');
      const advanced = (tool: string, args: object) => {
        writeFileSync(file, request + line({ ToolCall: { name: 'mcp__agenfk__' + tool, args } }));
        return readTranscriptIdentity(file).advancedCards;
      };
      expect(advanced('review_brief', { itemId: 'i' })).toBe(false);
      expect(advanced('validate_progress', { itemId: 'i', plan: true })).toBe(false);
      expect(advanced('validate_progress', { itemId: 'i', evidence: 'work' })).toBe(true);
      expect(advanced('update_item', { id: 'i', status: 'REVIEW' })).toBe(true);
      expect(advanced('test_changes', { itemId: 'i' })).toBe(true);
      expect(advanced('review_changes', { itemId: 'i' })).toBe(true);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it('reads only direct calls for the reviewer and rejects renamed transcripts', () => {
    const home = mkdtempSync(join(tmpdir(), 'sidecar-review-'));
    try {
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      vi.stubEnv('XDG_DATA_HOME', join(home, 'data'));
      expect(homedir()).toBe(home);
      const dir = sidecarSessions(home, process.env);
      mkdirSync(dir, { recursive: true });
      const text = request + line({ UserMessage: { text: 'review' } }, 1)
        + line({ ToolCall: { name: 'edit', args: { path: 'src/file' } } }, 2)
        + line({ ToolCall: { name: 'bash', args: { command: 'agenfk verify item' } } }, 3);
      writeFileSync(join(dir, 'session.jsonl'), text);
      expect(readTranscriptIdentity(join(dir, 'session.jsonl'))).toMatchObject({
        sessionId: 'session', client: 'sidecar', edits: ['src/file'], advancedCards: true,
        startedAt: '2026-11-26T00:00:01.000Z', lastAt: '2026-11-26T00:00:03.000Z',
      });
      writeFileSync(join(dir, 'copy.jsonl'), text);
      expect(() => readTranscriptIdentity(join(dir, 'copy.jsonl'))).toThrow(/does not match/);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

it('requires a completed reviewer run covering the latest child transcript', () => {
  const at = '2026-11-26T00:00:02.000Z';
  const run = { harness: 'sidecar', actor: 'reviewer', status: 'done', endedAt: at } as const;
  expect(completedSidecarReview(at, run)).toBe(true);
  expect(completedSidecarReview(at)).toBe(false);
  expect(completedSidecarReview(at, { ...run, status: 'failed' })).toBe(false);
  expect(completedSidecarReview(at, { ...run, status: 'running' })).toBe(false);
  expect(completedSidecarReview(at, { ...run, actor: 'worker' })).toBe(false);
  expect(completedSidecarReview('2026-11-26T00:00:03.000Z', run)).toBe(false);
});

it('binds a Sidecar child to its own journal and an independent agent identity', () => {
  const home = mkdtempSync(join(tmpdir(), 'sidecar-child-'));
  try {
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    vi.stubEnv('XDG_DATA_HOME', join(home, 'data'));
    const dir = sidecarSessions(home, process.env);
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(dir, 'subagents'));
    const file = join(dir, 'subagents', 'session.jsonl');
    const header = (sessionId = 'session', parentId = 'author', reviewer = 'critic', routingId = 'root') =>
      line({ SubAgentSessionStarted: { session_id: sessionId, identity: {
        address: { session_id: routingId, agent_id: reviewer },
        parent: { session_id: 'root', agent_id: parentId },
      } } });
    const calls = request + line({ ToolCall: { name: 'read', args: { path: 'src/lib.rs' } } }, 2) + response;
    const body = line({ SubAgentReviewPolicy: { version: 1 } }) + calls;
    writeFileSync(file, body);
    expect(() => readTranscriptIdentity(file)).toThrow(/child/i);
    writeFileSync(join(dir, 'session.jsonl'), header() + body);
    expect(() => readTranscriptIdentity(join(dir, 'session.jsonl'))).toThrow(/child/i);
    writeFileSync(join(dir, 'root.jsonl'), line({ SessionStarted: { workspace: '/project' } }));
    for (const policy of ['', line({ SubAgentReviewPolicy: { version: 2 } })]) {
      writeFileSync(file, header() + policy + calls);
      expect(() => readTranscriptIdentity(file)).toThrow(/child/i);
    }
    writeFileSync(file, header() + body);
    expect(readTranscriptIdentity(file)).toMatchObject({
      client: 'sidecar', sessionId: 'session', agentId: 'critic', edits: [], advancedCards: false,
    });
    for (const wrong of [
      header('other'), header('session', 'critic'), header() + header(), header('session', ''),
      header('session', 'author', 'critic', 'another-root'),
    ]) {
      writeFileSync(file, wrong + body);
      expect(() => readTranscriptIdentity(file)).toThrow(/child/i);
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

const uuidRequest = 'session:de305d54-75b4-431b-adb2-eb6b9e546014';
const usageRecord = (fields: object, version = '1') => line({ Usage: { record: { version, record: {
  request_id: uuidRequest, session_id: 'session', agent_id: 'worker', requested_model: 'requested',
  prompt_tokens: 100, completion_tokens: 20, ...fields,
} } } });

it('counts direct usage once when a UUID decision response follows in another poll', () => {
  const file = '/sessions/session.jsonl';
  const text = decision({ kind: 'request', request_id: uuidRequest, model: 'requested' })
    + usageRecord({ model: 'effective', workspace: '/repo', cache_read_tokens: 60, cache_write_tokens: 10 });
  const first = processFile(file, text, null, parseSidecarJsonl);
  expect(first.events).toMatchObject([{
    model: 'effective', cwd: '/repo', total: 120, input: 30, cacheRead: 60, cacheWrite: 10, dedupKey: uuidRequest,
  }]);
  const response = decision({ kind: 'response', request_id: uuidRequest, prompt_tokens: 100, completion_tokens: 20 });
  expect(processFile(file, text + response, first.nextState, parseSidecarJsonl).events).toEqual([]);
});

it('accepts independent retry usage without message content and rejects unrelated records', () => {
  const retry = uuidRequest + ':stream-1';
  const text = usageRecord({ request_id: retry }) + usageRecord({ session_id: 'other' })
    + usageRecord({ request_id: 'other:1' }) + usageRecord({}, '2');
  expect(parseSidecarJsonl(text, 'session.jsonl', 0)).toMatchObject([{
    model: 'requested', total: 120, dedupKey: retry,
  }]);
});

it('keeps reported cache buckets when the provider omitted the inclusive prompt count', () => {
  const partial = usageRecord({ prompt_tokens: null, cache_read_tokens: 10, completion_tokens: 3 });
  const [ev] = parseSidecarJsonl(partial, 'session.jsonl', 0);
  expect(ev).toMatchObject({ input: 0, cacheRead: 10, cachedInput: 10, output: 3, total: 13 });
  expect(ev.cacheWrite).toBeUndefined();
});

it('accounts for cache reads, writes and reasoning once across a split Sidecar response', () => {
  const source = '/sessions/subagents/session.jsonl';
  const text = request + decision({ kind: 'response', prompt_tokens: 100, completion_tokens: 20,
    cache_read_tokens: 60, cache_write_tokens: 10, reasoning_tokens: 4 });
  const before = processFile(source, text.slice(0, -4), null, parseSidecarJsonl);
  const after = processFile(source, text, before.nextState, parseSidecarJsonl);
  expect(after.events).toMatchObject([{
    input: 30, cachedInput: 70, cacheRead: 60, cacheWrite: 10,
    output: 20, reasoning: 4, total: 120, model: 'native', sessionId: 'session',
  }]);
  expect(processFile(source, text, after.nextState, parseSidecarJsonl).events).toEqual([]);
});

it('distinguishes an explicit zero from an absent or invalid Sidecar cache metric', () => {
  const usage = (extra: object) => parseSidecarJsonl(request + decision({
    kind: 'response', prompt_tokens: 70, completion_tokens: 8, ...extra,
  }), 'session.jsonl', 0)[0];
  expect(usage({}).cacheWrite).toBeUndefined();
  expect(usage({ cache_write_tokens: 0 }).cacheWrite).toBe(0);
  expect(usage({ cache_read_tokens: 90 }).cacheRead).toBeUndefined();
  expect(usage({ cache_read_tokens: -10 }).cacheRead).toBeUndefined();
  expect(usage({ cache_read_tokens: 70, cache_write_tokens: 10 }).input).toBe(70);
  expect(usage({ reasoning_tokens: 12 }).reasoning).toBe(0);
});
