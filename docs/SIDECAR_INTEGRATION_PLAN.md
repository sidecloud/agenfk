# First-class Sidecar integration

Branch: `feat/sidecar-agent` in the Sidecloud fork. No merge or global install is implied.

## Contract

Use Sidecar's own `profile dump` as the source of configuration. Preserve the user's model, advisor, instructions, tools and existing hooks. Add only AgEnFK-owned handlers and an explicit card context. Integration scripts are shipped and maintained by AgEnFK, not temporary user wrappers. Never substitute noninteractive `-p` for a terminal launch or silently authorize host hooks/disable the sandbox.

## Steps and acceptance

1. Register Sidecar in the shared terminal catalog, detection and desktop launcher; test real supported argv and reject unsupported initial interactive prompts rather than drop the card. Commit: `feat(sidecar): register native agent capabilities`.
2. Ship a Sidecar adapter calling the existing enforcement/reporting scripts with native event translation, explicit card/session/model identity, bounded subprocesses and one native JSON response. Cover all four events, failures, project boundaries and no arbitrary active-card selection. Commit: `feat(sidecar): ship native workflow hook adapter`.
3. Add a profile setup helper: dump selected/default profile via Sidecar, parse TOML using `smol-toml` (new runtime dependency; preserves values but not comments), reconcile owned hooks idempotently, preserve unrelated values and original files, and write private output. Card identity is an explicit launch/setup input, not guessed. Commit: `feat(sidecar): configure workflow hooks from native profile dumps`.
4. Wire install/uninstall/pause/resume and skills through existing installer conventions; do not modify a user's default profile without explicit selection. Expose Sidecar alongside the other integrations, including detection/list metadata. Commit: `feat(sidecar): manage integration lifecycle and skills`.
5. Wire desktop launch to a generated private execution profile and explicit host-hook authorization; keep interactive terminal mode. Confirm initial-turn submission using native Sidecar behavior; report any missing capability instead of keystroke delays. Resume only a recorded native session identity. Commit: `feat(sidecar): launch card-scoped interactive sessions`.
6. Run focused tests, builds and project suite. Validate real Sidecar/AgEnFK with peer in isolated fixtures: deny without authorization, allow on the correct card, board identity, post feedback, Stop continuation, End cleanup. Record evidence and remaining limitations. Commit: `test(sidecar): verify first-class integration lifecycle`.

## Explicit exclusions

No Airlock claim, arbitrary-question board coordinator, automatic TODO pickup or permission bypass is introduced. Hook support in Sidecar currently lives on its separate `feat/generic-hooks` branch; require a compatible executable and reject unsupported versions/capabilities clearly. `instructions.inline` is model context, not proof a first turn has started.
