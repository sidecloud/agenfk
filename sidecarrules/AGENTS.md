# AgEnFK workflow for Sidecar

Load the `agenfk` skill to start or resume work. Use the `agenfk` CLI for workflow operations and identify the card explicitly. Follow the project's flow and exit criteria. Before editing, authorize the intended card through `agenfk gatekeeper --item-id <id>` and confirm its branch/workspace. Record progress and unresolved decisions on the card. Advance only through `agenfk verify` with concrete evidence; never manufacture approval or evidence.

Native Sidecar command hooks enforce tool policy and report activity when configured and explicitly authorized by the user. They do not consume a task queue or answer human questions. Do not assume a card comment resumes a headless session. When scope is ambiguous, record the question and stop for a human decision.

When the CLI cannot reach the local API, use the configured AgEnFK MCP tools. Call `workflow_gatekeeper` with the card ID before edits. Use `validate_progress` with evidence and no command to run the project's configured verification. Check for an active run before retrying a timed-out call.

At an independent review step, obtain `review_brief`. On a build with persisted child reviews enabled, pass the brief to `agent` with `read_only: true`. Review the returned findings and ask the same reviewer to read fixes with `resume_id`. Record its `log_path` and the resolved findings via `record_review`. If native read-only review is unavailable, use a separate read-only session. Never submit the author's transcript as the reviewer.

Sidecar's `-p` mode is one-shot and noninteractive. Keep the interactive terminal for interactive work. Do not disable the sandbox or authorize host hooks on behalf of the user.
