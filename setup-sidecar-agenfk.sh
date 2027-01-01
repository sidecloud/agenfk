#!/bin/bash
set -euo pipefail

# Local setup only. Does not modify Sidecar source or advance any card.
CONFIG="$HOME/.config/sidecar"
PROFILE="$CONFIG/profiles/agenfk.toml"
HOOK="$CONFIG/hooks/agenfk-bridge.mjs"
REPO="/Users/arthas/PycharmProjects/sidecloud/agenfk"
NODE="$(command -v node)"
SIDECAR="$HOME/bin/sidecar"
[ -f "$PROFILE" ] || { echo "Profile not found: $PROFILE" >&2; exit 1; }
[ -x "$SIDECAR" ] || { echo "Sidecar not found: $SIDECAR" >&2; exit 1; }
for file in packages/cli/bin/agenfk.js bin/agenfk-gatekeeper.mjs bin/agenfk-run-hook.mjs bin/agenfk-pr-hook.mjs packages/server/dist/agent-runs/claude-events.js packages/server/dist/agent-runs/activeWork.js; do
  [ -f "$REPO/$file" ] || { echo "Missing dependency: $REPO/$file" >&2; exit 1; }
done
if grep -Eq '^[[:space:]]*\[hooks\]' "$PROFILE"; then
  echo "Profile already has [hooks]; refusing to duplicate/replace existing configuration." >&2
  exit 1
fi
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$CONFIG/hooks"
cp -p "$PROFILE" "$PROFILE.backup-$STAMP"
[ ! -f "$HOOK" ] || cp -p "$HOOK" "$HOOK.backup-$STAMP"
cat <<'JS' > "$HOOK"
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = '/Users/arthas/PycharmProjects/sidecloud/agenfk';
const cli = path.join(repo, 'packages/cli/bin/agenfk.js');
const bin = path.join(repo, 'bin');
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const event = JSON.parse(raw);
const reply = value => process.stdout.write(JSON.stringify(value));
const names = { write: 'Write', edit: 'Edit', bash: 'Bash', read: 'Read' };
const payload = {
  hook_event_name: event.event,
  session_id: event.session_id,
  cwd: event.cwd,
  tool_name: names[event.tool_name] ?? event.tool_name,
  tool_input: {
    file_path: event.tool_input?.path,
    command: event.tool_input?.command,
  },
};
function run(script, args = [], data) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: event.cwd,
    env: {
      ...process.env,
      AGENFK_SESSION_ID: event.session_id,
      AGENFK_MODEL: event.model,
    },
    input: data === undefined ? undefined : JSON.stringify(data),
    encoding: 'utf8', timeout: 12000, maxBuffer: 65536,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`AgEnFK: ${path.basename(script)} falhou. Confira servidor, card e instalação.`);
  }
  const text = result.stdout.trim();
  return text ? JSON.parse(text) : null;
}
try {
  switch (event.event) {
    case 'PreToolUse': {
      const item = process.env.AGENFK_ITEM_ID;
      if (!item) throw new Error('Inicie o Sidecar com AGENFK_ITEM_ID=<ID completo da card>.');
      const authorization = run(cli, [
        'gatekeeper', '--item-id', item, '--session', event.session_id, '--json',
      ]);
      if (authorization?.authorized !== true) {
        reply({ decision: 'deny', reason: authorization?.message ?? 'Card não autorizada.' });
        break;
      }
      const gate = run(path.join(bin, 'agenfk-gatekeeper.mjs'), [], payload);
      reply(gate?.decision === 'block'
        ? { decision: 'deny', reason: gate.reason }
        : { decision: 'allow' });
      break;
    }
    case 'PostToolUse': {
      run(path.join(bin, 'agenfk-run-hook.mjs'), ['--client', 'sidecar'], payload);
      if (event.tool_name === 'bash') {
        const context = run(path.join(bin, 'agenfk-pr-hook.mjs'), ['--client', 'sidecar'], payload);
        if (context?.message) reply({ additional_context: context.message });
      }
      break;
    }
    case 'Stop':
      reply({ decision: 'accept' });
      break;
    case 'SessionEnd':
      run(path.join(bin, 'agenfk-run-hook.mjs'), ['--client', 'sidecar'], payload);
      reply({});
      break;
  }
} catch (error) {
  if (event.event === 'PreToolUse') reply({ decision: 'deny', reason: error.message });
  else { console.error(error.message); process.exitCode = 1; }
}
JS
"$NODE" --check "$HOOK"
# Normalize the spelling accepted by this Sidecar version (backup already saved).
"$NODE" --input-type=module - "$PROFILE" <<'JS'
import fs from 'node:fs';
const file = process.argv[2];
const original = fs.readFileSync(file, 'utf8');
const normalized = original.replace(
  /^(\s*reasoning_effort\s*=\s*)"xhigh"(\s*(?:#.*)?)$/gm,
  '$1"x_high"$2',
);
if (normalized !== original) {
  fs.writeFileSync(file, normalized);
  console.log('Normalized reasoning_effort: xhigh -> x_high');
}
JS
# Absolute interpreter path: hooks do not depend on the frontend's PATH.
cat <<EOF >> "$PROFILE"

[hooks]
version = 1

[[hooks.PreToolUse]]
command = ["$NODE", "$HOOK"]
tools = ["write", "edit"]
timeout_ms = 60000
on_error = "deny"

[[hooks.PostToolUse]]
command = ["$NODE", "$HOOK"]
timeout_ms = 60000
on_error = "warn"

[[hooks.Stop]]
command = ["$NODE", "$HOOK"]
on_error = "accept"

[[hooks.SessionEnd]]
command = ["$NODE", "$HOOK"]
timeout_ms = 60000
on_error = "warn"
EOF
if ! "$SIDECAR" --allow-host-hooks -c "$PROFILE" profile dump >/dev/null; then
  cp -p "$PROFILE.backup-$STAMP" "$PROFILE"
  echo "Profile validation failed; original profile restored." >&2
  exit 1
fi
printf '\nConfigured and profile parsed successfully. Model settings preserved.\n'
printf 'Profile backup: %s\n' "$PROFILE.backup-$STAMP"
printf '\nFrom the story worktree, start with:\n\n'
printf 'AGENFK_ITEM_ID=0bbcde59-1891-4e7f-9333-2b0f5744239b \\\n'
printf '  ~/bin/sidecar --allow-host-hooks -c ~/.config/sidecar/profiles/agenfk.toml\n'
printf '\nFirst prompt: Read ~/.claude/skills/agenfk/SKILL.md and follow the workflow for story 0bbcde59-1891-4e7f-9333-2b0f5744239b, already IN_PROGRESS.\n'
printf 'No source changes, task advancement, or LLM requests were performed by this setup.\n'
