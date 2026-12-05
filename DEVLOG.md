# Dev log

A plain record of how NAS Transfer was built: what went wrong, how it was fixed, and what is still unproven.
Add a new entry at the top of "Log" whenever something changes. Keep it honest: if something was not tested, say so.

## Why this app exists

Copying large files from a Mac to a Synology NAS over Tailscale, using Finder (SMB), failed with error -51 on a slow link (about 465 ms round trip).
The fix was to stop using Finder and use `rsync` over SSH instead, which can resume. NAS Transfer is a friendly window around that.

## How it works

- Electron app (Mac). It uses the Mac's own `ssh` and Apple's `rsync` (`openrsync`, rsync 2.6.9 compatible). Nothing else is installed.
- One SSH connection is opened at sign-in (the password is typed once and held in memory only) and reused for folder browsing, comparing and copying.
- A copy is planned first with a dry run (`rsync -n`), then run. There is no `--delete` anywhere, so nothing on the NAS is ever deleted.
- QuickConnect is only used to check that an ID exists. Transfers go to the NAS address (for example its Tailscale address), because QuickConnect cannot carry SSH.

## Log

### 1.1.7 (2026-12-05): the check must not say "all correct" when it is not

The tester's round 8 confirmed the 1.1.6 name fix (51 names incl. 40 with U+202F, output cut into 1 to 64 byte pieces: 1.1.5 lost up to 44, 1.1.6 lost none) and found that the result screen could still show a green "all correct": copy failures were ignored, unreadable files and skipped links were not shown, skipped existing files were implied to be compared, empty folders were never checked, a connection drop in a later checksum batch gave the wrong reason and counted unchecked files as passed, and a killed ssh made files look missing. All fixed as listed in CHANGELOG.md. Not click-tested in the real window; the dropped-connection case is covered by reading only, since the engine tests do not go through ssh. Empty folders are still not verified, only reported.

### 1.1.6 (2026-12-05): false "missing" file on big folders

The author noticed that big checks always reported exactly one file missing, and the 1.1.5 check of a 9,044-file folder named a screenshot whose name has U+202F. Cause: the app joined the NAS's output chunk by chunk as separate strings, so a multi-byte character straddling a chunk boundary became garbage and the name no longer matched. Only large listings are long enough to cross a chunk boundary, hence "only big transfers". Fixed with UTF-8 stream decoding in the NAS stat, checksum and rsync-progress readers. Shown with a small script (old way breaks the name, new way keeps it); there is no automated test for it because the engine tests do not go through ssh. Consequence before the fix: a false "missing" in the check; in a copy, an existing file could look new (harmless with skip/newer modes, which never overwrite blindly). Not yet confirmed on the real NAS.

### 1.1.5 (2026-12-05): time left, totals, tick behaviour

The author checked a 91.9 GB folder: the Mac side was 9,044 files and 91.92 GB (confirmed independently), 9,043 files on the NAS passed size and checksum, one was missing (a screenshot whose name has U+202F before PM; copy and check handle such names in a local test, so the cause on the NAS is unknown). Finder showed 69.8 GB for the NAS folder; the author then confirmed through QuickConnect that the NAS size matched, so Finder's figure over SMB was misleading. Added: time left during the checksum phase, size totals on the result boxes, and the option behaviour above. Not previewed against the real NAS beyond the author's check.

### 1.1.4 (2026-12-04): check results screen

The author asked for a clearer check report. It now has Local files / NAS files / Failed boxes that open file lists, with a reason for each failed file. While building it, a bug turned up: the main process merged the check result over its own `ok` flag, so any check with problems was shown as "The check could not run" and the problem list never appeared. Fixed (the result now carries `ran`). Tested with the engine tests and a browser preview with sample data; not yet seen against the real NAS.

### 1.1.3 (2026-12-04): wording

The author read "Update if newer: Copy only when the Mac file is newer" as meaning missing files would not be added. The mode does add them; only the description was unclear, and is now fixed.

### 1.1.2 (2026-12-04): guide text, security policy, history clean-up

A fourth review round of the published code (fresh clone, release zip, history) found no new code bugs and a few publishing issues:
- PB-01/02: the guide and README told users to enable the rsync service (not used) and to use their normal DSM account. Now SSH only; a dedicated limited DSM user, SSH off when idle, firewall limited to Tailscale and home, no port-forwarding, Auto Block.
- PB-03/04/06: added SECURITY.md, the Inter/Manrope licence text, and the zip's SHA-256 in the release notes.
- An early commit (a web edit of the README) carried the author's personal email. Its author and committer were rewritten to the GitHub private address, tags v1.0.0 and v1.1.1 re-pointed, force-pushed, a backup bundle kept outside the repository. The rewritten files are identical; only that commit's author changed (commit ids from it onward changed). The repository is private.
- The v1.0.0 release is marked superseded. No v1.0.1 release was ever published.
- Still open: NT-11 (not notarised), NT-18/19 (approximate progress). The checksum check and host-key prompt were tried by the author on the real NAS, who reported everything good (no detailed results recorded), but long copies and dropped connections are still unproven.

