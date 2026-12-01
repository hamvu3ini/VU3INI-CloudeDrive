<p align="center"><img src="src/renderer/img/logo.png" width="120" alt="VU3INI logo"></p>

<h1 align="center">VU3INI CloudeDrive</h1>
<p align="center"><b>All your clouds · one drive</b> — a Windows desktop app that combines Google Drive, OneDrive, Dropbox, Box, pCloud, MEGA, Yandex Disk, WebDAV/Nextcloud, SFTP/FTP, NAS shares, local disks and S3 storage into a single drive.</p>
<p align="center">By Sasanka Boruah — VU3INI · <a href="mailto:hamvu3ini@gmail.com">hamvu3ini@gmail.com</a></p>

---

## Download

Get the latest **VU3INI-CloudeDrive-Installer-vX.Y.Z.zip** from [Releases](../../releases). Extract it and run `VU3INI-CloudeDrive-Setup-vX.Y.Z.exe`.
The installer is fully offline: the engine, database, Node.js runtime, cloud connector and 7-Zip are all inside it.

> The installer is not code-signed. If Windows SmartScreen appears, choose **More info → Run anyway**.

Requirements: Windows 10/11 64-bit, about 1.2 GB of disk space.

## Features

- **One combined drive.** Every connected account adds its free space. Uploads go automatically to the account with the most room (or round-robin / priority order).
- **Many providers.** OneDrive, Google Drive (one-click or with your own Google Cloud app), Dropbox, Box, pCloud, Yandex Disk, MEGA, WebDAV/Nextcloud/ownCloud, SFTP, FTP, Windows/NAS shares (SMB), local and USB folders, and any S3-compatible bucket (AWS, Cloudflare R2, Backblaze B2, Wasabi, MinIO).
- **Windows-style Explorer.** Folder tree, address bar, back/forward/up, details and large-icon views, sorting on every column, wildcard search with type/size/date/cloud filters, previews (photos, video, audio, PDF, text), drag and drop from Windows, right-click menu and keyboard shortcuts. You can also browse each cloud's full contents directly.
- **Archives.** Create ZIP, 7z, TAR and TAR.GZ (optionally AES-256 password protected), or RAR when WinRAR is installed. Extract ZIP, 7z, RAR, TAR and GZ into the library or onto your PC.
- **Clean-up tools.** Exact (SHA-256) and quick duplicate finder, similar-name version finder, merging of same-named folders, and combining PDFs and photos into one PDF, or text and CSV files into one file.
- **Updates.** One-click update of the 9drive engine from GitHub (built locally, with database backup and automatic rollback) and of the rclone connector (checksum-verified). Checks daily.
- **Desktop-friendly.** Light and dark themes, an (i) help tooltip on every control, searchable Help (F1), and a system-tray mode (closing the window keeps it running). It can start with Windows.
- **Private by design.** All services listen only on `127.0.0.1`, and the local API rejects foreign Host headers. Secrets are protected with Windows DPAPI.

## How it works

```
Electron shell (Explorer, tools, themes, updater, tray)
   │  http://localhost:47800  ── gateway ──┬─ /api → 9drive engine (Express + Prisma)   :47801
   │                                       └─ /    → 9drive web UI (React)
   ├─ MariaDB (private, MySQL-compatible)                                                :47802
   └─ rclone "serve s3" bridge ─ OneDrive / Dropbox / Box / … appear to 9drive as S3     :47803
```

The [9drive](https://github.com/zenhosta/9drive) engine runs **unmodified**. That is why it can be updated straight from upstream.
Providers that 9drive does not support natively are connected through [rclone](https://rclone.org) and exposed to 9drive as S3-compatible storage.

## Building from source

Requires Windows, Node.js 22+ and git.

```powershell
git clone https://github.com/hamvu3ini/VU3INI-CloudeDrive.git app
cd app
npm install
node node_modules/electron/install.js   # if npm skipped Electron's download step
node scripts/fetch-runtimes.js          # Node.js, MariaDB, rclone (SHA-256 verified) + 9drive source
npm run build:core                      # builds 9drive into ../staging/core
npm run release                         # installer + versioned zip in ../release (version auto-increments)
```

Run it in development mode with `npm start`.
Run the end-to-end self-test (it uses an isolated profile and local folders as test "clouds") with:

```powershell
npx electron . --selftest=C:\temp\report --selftest-data=C:\temp\cd-data
```

## Licence

VU3INI CloudeDrive is released under the Apache License 2.0. See [LICENSE](LICENSE) and [build/license.txt](build/license.txt) for third-party notices: 9drive (Apache-2.0), MariaDB (GPLv2, bundled unmodified), rclone (MIT), Node.js (MIT), Electron (MIT), 7-Zip (LGPL), node-unrar-js (MIT), pdf-lib (MIT).
Cloud provider names are trademarks of their owners; this project is not affiliated with or endorsed by them.
