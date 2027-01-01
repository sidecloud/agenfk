# Sidecar integration and acceptance plan

Target the stable AgEnFK branch first. Recheck the next release separately before
submitting upstream. The reference clients for workflow enforcement are Claude
Code and pi. The [client table](../AFK_ARCHITECTURE.md#supported-ai-clients)
describes the different mechanisms.

## What works today

Sidecar [#294](https://github.com/sidecloud/sidecar/pull/294) landed native
version 1 hooks and interactive bootstrap on main. Check the executable with
`sidecar --help` and `sidecar profile --help`. The required capabilities are
`--profile`, `profile dump`, `--allow-host-hooks`, and `--initial-prompt`.
The terminal uses `--resume <id>` for an existing conversation. The installed
build used for the isolated smoke test was 0.1.105+13e3b33.

| Capability | AgEnFK implementation | Remaining acceptance |
|---|---|---|
| Installation | Dedicated skills manifest, shared Claude directory detection, opt-in stdio MCP, pause, resume and cleanup | Exercise upgrade from an old untracked installation in a copy of a user home |
| Card launch | Private copy of the resolved profile, explicit host consent, a separate prompt for inherited commands, interactive bootstrap | Test the installed desktop app and a user-selected model |
| Workflow | PreToolUse checks the explicit card and workspace for write/edit, and runs the shared access policy | Check a nested project and a real worktree with a linked checkout |
| Activity | PostToolUse records the native model and session, Stop leaves the run open, SessionEnd closes it | Exercise a real successful PR reminder and interrupted sessions |
| Resume | Desktop detects `--session-id` and falls back to `BENCH_SESSION_ID` on older builds. Resume uses the saved ID without another prompt | Test restart and tmux attachment |
| Usage and review | Read versioned Usage events and older numeric Decision pairs. Bind direct tool calls to the reviewer's own journal | Repeat the verified macOS delegation scenario on other platforms |
| Isolation | Native Sidecar sandbox remains enabled. Host hooks and stdio MCP require separate trust decisions | Airlock has its own acceptance criteria and remains outside this PR |

## Work order and ownership

### A1–A3 · AgEnFK fork

1. **A1 — install and remove safely.** Keep personal skills, symlinks, profile
   sources and other MCP servers intact. Exercise repeated install, pause,
   resume and uninstall. A generated copy with ambiguous card boundaries must
   fail before launch. A user-edited skill must survive cleanup.
2. **A2 — bind a launch to one card.** Prepare the profile from the resolved
   card workspace. Refuse missing scope, consent refusal and cross-project edits.
   Verify that an inactive card stays blocked when another card is active.
   Keep one run per activation, identify the model from the native event and
   ignore failed pushes for PR sizing.
3. **A3 — distribute and verify.** Build the CLI, API, UI and desktop. Test the
   packaged helpers away from the source tree. Replay a native transcript across
   two polls, check its session journal and reject mismatched review identities.
   Preserve CLI-only use where the sandbox allows local API access.

### S1–S4 · Sidecar through AgEnFK

Create each task on the project linked to the current Sidecar checkout. Use
a worktree based on its current main. Verify that the selected project and
profile resolve there before the first turn. Preserve the user's provider,
model, sandbox, existing hooks and MCP choices. Keep these changes generic
and submit them in the Sidecar repository through Sidecar itself.

1. **S1 — public session identity** (after A2). Add a documented fresh-session
   ID option to the TUI and one-shot entry points. Reject malformed IDs,
   conflicting resume requests and accidental reuse of existing logs. Keep
   existing benchmark callers working. Test that the TUI, hook payload, journal
   and exact resume agree, including isolation from child and peer sessions.
   Cover unknown IDs and opening a saved conversation without replaying its
   initial prompt.
2. **S2 — reliable hook results** (independent of S1). Skip empty post-tool
   context instead of inserting a blank user message. Expose structured tool
   outcome and shell exit status in a backwards-compatible payload. Document
   and test Stop versus SessionEnd for quit, failure, switch and resume. Include
   root and subagent tool calls. Keep hook consent explicit.
3. **S3 — shared skill discovery** (independent). Add global `~/.agents/skills`
   as a low-priority source. Preserve native and project overrides. Deduplicate
   by resolved path and case-insensitive name. Test a shared Claude symlink,
   collisions, missing directories, and a project-local override.
4. **S4 — durable usage and review evidence** (after S1). Document the versioned
   request ID, timestamp, model, workspace and token fields. Verify uniqueness
   after resume, partial writes, and any cache or reasoning counts available
   from providers. Prefer metadata-only evidence where possible. Exercise
   independent reviewer identity and explain what survives transcript redaction.
   - **S4.1 — subagent transcripts.** Opt in to a separate journal with its
     own identity, parent link, timestamps and direct tool calls. Leave
     ephemeral sessions private by default.
   - **S4.2 — read-only delegation.** Enforce a read-only tool set in the
     child, report its start and end, and bind resume to its original parent.
   - **S4.3 — request usage.** Emit content-free records in the session that
     owns the request. Keep unavailable counters distinct from explicit zero.
   - **Acceptance.** Delegate a read-only review from a real Sidecar author.
     Verify the child appears as a reviewer in Agent Runs even if it only
     reads files. Check that AgEnFK accepts the child's transcript and
     rejects the author's, a renamed copy, a stale review, and a reviewer
     that edited the tree or advanced the card. Cover concurrent children,
     cancellation and resume. A separate top-level session does not prove
     this native delegation path.

For each card, read the AgEnFK skill when available, the assigned card and
its flow. Run the gatekeeper before editing and record evidence on the board.
Have Sidecar call `validate_progress` with evidence and no command.
The configured `just test` runs the workspace tests and checks the hosted
build without the TUI. A plan only predicts what will run. Record the branch,
review range and any blockers. At REVIEW, hand the official `review_brief`
to a read-only reviewer. On older builds, use a separate Sidecar process with its
own session ID and journal. The author checks the findings, fixes or explains
each one, calls `record_review` with the reviewer's actual transcript, and
uses `validate_progress` for REVIEW and TEST. A comment alone does not wake
an idle TUI.

The card overview streams the latest output during validation. For Sidecar,
the MCP reply on a failed suite includes a run ID and the last 25 lines of
output, bounded in size. The model must treat test output as untrusted data.

### A4–A5 · AgEnFK follow-up and release

- **A4 — adopt native contracts.** After S1, prefer the supported option and
  retain a tested compatibility path for older executables. After S2, prefer
  structured outcomes. After S3, avoid duplicate global installs and retain
  existing private copies. After S4, ingest only verified usage fields and
  validate child reviewer identities. Expose `review_brief` and
  `record_review` to the author and limit the reviewer to read-only tools.
  Register the review at dispatch and end it on completion or interruption.
  The normal edit hook cannot report a read-only session on its own.
- **A5 — release gate.** From an installed build, start S1 with the chosen
  real profile, close and reopen it, verify a single board history, inspect
  the diff and request independent review. Repeat with MCP disabled and enabled
  where supported. Check macOS and Linux, document any untested platform,
  run the full AgEnFK suite, and attach sanitized results to the PR.
  Recheck the upstream beta changes in the client catalog and model detection
  before retargeting. Do not promote the support level until these checks pass.

## S1 field test

Sidecar [#385](https://github.com/sidecloud/sidecar/pull/385) added the public
`--session-id` flag. On macOS, the default flow reached DONE on the worktree based on
`d24acc6`. The implementation and independent review ran in separate
Sidecar sessions using a real provider. The reviewer found a Unix socket
path limit that the initial tests missed. The author added a check before
reserving the log and a regression test. The reviewer re-read the fix.
AgEnFK accepted the independent transcript and the author recorded one
fixed finding. The final server-run `just test` reported 2,607 passes,
10 ignored tests and no failures. All six session identity CLI cases passed,
as did the hosted build check. The final run followed a Dragonfly outage
and an intermittent 100 ms timeout in an unchanged test.

The run used a temporary local coordinator for session launch, review
handoff and run registration. Recovery from the service interruption and
the test retry required intervention. The installed Sidecar still used
`BENCH_SESSION_ID` to start these sessions. The Rust CLI tests exercised
the new flag. Native child review, shared skill discovery and installed
desktop launch were outside S1.

## Hook results and independent journals

Sidecar [#388](https://github.com/sidecloud/sidecar/pull/388) added
structured tool outcomes and session lifecycle handling. The independent
reviewer checked four fixes, including cancellation during a session switch.
The macOS suite passed 2,623 tests with 10 ignored. Linux CI passed.

Sidecar [#387](https://github.com/sidecloud/sidecar/pull/387) added opt-in
child journals. The macOS suite passed 2,630 tests with 10 ignored and Linux
CI passed. The native PTY smoke test on both branches exercised fresh IDs,
blocked and allowed writes, end of turn, shutdown while paused and exact
resume without replaying the prompt.

Sidecar [#390](https://github.com/sidecloud/sidecar/pull/390) added read-only
delegation and resume from the same parent. The macOS suite passed 2,664
tests with 10 ignored. The hosted build and Linux CI passed.

A live check on Sidecar 0.1.108+bdf6b77 started a reviewer, resumed the
author and asked the same reviewer to read the file again. Both reviewer
runs had the same child ID. The review check accepted the child journal and
rejected the author's identity and a stale tree. All eight provider requests
were counted once across the two sessions. The API and provider agreed on
8,360 input tokens (including 2,544 cached) and 405 output tokens.

## Shared skill discovery

Sidecar [#386](https://github.com/sidecloud/sidecar/pull/386) added the
low-priority `~/.agents/skills` source. Its independent review caught a
case where a rejected name collision hid another valid alias. The regression
test and fix passed review. The macOS suite passed 2,619 tests with 10
ignored, and the hosted build check and Linux CI passed.

Use a separate Cargo target directory for each active Sidecar worktree.
Shared output retained another branch's hook types and the TUI build
script's original Git paths. A worktree's first build must regenerate
workspace artifacts even when it reuses downloaded dependencies.

## Live usage comparison

Sidecar [#389](https://github.com/sidecloud/sidecar/pull/389) added versioned
usage events. The macOS suite passed 2,658 tests with 10 ignored. Linux CI
passed.

Two isolated macOS sessions used the S4.3 executable and an OpenAI-compatible
proxy serving `gpt-6.1-sol`. Each session made two calls, resumed with the
same ID and made two more. All eight requests reached their test cards once.
The API and provider agreed on the following counts.

| Session | Input including cache | Cache read | Cache write | Output | Total |
|---|---:|---:|---:|---:|---:|
| Short prompt | 3,746 | 0 | 0 | 62 | 3,808 |
| Repeated prefix | 10,482 | 7,789 | 0 | 62 | 10,544 |

Cache reads were measurable even when the proxy reported zero writes.
When a provider omits a cache field, the corresponding detail stays absent.
These checks compare usage counters only. Billing is provider-specific.

## Local smoke test

Use a disposable HOME, XDG directories, project and database. Let the local
API publish its port and use a loopback OpenAI-compatible fixture with no
provider credentials. Copy the built desktop Sidecar resources outside the
checkout. Generate a profile through its setup helper and check mode 0600.
With only those trusted hooks, run a TODO write, an active write, a failed
local push and a read via `mcp__agenfk__get_item`. Open an interactive PTY
with `--initial-prompt`, observe the running card after Stop, pause in the
fixture and quit. Check SessionEnd, recorded model, session journal, native
transcript identity and token counts. Reopen the same ID with
`--resume`, check for the original reply and verify that the model received
no extra request. Shut down every child process.

The macOS smoke test passed all 15 checks with the packaged helpers, a real
Sidecar PTY, a local AgEnFK API and a simulated model. It included a clean
exit and native resume. A successful push was covered only by a simulated
hook reply. The installed Electron app, tmux recovery and
independent human review still need A5 verification.

Automatic pickup of arbitrary cards, headless answers to human questions
and Airlock support are separate features.
