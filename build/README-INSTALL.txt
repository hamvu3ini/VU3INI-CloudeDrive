VU3INI CloudeDrive  -  version {{VERSION}}  ({{DATE}})
By Sasanka Boruah -VU3INI   |   hamvu3ini@gmail.com
=====================================================================

Combine Google Drive, OneDrive, Dropbox, Box, pCloud, MEGA, Yandex Disk,
WebDAV/Nextcloud, SFTP/FTP, NAS shares, local disks and S3 storage into
ONE drive, with a Windows-style explorer, search, previews, archives,
duplicate finder and merge tools.

Engine: 9drive by Zenhosta (github.com/zenhosta/9drive), commit {{CORE}}


WHAT IS IN THIS ZIP
-------------------
  {{SETUP}}     The complete offline installer. Everything the
                application needs (engine, database, Node.js runtime,
                cloud connector, 7-Zip) is inside it; no download is
                needed to install or run.
  SHA256SUMS.txt          Checksum of the installer.
  LICENSE-and-NOTICES.txt Licence and third-party notices.


REQUIREMENTS
------------
  * Windows 10 or 11, 64-bit
  * About 1.2 GB free disk space
  * Internet is needed only to reach your cloud accounts and for optional
    updates. Installation itself works offline.


INSTALL
-------
  1. Extract this zip to any folder (or a USB stick).
  2. Double-click {{SETUP}}.
     If Windows SmartScreen shows "Windows protected your PC", click
     "More info" -> "Run anyway" (the installer is not code-signed).
  3. Follow the wizard (choose "for me" or "for all users", and the
     folder). A desktop and Start-menu shortcut are created.
  4. CloudeDrive starts. The first start takes about 20 seconds while
     the private database is created.

To check the file was not damaged, in PowerShell run:
     Get-FileHash .\{{SETUP}} -Algorithm SHA256
and compare with SHA256SUMS.txt.


FIRST STEPS
-----------
  1. Open "Cloud accounts" and add a cloud (for example OneDrive or
     Google Drive (quick connect)). Your browser opens to sign in.
  2. Open "Explorer" and drag files in from Windows, or click Upload.
  3. Press F1 at any time for the searchable Help.

Closing the window keeps CloudeDrive running in the system tray (near
the clock). Right-click the tray icon -> Quit to exit completely.


UPDATING
--------
  * Engine and cloud connector: "Updates & settings" -> Check for updates.
  * The application: run a newer VU3INI-CloudeDrive-Setup-vX.Y.Z.exe over
    the installed one (quit CloudeDrive from the tray first). Your data
    and settings are kept.


YOUR DATA
---------
  Settings, database, cloud sign-ins and logs:
     %APPDATA%\VU3INI CloudeDrive
  Files are stored in your clouds (in a folder named "CloudeDrive").
  Uninstalling keeps your data folder; delete it for a completely fresh
  start.


UNINSTALL
---------
  Windows Settings -> Apps -> Installed apps -> VU3INI CloudeDrive ->
  Uninstall.