### 1.1.0 (2026-12-04): verification and the remaining review items

Requested by the author: after a copy, prove that nothing is missing or damaged.

- New `verify` step (in `lib/transfer.js`). Size check is always done; the checksum check (sha256, or md5 if the NAS has no sha256sum) is on by default and computes the hash separately on the Mac and on the NAS. Same-size damage is only caught by the checksum; the test proves it.
- "Only check" mode reuses the plan to compare a Mac folder against what is already on the NAS without copying.
- NT-09 fixed: fingerprint shown and confirmed on first sign-in, then `StrictHostKeyChecking yes`. NT-15 fixed (confirm on close). NT-17 reduced: askpass answers only password prompts. NT-21 fixed (empty folders created). NT-22 fixed: leftovers of verified files are removed with `rm -f` on our own `.nastx-partial` path only, then `rmdir` (which cannot remove a non-empty folder).
- Not tested on the real NAS yet: the remote `xargs -0 -n 1 sh -c 'sha256sum'` command, speed of checksums on the NAS for tens of GB, the host-key prompt. Local tests pass.
- Still open: NT-11 (not notarised, no asar, RunAsNode fuse), NT-18/19 (progress approximate).

### 1.0.1 (2026-12-04): fixes from the red-team review

A separate tester session reviewed 1.0.0 against a lab with a fake `ssh` (the real NAS was not contacted) and found three high-severity data-safety bugs. All three were real and are fixed. Full report: `SECURITY_REPORT.md` (kept outside this repository for now).

| ID | Problem | Fix |
|---|---|---|
| NT-01 High | `--partial` left half-copied files under their final name. Skip mode then treated them as finished, and an interrupted overwrite destroyed the old NAS copy | Half files now live in a hidden `.nastx-partial` folder and only get the real name when complete |
| NT-02 High | The comparison read rsync's text output, which escapes non-Latin names. Japanese, emoji, decomposed accents and line-break names were silently left out of the plan, so no pop-up and they could be overwritten | The comparison is now built in the app from the exact file names. rsync is told exactly which files to copy (`--files-from`); names with a line break are copied one by one |
| NT-03 High | Stop during "Comparing" did nothing; the copy started anyway | Stop is a real state now: it stops the comparison, and the copy refuses to start after it |
| NT-04 | Keep both overwrote an existing `name (2)` | Uses the first free number and never overwrites |
| NT-05 | The copy ran over the whole folder, not just what was approved | Copies only the approved list; new files use `--ignore-existing` |
| NT-06 | One unreadable file blocked the whole comparison; failures were retried for 5 minutes and rsync's message was hidden | Problem files are listed, the rest is copied, only real connection errors are retried, and the reason is shown |
| NT-07 | A rejected password could be re-sent up to 20 times (Synology auto-blocks after about 10) | After one rejection it stops and asks you to sign in again |
| NT-08 | The check for the rsync service (port 873) blocked users, but the app copies over SSH | Now a hint, not a blocker |
| NT-10, 12, 13, 14, 16 | QuickConnect followed any host; symlink source said "already on the NAS"; a file named `__proto__` turned Skip into Overwrite; same-named folders shared answers; remote `stat` without `--` | Fixed. Also: SSH forwarding switched off, Stop button in the pop-up |

Round 2 of the review (same day) found a new high-severity bug in the fix itself:

| ID | Problem | Fix |
|---|---|---|
| NT-20 High | When reading the NAS's file sizes, the last existing file got a stray line break added to its name, so it was not found and was treated as "new": no pop-up, no overwrite, but the app still reported it as copied | The stray line break is ignored. Tests now cover one and several existing files |
| NT-21 | Empty folders are no longer created on the NAS (only folders containing a copied file) | Known, not fixed |
| NT-22 | A leftover `.nastx-partial` file can stay after a cancelled copy that was later resumed (seen with openrsync in the lab) | Known, not fixed. To check on the real NAS. The leftover is harmless but takes space |

The engine test now covers: unusual names, an interrupted copy, files that appear after the plan, Stop before the copy, keep-both numbering, same-named folders, symlinks and unreadable folders.

Not fixed in 1.0.1 (known, lower risk):
- NT-09: the NAS's SSH key is trusted on first use, with no fingerprint prompt.
- NT-11: the app is still not notarised, not packed as asar, and Electron's RunAsNode fuse is still on.
- NT-15: closing the window during a copy does not ask for confirmation.
- NT-17: the password is kept in memory for the whole session so the app can reconnect, and the sign-in helper answers every prompt with it.
- NT-18, 19: progress and time left are approximate; there is no per-file report and no verification-code field.
- Empty folders are no longer created on the NAS (only files are copied).
- The red-team lab used a local stand-in for the NAS. On the real Synology the new file comparison (`stat`) and the hidden partial folder are **not yet tested**.

