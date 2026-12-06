# Status: magnetme-releases (desktop app downloads)

Last updated: 6 Dec 2026, by Claude Code, after the review in `briefs/2026-12-06-project-review.md`. Nothing was changed apart from this folder. No release was created, edited or deleted.

This repo is public. Never put code, keys or customer details here.

## What this repo is

The public home of the Magnet-Me desktop app installers, as GitHub Releases. The app's code is in the private repo `magnetme-windows`. This repo holds only a README, this handoff folder and the release files. The download buttons on magnetme.app and the app's own updater fetch from here.

## Live now

- **Latest release: v1.4.6** (2 Dec 2026).
  - Windows installer `MagnetMe-Setup.exe`: version 1.4.6. This matches the newest Windows build of the app.
  - Mac file `MagnetMe.dmg`: still the 1.4.4 build from 2 Oct 2026, carried over unchanged. This also matches the newest Mac build, because no Mac version has been built since then.
- The download link on magnetme.app follows "latest release", so it serves 1.4.6 for Windows and 1.4.4 for Mac. The link still uses the repo's old address from before the move to the Magnet-Me organisation. GitHub redirects it, so it works.
- Earlier releases still listed: v1.4.5 (24 Oct), v1.4.4 (2 Oct), the four "Hot Folder Edition" test pre-releases (14 to 15 Sep, superseded), and the 1.3.x and 1.2.x releases.

## In progress

Nothing in this repo. The next Mac build and the v1.4 feature release are tracked in `magnetme-windows`.

## Unfinished branches and PRs

| Item | What it is | What to do with it |
|---|---|---|
| Pull request #1 (open since 19 Aug 2026) | Adds a writing-style plugin. Nothing to do with releases | Close it. It was opened here by mistake by a cloud session |
| Four branches created by cloud sessions between July and August 2026 | Work that belongs to other projects and landed in this repo by mistake | Delete them after Haim has looked. Because this repo is public, they should not stay. Details are in the private master list |
| Draft release v1.2.84 (June 2026) | A release that was drafted and never published | Delete the draft, or leave it. It is not visible to the public |

There are no to-do lists or plans in this repo.

## Waiting on Haim (decisions)

1. OK to close pull request #1 and delete the four stray branches.
2. OK to delete the old draft release v1.2.84.

## Suggested next steps (in priority order)

1. Remove the stray branches and close pull request #1, so this public repo holds releases and nothing else.
2. When the next Mac build is ready, add it to a new release so the Mac download moves past 1.4.4.
3. Update the download link on magnetme.app to the new repo address at some point. Not urgent while the redirect works.
