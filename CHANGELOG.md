# Changelog

To release a new version: change `"version"` in `package.json`, add a section here, run `npm run package`.
The number shows on the app's first page and in the app's Info window.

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
