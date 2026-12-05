# Working on this repo

This repo belongs to Magnet-Me (owner: Haim). Haim plans work with Claude in the Claude app (chat and voice), then builds it with Claude Code. Those two cannot see each other's conversations, so this repo's `handoff/` folder is the shared memory between them. Treat it as part of the job, not paperwork.

## At the start of every session

1. Read `handoff/STATUS.md` (where this project stands right now).
2. List `handoff/briefs/` and read every brief whose `Status:` line is `New` or `In progress`.
3. If Haim's request matches a brief, work from that brief. If it matches none, carry on with his request as normal.
4. If a brief is `New` and you start on it, change its status to `In progress`.

## While you work

- When a brief has a checkpoint ("report before you change anything", "wait for my approval"), stop there and wait for Haim.
- If Haim changes a decision in this session, write the change into the brief's `## Decisions` section in his words, with the date. The chat side reads these.

## At the end of every session (or before you stop to wait for Haim)

1. Add a dated entry to the bottom of the brief's `## Log` section: what you did, what is live, what is not done, and anything Haim must do himself.
2. Set the brief's `Status:` to `In progress`, `Waiting on Haim` or `Done`.
3. Update `handoff/STATUS.md` so it is true for someone who has never seen this session: what is live, what is in progress, open decisions, and the next step.
4. Commit the `handoff/` changes in the same branch or pull request as the code they describe.

## House rules

- Australian English. AUD. Never use an em dash in anything you write.
- Plain language in logs and status: Haim reads them on his phone.
- Never log passwords, API keys, tokens or customer personal details in `handoff/`.
