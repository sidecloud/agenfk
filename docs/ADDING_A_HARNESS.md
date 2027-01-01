# Adding an agent harness

Use the existing client boundaries; a new harness must not own a second workflow engine.

1. Register terminal IDs in `packages/core/src/types.ts` and executable capabilities in desktop `agents.ts`. Detection uses this closed catalog. Declare only verified interactive prompt, print, resume, session-id and approval capabilities. Never replace interactive mode with print mode to make a launch pass.
2. Ship client rules/skills and a thin event adapter in `bin/` when needed. Reuse server/CLI policy; preserve native session/model identity and explicit card association. Never choose an arbitrary active card for telemetry.
3. Wire CLI integration labels and installer/uninstaller lifecycle, including pause/resume. Confirm actual client discovery paths. Installation must not grant host execution or disable a sandbox implicitly.
4. Prepare card context in the trusted desktop main process, after resolving the card workspace. The renderer supplies a card/agent ID, not executable/path/prompt. Follow `PtyRegistry` ownership, cancellation and process cleanup boundaries.
5. Include helpers/rules/runtime dependencies in the release manifest AND packaged-desktop artifacts. A dev checkout success is not packaged success.
6. Test catalogs, native argv, discovery, profile/config preservation, idempotent upgrade, consent refusal, installer/uninstaller, resume, event translation and packaged resources. Then run a real isolated card-to-process test. Record which checks actually ran; unit tests of an adapter are not an end-to-end launch.

For Sidecar, `sidecar profile dump` supplies the source snapshot;
`instructions.inline` holds card context; `--initial-prompt` starts the interactive
turn; host hook consent is independent of tool sandbox settings. See
`SIDECAR_INTEGRATION_PLAN.md` for implementation state and exclusions.