### 1.0.0 (2026-12-04): first release

Everything below was found while the author tested the real app against their own Synology NAS (DSM 7.2) over Tailscale.

| # | Problem | Cause | Fix |
|---|---|---|---|
| 1 | Provider "tick" circle was oval | Flexbox squeezed it | Fixed size, never shrinks |
| 2 | QuickConnect check said "No NAS found" for a real ID | Synology's lookup answers with a redirect to a regional server and the app did not follow it | App now follows the redirect |
| 3 | A second NAS's ID said "Service not found" | Some NAS register their web service under a different name (`dsm_portal_https`) | App tries both names |
| 4 | Question: does the check really verify IDs? | It does. Made-up IDs are rejected with Synology's own "Alias not found" | Explained in the app: the check only proves the ID exists |
| 5 | Browsing NAS folders before signing in showed "Can't open user config file null" | No SSH settings existed yet | Guard added: "Not signed in yet." |
| 6 | Sign-in failed: "ControlPath too long" | macOS temp folders are long and SSH limits the helper socket path to 104 characters | Short folder under `/tmp` |
| 7 | **Transfer said "finished" but copied nothing** | The NAS marks new files with `<` in the dry-run output and the app only looked for `>`, so it saw zero files and reported success | App accepts both |
| 8 | Finish screen showed `NaN` and `undefined` | The engine did not report the copied/skipped counts | Counts now reported |
| 9 | Pressing Enter on a remembered address did not run the checks | Checks only ran when the text changed | Enter always runs them; checks also run when the page opens with remembered values |
| 10 | "Ask me each time" did not ask when the same file was sent again | rsync lists nothing for identical files, so there was nothing to ask about | In that mode existing files are always listed, with a note when they look identical. Other modes still skip identical files so resuming is quick |
| 11 | App quit with "quit unexpectedly" when closed from outside | Exiting inside the signal handler crashed Electron | Handler now asks the app to quit normally; closing both ways produced no new crash report |
| 12 | Dock icon differed from the in-app icon | Two different drawings | One drawing, same colour and shape |

Security review (done before release):

- Username was being saved and pre-filled: removed. Only the QuickConnect ID and NAS address are remembered, in `~/Library/Application Support/NAS Transfer`.
- SSH connections stayed open for 4 hours after the app was killed: now closed on quit, 30 minute idle limit.
- A crafted address or username could have injected extra SSH settings: only plain addresses and usernames are accepted.
- The window is sandboxed, only its own window may call the app's functions, and any network request from the page is refused. Fonts are bundled so no request goes to Google.
- Electron 33 was out of support: upgraded to 45. `npm audit` reports 0 problems.
- Passwords are never written to disk. They live in memory and briefly in the environment of the sign-in process.
- The project was searched for the author's addresses, IDs, names and paths before publishing: none found.

### Decisions worth remembering

- No 2-step verification: signing in over SSH does not trigger DSM's "Approve on phone". The sign-in page says so. Anyone with the NAS password and network access can already do the same with plain `ssh`.
- No Pause button, only Stop. rsync cannot be paused cleanly, but Stop followed by Start resumes (partly copied files are kept).
- Questions about clashing files come after the comparison and before copying, because rsync cannot ask in the middle of a run.
- Mac only, Synology only, Apple Silicon build only for now. Synology is the only NAS the author can test, so it is the only one claimed to work. Other brands are untested; anyone can fork the code and adapt it (see "Synology only, for now" in the README).

## Still not tested

- Everything changed in 1.0.1 and 1.1.0 on the real NAS (including the new checksum check and host-key prompt): the file comparison, `--files-from`, the hidden `.nastx-partial` folder (does Synology's rsync accept it?), Keep both numbering, and Stop at each stage.
Please treat these as open until someone has tried them and written the result here.

- A long copy (hours) over a slow link, and how it behaves when the connection really drops. The retry and resume code exists and is covered by a local test, but has not been seen on a real dropped connection.
- The "file already exists" dialog (Overwrite / Skip / Keep both / Apply to all) on the real NAS after fix 10. The earlier version did not show it at all.
- Stop followed by Start (resume) on a real copy.
- The "rsync enabled" connection check. It looks for the rsync service on port 873, which is a guess. A working copy only needs rsync over SSH, so this check may show red when everything works. Not yet confirmed.
- Other Synology models and DSM versions, QuickConnect IDs of other kinds of NAS, and accounts with unusual permissions.
- Any NAS that is not a Synology. The code is not written for them and nobody has tried.
- Intel Macs (the release is built for Apple Silicon).
- Folder names with unusual characters on the NAS, and very large numbers of files.
- The app is unsigned and not notarised by Apple, so macOS shows a warning on first open (right-click, Open).
