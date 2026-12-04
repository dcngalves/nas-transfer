# NAS Transfer

A simple Mac app for moving large files and folders to a **Synology NAS**, including over slow or unreliable connections.

- Drag and drop files, then pick the destination folder on the NAS.
- Uses your Mac's built-in `ssh` and `rsync`, so a copy that is interrupted resumes where it stopped.
- **Never deletes anything on the NAS.**
- Asks what to do when a file already exists (overwrite, skip, keep both), or you can set a rule.
- Checks every step of the connection first and tells you how to fix a red cross.
- Your password is typed into the app only. It is kept in memory while the app is open and is never saved.

## Install (for friends and family)

1. Download **NAS-Transfer-<version>-mac-arm64.zip** from the Releases page and unzip it.
2. Drag **NAS Transfer** into your Applications folder.
3. The first time, **right-click the app and choose Open**, then click Open again. macOS shows a warning because this app is not signed by Apple. You only need to do this once.

## What you need on the NAS side (one time)

In DSM (the Synology web page):
1. **Control Panel > Terminal & SNMP**: tick **Enable SSH service** (port 22).
2. **Control Panel > File Services > rsync**: tick **Enable rsync service**.
3. To reach the NAS from outside your home, install **Tailscale** on the NAS (Package Center) and on your Mac. The app has a step-by-step guide built in.

Use a normal DSM account that is allowed to use SSH.

## Good to know

- The app signs in over SSH, so DSM's 2-step verification is not asked for. Keep your NAS and Tailscale accounts well protected.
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
- Mac only (Apple Silicon build). Synology only (other providers are possible later).
- Licence: MIT. See LICENSE. Version history: CHANGELOG.md. Problems found and fixed, and what is still untested: DEVLOG.md.
