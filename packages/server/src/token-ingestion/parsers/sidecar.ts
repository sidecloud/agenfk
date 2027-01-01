import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { sidecarDecision, sidecarSessionId, sidecarUsage, type TokenEvent } from '@agenfk/core';
import type { SessionLogParser } from '../watcher';

interface PendingRequest { id: string; model: string }
interface State { cwd?: string; pending: PendingRequest[] }

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

// UUID requests have a dedicated Usage record, even with redacted Decisions.
// Only older numeric IDs need a request/response join across watcher polls.
export const parseSidecarJsonl: SessionLogParser = (text, sourcePath, offset, ctx) => {
  const sessionId = sidecarSessionId(basename(sourcePath));
  if (!sessionId) return [];
  const saved = ctx?.state as State | undefined;
  const pending = new Map((saved?.pending ?? []).map(r => [r.id, r.model]));
  const events: TokenEvent[] = [];
  let cwd = saved?.cwd;
  for (const line of text.split('\n')) {
    const sourceOffset = offset;
    offset += Buffer.byteLength(line) + 1;
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const workspace = record?.event?.SessionStarted?.workspace;
    if (typeof workspace === 'string') cwd = workspace;
    const usage = sidecarUsage(record?.event, sessionId);
    const row = usage ?? sidecarDecision(record?.event, sessionId);
    if (!row) continue;
    const id = row.request_id;
    if (!usage && !/^\d+$/.test(id.slice(sessionId.length + 1))) continue;
    if (!usage && row.kind === 'request') {
      if (typeof row.model === 'string') pending.set(id, row.model.slice(0, 256));
      // Interrupted requests may never get a response.
      if (pending.size > 128) pending.delete(pending.keys().next().value!);
      continue;
    }
    if (!usage && row.kind !== 'response') continue;
    const name = usage?.model ?? usage?.requested_model ?? pending.get(id);
    const model = typeof name === 'string' && name.trim() ? name.trim().slice(0, 256) : 'unknown';
    if (typeof usage?.workspace === 'string') cwd = usage.workspace;
    pending.delete(id);
    const output = count(row.completion_tokens) ?? 0;
    // Sidecar reports inclusive totals. AgEnFK adds the cache buckets back
    // when aggregating. A missing detail must stay distinct from a known zero.
    const read = count(row.cache_read_tokens);
    const write = count(row.cache_write_tokens);
    const cache = (read ?? 0) + (write ?? 0);
    // With no inclusive count, charge only the input buckets actually known.
    const prompt = count(row.prompt_tokens) ?? cache;
    if (!prompt && !output) continue;
    const cachedInput = cache <= prompt ? cache : 0;
    const reasoning = count(row.reasoning_tokens) ?? 0;
    if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) continue;
    events.push({
      id: randomUUID(), client: 'sidecar', sessionId, model, cwd,
      ts: new Date(record.at).toISOString(), turnId: id, dedupKey: id,
      input: prompt - cachedInput, output, total: prompt + output, cachedInput,
      ...(cache <= prompt && read !== undefined ? { cacheRead: read } : {}),
      ...(cache <= prompt && write !== undefined ? { cacheWrite: write } : {}),
      reasoning: reasoning <= output ? reasoning : 0,
      sourcePath, sourceOffset,
    });
  }
  if (ctx) ctx.state = { cwd, pending: Array.from(pending, ([id, model]) => ({ id, model })) } satisfies State;
  return events;
};
