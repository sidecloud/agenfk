import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentCommand } from './agents.js';

export interface SidecarLaunchRequest {
  readonly itemId: string;
  readonly cwd: string;
  readonly prompt: string;
  readonly command: AgentCommand;
}

export interface SidecarLaunchDeps {
  readonly consent: () => Promise<{ approved: boolean; profile?: string }>;
  readonly directory: string;
  readonly executable: string;
  readonly prepare: (input: { itemId: string; destination: string; profile?: string; cwd: string; executable: string; context: string }) => Promise<string>;
}

/** Prepares a private profile before spawning; refusal never starts a process. */
export async function prepareSidecarLaunch(request: SidecarLaunchRequest, deps: SidecarLaunchDeps): Promise<AgentCommand> {
  const choice = await deps.consent();
  if (!choice.approved) throw new Error('Sidecar host hooks were not authorized. No session was started.');
  const destination = path.join(deps.directory, request.itemId, `${randomUUID()}.toml`);
  const profile = await deps.prepare({
    itemId: request.itemId, destination, profile: choice.profile, cwd: request.cwd,
    executable: deps.executable, context: request.prompt,
  });
  const args = [...request.command.args];
  const bootstrap = args.indexOf('--initial-prompt');
  if (bootstrap >= 0) args.splice(bootstrap, 2,
    '--initial-prompt', 'Load the agenfk skill, read the card identified in your instructions, and follow its current flow.');
  return { file: deps.executable, args: ['--allow-host-hooks', '-c', profile, ...args] };
}
