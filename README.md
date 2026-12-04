# NAS Transfer

A simple Mac app for moving large files and folders to a **Synology NAS**, including over slow or unreliable connections.

- Drag and drop files, then pick the destination folder on the NAS.
- Uses your Mac's built-in `ssh` and `rsync`, so a copy that is interrupted resumes where it stopped.
- **Never deletes your files on the NAS.** (It only removes its own hidden half-copy leftovers.)
- Checks every file after copying (size and checksum) and lists anything missing or damaged. It can also check an existing folder without copying.
- Asks what to do when a file already exists (overwrite, skip, keep both), or you can set a rule.
- Checks every step of the connection first and tells you how to fix a red cross.
- Your password is typed into the app only. It is kept in memory while the app is open and is never saved.

## Install 

1. Download **NAS-Transfer-<version>-mac-arm64.zip** from the Releases page and unzip it.
2. Drag **NAS Transfer** into your Applications folder.
3. The first time, **right-click the app and choose Open**, then click Open again. macOS shows a warning because this app is not signed by Apple. You only need to do this once.

## Synology only, for now

This app has only been built and tested with **Synology** NAS. Other brands (QNAP, TrueNAS, Unraid, a plain Linux server and so on) are **not supported and not tested**, because the author has no way to test them.

You are welcome to take the code and make your own version for another NAS. Where to look:

- `lib/checks.js`: the connection checks and the QuickConnect lookup. QuickConnect is Synology's own service.
- `lib/ssh.js`: the NAS folder browser. It currently lists Synology volumes (`/volume1`, `/volume2` and so on) and hides Synology system folders.
- `renderer/index.html` and `renderer/app.js`: the "Choose your provider" page and the wording about DSM.
- `lib/transfer.js`: the copy engine. It uses plain SSH and rsync and is not tied to Synology, but it has only been exercised against a Synology.

See "Build it yourself" below. If you get another brand working, pull requests are welcome.

## What you need on the NAS side (one time)

In DSM (the Synology web page):
1. **Control Panel > Terminal & SNMP**: tick **Enable SSH service** (port 22).
2. To reach the NAS from outside your home, install **Tailscale** on the NAS (Package Center) and on your Mac. The app has a step-by-step guide built in.

The app only needs SSH. If a copy ever fails with "rsync service is not running", also tick **Control Panel > File Services > rsync > Enable rsync service**.

**Safer setup (recommended):**
- Create a dedicated DSM user that can only access the shared folder you copy into, and use it here instead of your admin account. It must be allowed to use SSH.
- Turn SSH off in DSM when you are not copying.
- In DSM Firewall, allow SSH only from Tailscale addresses (`100.64.0.0/10`) and your home network.
- Do not forward ports 22, 5000, 5001 or 873 on your router. Switch on Auto Block (Control Panel > Security).
- Remember that SSH skips DSM's 2-step verification, so protect the NAS account and your Tailscale account well.

## Good to know

- The app signs in over SSH, so DSM's 2-step verification is not asked for (see SECURITY.md). Keep your NAS and Tailscale accounts well protected.
- QuickConnect is only used to check that an ID exists. File transfers go to the NAS address (for example the Tailscale `100.x.x.x` one), because QuickConnect cannot carry SSH.
- The app does not talk to the internet except for that QuickConnect lookup. Nothing is sent to the author.
- It remembers your QuickConnect ID and NAS address on your own Mac (`~/Library/Application Support/NAS Transfer`). It does not remember usernames or passwords.

## Build it yourself

You need Node.js 20 or newer.

```
cd app
npm install
npm start            # run it
npm run package      # builds dist/NAS Transfer.app (own name and Dock icon)
npm test             # safe local test, no NAS needed
```

To share the app: run `npm run package`, then attach `dist/NAS-Transfer-<version>-mac-arm64.zip` to a GitHub release. Do not commit `dist/` or `node_modules/`.

## Honest status

- Tested with a one Synology NAS (DSM 7.2) over Tailscale: sign-in, folder browsing, and a small file copy. The "file already exists" dialog was fixed afterwards and is not yet confirmed on the real NAS.
- Not yet tested on a multi-hour copy, on other Synology models, or on Apple Intel Macs.
- The built app is unsigned. A proper signed and notarised release needs an Apple Developer account.
- Mac only (Apple Silicon build). Synology only: other NAS brands are untested because the author cannot test them. See "Synology only, for now".
- Licence: MIT. See LICENSE. Version history: CHANGELOG.md. Problems found and fixed, and what is still untested: DEVLOG.md.
