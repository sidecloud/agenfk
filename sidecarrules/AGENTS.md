# AgEnFK workflow for Sidecar

Load the `agenfk` skill to start or resume work. Use the `agenfk` CLI for workflow operations and identify the card explicitly. Follow the project's flow and exit criteria. Before editing, authorize the intended card through `agenfk gatekeeper --item-id <id>` and confirm its branch/workspace. Record progress and unresolved decisions on the card. Advance only through `agenfk verify` with concrete evidence; never manufacture approval or evidence.

Native Sidecar command hooks enforce tool policy and report activity when configured and explicitly authorized by the user. They do not consume a task queue or answer human questions. Do not assume a card comment resumes a headless session. When scope is ambiguous, record the question and stop for a human decision.

Sidecar's `-p` mode is one-shot and noninteractive; an interactive terminal must not be silently replaced with that mode. Do not disable the sandbox or authorize host hooks on behalf of the user.
