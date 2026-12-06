# Full project review: where is magnetme-releases up to?

Status: Done
Written by: Claude (chat), 6 Dec 2026
Repo: magnetme-releases

## The job

Haim wants to know exactly where this project stands, the same way we just reviewed all his Claude chats. This is a review only: do not change any code, do not merge, do not deploy.

Go through everything, not a quick pass:

1. Every branch on GitHub (`git ls-remote --heads origin`) that is not merged into the default branch. For each one: what it was for, how far it got, and whether it is still needed, half done or safe to delete (do not delete it).
2. Every open pull request: what it does, whether it is ready, what is blocking it.
3. Commits marked WIP, "not for merge" or "paused", and whether that work was later finished somewhere else.
4. To-do lists, plans and build briefs in the repo (for example `TODO.md`, `docs/`, any `*BRIEF*.md`): which items are done, which are not.
5. Anything in the code that is clearly unfinished: TODO or FIXME comments, features behind a switch that is off, half-wired screens.
6. What is live in production right now, as far as you can tell from the repo and its deploy setup.
7. Open decisions that need Haim.

## What to produce

1. Rewrite `handoff/STATUS.md` in full, so it is accurate, with these sections: What this repo is, Live now, In progress, Unfinished branches and PRs, Waiting on Haim (decisions), Suggested next steps (in priority order).
2. Add a dated entry to this brief's Log with a short summary.
3. Commit only the `handoff/` changes on a branch called `handoff-review` and open a pull request.
4. Then give Haim a short plain-English summary in the chat: the three to five things that matter most, and what he needs to decide.

## Checkpoints

- None. It is read-only apart from `handoff/`.

## Decisions

(none yet)

## Log

- 6 Dec 2026, Claude Code: Review done. Read-only apart from `handoff/`. No release was created, edited or deleted.
  - Latest release is v1.4.6: Windows installer 1.4.6, Mac file still the 1.4.4 build.
  - Found one open pull request and four branches that do not belong in this repo, plus one old draft release.
  - Rewrote `STATUS.md`. Left for Haim: OK to close the pull request, delete the stray branches and delete the draft.
