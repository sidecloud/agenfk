import * as path from 'node:path';

// FilesystemSessionRepository::default_sessions_dir in Sidecar.
export function sidecarSessions(home: string, env: NodeJS.ProcessEnv): string {
  const data = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support')
    : env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(data, 'sidecar', 'sessions');
}

// The request ID binds the event to the transcript. A filename alone is
// insufficient, particularly for copied or renamed session logs.
export function sidecarSessionId(file: string): string | null {
  const directory = path.dirname(file);
  if (directory !== '.' && directory !== 'subagents') return null;
  return /^([a-zA-Z0-9_-]{1,128})\.jsonl$/.exec(path.basename(file))?.[1] ?? null;
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function requestSuffix(id: unknown, sessionId: string): string {
  return typeof id === 'string' && id.startsWith(sessionId + ':') ? id.slice(sessionId.length + 1) : '';
}

export function sidecarDecision(event: any, sessionId: string) {
  const decision = event?.Decision?.record;
  const suffix = requestSuffix(decision?.record?.request_id, sessionId);
  return decision?.version === '1' && (/^\d+$/.test(suffix) || UUID.test(suffix))
    ? decision.record : null;
}

export function sidecarUsage(event: any, sessionId: string) {
  const usage = event?.Usage?.record;
  const row = usage?.record;
  const suffix = requestSuffix(row?.request_id, sessionId).replace(/:stream-[1-9]\d*$/, '');
  return usage?.version === '1' && row?.session_id === sessionId && UUID.test(suffix) ? row : null;
}
