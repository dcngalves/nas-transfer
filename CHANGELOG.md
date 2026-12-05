# Changelog

To release a new version: change `"version"` in `package.json`, add a section here, run `npm run package`.
The number shows on the app's first page and in the app's Info window.

## 1.1.7 - 2026-12-05
The check screen can no longer say "all files are correct" when that is not true (findings from the fifth review round).
- Files that failed to copy are listed under Failed with a reason; the screen is no longer green when any copy failed.
- Unreadable files and skipped symbolic links are listed under Failed as "Not checked".
- In Skip and Update modes the screen says how many existing files were left alone and not compared (use Only check for that). Empty folders are noted as created but not checked. A folder with no files shows "Nothing to check".
- If the connection drops during the checksum step, the unfinished files are listed as "Checksum not compared" and are not counted as verified; the message names the right reason.
- A killed ssh command no longer makes the remaining files look "missing".
- Text from the QuickConnect check is decoded safely.

## 1.1.6 - 2026-12-05
- Fixed: on big folders the check (and the comparison before a copy) could report one file as "missing" that was on the NAS. The NAS's answer arrives in pieces; a special character split between two pieces (for example the narrow space before AM/PM in macOS screenshot names) corrupted the name. Names are now read correctly. The same fix applies to the checksum list and the copy's progress log.

## 1.1.5 - 2026-12-05
- The check shows "About X left" while it compares checksums.
- The Local files and NAS files boxes show the total size of each side.
- "Only check, do not copy" and the copy options no longer clash: ticking Only check clears Preview only, and choosing Preview only or another "If a file already exists" option clears Only check. The Start button reads "Start Check".
- Test added for file names with the narrow space macOS puts before AM/PM in screenshot names.

## 1.1.4 - 2026-12-04
- New check results screen with three boxes: Local files, NAS files and Failed. Press a box to see its file list (searchable); the Failed list gives the reason for every file (missing, wrong size, damaged, unreadable).
- Fixed: a check that found problems showed "The check could not run" and never listed the files. It now shows the report.
- The "Transfer stopped" screen now shows a red cross instead of a green check.
- The check-only screen no longer shows "copied" or "skipped".

## 1.1.3 - 2026-12-04
- Clearer wording: "Update if newer" says it also adds files that are not on the NAS yet. No change to how copying works.

## 1.1.2 - 2026-12-04
Guide text and documentation only; no change to how copying works.
- The in-app guide now says SSH is the only NAS setting needed (rsync service only if a copy says it is not running), recommends a dedicated DSM user, SSH off when idle, and no router port-forwarding.
- Added SECURITY.md and the font licence text (LICENSE-FONTS.txt).
- Repository history tidied (an early commit carried a personal email address; it was replaced by GitHub's private address).
- 1.0.0 and 1.0.1 are marked superseded.

## 1.1.1 - 2026-12-04
- Fixed: the Tailscale check could say "not connected (Unknown)" while Tailscale was running. It now tries every Tailscale command location and, if none answers, looks for the Mac's Tailscale address instead.

## 1.1.0 - 2026-12-04
Checks that the copy is really complete, plus the remaining items from the red-team review.
- After every copy the app checks each file on the NAS: it must exist, have the same size, and (option, on by default) have the same checksum as the Mac file. Missing, wrong-size and damaged files are listed by name.
- New option "Only check, do not copy": compares folders you add with what is already on the NAS and reports problems. Changes nothing.
- First sign-in to a NAS shows its security fingerprint and asks you to trust it. A NAS that later presents a different key is refused.
- Empty folders are now created on the NAS.
- Leftover hidden half-copies (`.nastx-partial`) of files that were copied and checked are removed.
- Closing the window during a copy asks for confirmation.
- The sign-in helper only answers password questions.

## 1.0.1 - 2026-12-04
Data-safety fixes found by an independent red-team review (details in DEVLOG.md). Everyone on 1.0.0 should update.
- An interrupted copy can no longer leave a half-copied file under its real name, or replace a good file on the NAS with a broken one.
- Files with Japanese, emoji, accented (decomposed) names or line breaks are now seen by the comparison and asked about like any other.
- The copy only touches the files you approved. New files never replace anything.
- Stop during "Comparing" really stops. The "file exists" pop-up has a Stop button.
- "Keep both" never overwrites an existing "name (2)" file; it uses the first free number.
- One unreadable file no longer blocks everything; it is listed and the rest is copied. Real error messages are shown.
- A rejected password is not sent again and again (protects against Synology's auto-block).
- The rsync-service check is now a hint instead of a blocker.
- Fixed a bug found in round 2: the last already-existing file could be missed when comparing with the NAS.
- Smaller hardening: QuickConnect redirects only to quickconnect.to hosts, same-named folders are refused, symlink sources are reported, SSH forwarding is switched off.

## 1.0.0 - 2026-12-04
First release.
- Connect with QuickConnect ID check, Tailscale guide and step-by-step connection checks.
- Sign in over SSH (password kept in memory only).
- Drag and drop files, browse NAS folders, favourite destinations.
- Overwrite / skip / update-if-newer / ask each time. Never deletes on the NAS.
- Preview (dry run), resume after interruption, progress with time left.
