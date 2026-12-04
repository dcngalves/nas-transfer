# Changelog

To release a new version: change `"version"` in `package.json`, add a section here, run `npm run package`.
The number shows on the app's first page and in the app's Info window.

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
