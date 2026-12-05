# Handoff: how Claude (chat) and Claude Code share work

Claude in the Claude app (chat and voice) and Claude Code can't see each other's conversations. This folder is how they stay on the same page.

- `STATUS.md`: one page on where this project stands right now. Claude Code keeps it current at the end of every session. Read this first.
- `briefs/`: one file per piece of work. The chat side writes a brief when Haim decides something should be built. Claude Code works from it and logs back what it did.

## Brief file format

File name: `YYYY-MM-DD-short-name.md`

```
# <Title>

Status: New | In progress | Waiting on Haim | Done
Written by: Claude (chat), <date>
Repo: <repo name>

## The job
<What to build and why, in plain words>

## Rules / decisions
<What Haim has decided. Fixed unless Haim changes them>

## Checkpoints
<Where Claude Code must stop and wait for Haim>

## Decisions
<Changes Haim makes along the way, dated, in his words>

## Log
<Claude Code adds dated entries here: what it did, what is live, what is left>
```

## Who does what

- Chat side: writes new briefs, reads `STATUS.md` and the logs to catch up before talking to Haim about this project.
- Claude Code: reads briefs at the start of a session, keeps `Status:`, `## Log` and `STATUS.md` up to date, commits `handoff/` with the code.
