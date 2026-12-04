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
