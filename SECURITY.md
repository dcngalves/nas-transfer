# Security

## Reporting a problem
Please report security problems privately, using GitHub's "Report a vulnerability" button on the Security tab of this repository (private vulnerability reporting), not a public issue. If that is not available, open an issue that says only that you have a security report and no details, and the maintainer will arrange a private channel.

## What the app does and does not do
- Signs in to your NAS over SSH with your password. The password stays in memory while the app is open and is never written to disk. Username and password are not remembered.
- Talks to the network only for the NAS (SSH) and a one-off QuickConnect ID lookup. Nothing is sent to the author.
- Never deletes your files on the NAS. It only removes its own hidden half-copy leftovers (`.nastx-partial`) of files that were copied and verified.
- Shows the NAS's fingerprint the first time and refuses a NAS whose key later changes.

## Things to know
- SSH skips DSM's 2-step verification. Anyone with the account password and network access can sign in over SSH, with or without this app. Use a dedicated DSM user limited to the target folder, keep SSH off when not copying, restrict SSH in the DSM firewall to `100.64.0.0/10` (Tailscale) and your home network, do not forward ports 22, 5000, 5001 or 873, and turn on Auto Block.
- The password is held in memory for the whole session so the app can reconnect.
- The app is not signed or notarised by Apple, is built for Apple Silicon only, and was only tested with Synology.
- Details of reviews and what is still open: DEVLOG.md.
