# TopoTopo desktop

The Windows app opens a `.topo` package in its editor and a `.topows` workspace in its browser. Double-click a file or drop it onto a TopoTopo window. Opening the same saved file again brings its window forward. Saved files appear in the taskbar icon's recent list. Starting the app without a file opens the home page. Closing the last window also closes its engine and editors.

Each Bench link and new download opens a fresh **Unsaved** project. **File → Save** (Ctrl+S) asks where
to keep it. For a file saved on this computer or a working project folder, Ctrl+S updates the existing
project. **Save As** (Ctrl+Shift+S) switches to a separate portable copy. A dot marks changes.
On close, choose Save, Discard or Cancel. After an interruption Studio offers to recover changed
drafts from the TopoTopo home folder. Recovery opens a new unsaved copy.

Save As includes input media and linked projects. For a smaller file to share, choose **File → Download a copy**
to include only referenced inputs and optionally include exports. Check the contents before sharing.

These controls belong to the desktop editor. Command-line editing keeps its live folder workflow.

Choose **Open in TopoTopo** on [TopoTopo Bench](https://bench.topotopo.dev/) to open an editable copy on Windows.
Allow your browser to open the app when prompted. If the app does not open, download the project instead.

TopoTopo remembers the size, position and maximized state separately for the home page, workspace windows and package editors. Use Ctrl+W to close a window, Ctrl+= and Ctrl+- to zoom, Ctrl+0 to reset zoom, F11 for full screen and Ctrl+R to reload.

If the engine fails to start or a file cannot open, the message points to `engine.log` in TopoTopo's app data folder. TopoTopo keeps the current log and the two previous runs, each up to 256 KiB.

## Install on Windows

Run the installer and open TopoTopo from the Start menu. The installer registers TopoTopo for unassociated `.topo` and `.topows` files and replaces associations left by the old `topotopo setup` command. If you use another default handler for either format, use **Open with** to choose TopoTopo.

Uninstall TopoTopo from **Settings > Apps > Installed apps**. Uninstall removes the app and its browser data. Your packages, workspaces and shared `~/.topotopo` settings stay in place.

## Build on Windows

The Windows installer workflow tests installation and removal under a disposable standard user.
For a release rehearsal, select **Open two public Bench projects** when starting the workflow manually.
This additional check uses Windows to open a Lighthouse link, opens Worn pump in the running app,
then verifies that reopening Lighthouse starts fresh while keeping the first draft intact. It needs access to bench.topotopo.dev.

Install Node 22.18 or newer and extract the official Node Windows zip for your architecture. Run these commands from the repository root.

```powershell
npm ci
npm ci --prefix desktop
npm --prefix desktop run installer -- <extracted-node-folder> <new-output-folder>
```

The build uses the zip's `node.exe` and `LICENSE`, the engine's npm tarball and its locked runtime dependencies. The unsigned one-click installer is in the output folder's `app` directory as `TopoTopo-Setup-<version>-<arch>.exe`. The installer runs as the current user and defaults to `%LOCALAPPDATA%\Programs\TopoTopo`.

Use `npm --prefix desktop run unpack` with the same arguments to build just the application directory. On x64, open `TopoTopo.exe` from `app\win-unpacked`. To open a file from a terminal, pass its path to that executable. Keep the executable alongside its resources.

## Release on Windows

Log in to SimplySign Desktop, set `TOPOTOPO_SIGN_SHA1` to the publisher certificate's thumbprint, and put the Windows SDK's SignTool on PATH or set `TOPOTOPO_SIGN_TOOL` to the full path to its executable. Build into a fresh output folder.

```powershell
npm --prefix desktop run installer -- <extracted-node-folder> <new-output-folder> --sign
```

Verify the Authenticode signer and timestamp on the installed app, uninstaller and installer. Verify the bundled Node executable still has its OpenJS Foundation signature. Signed apps check for updates at startup and every four hours, download in the background, and install when TopoTopo closes.

The application carries Electron's licence and Chromium notices beside `ffmpeg.dll`. Use [FFmpeg-source.txt](FFmpeg-source.txt) to prepare `TopoTopo-FFmpeg-source-<version>.tar.gz` with the matching FFmpeg revision, Electron patches and build instructions.

Every GitHub release must carry the same version's installer, its `.blockmap`, `latest.yml` and the corresponding FFmpeg source archive.

```powershell
node desktop/release.mjs <build-output-folder> <FFmpeg-source-archive>
```

The script checks the assets and prints their paths. After testing the signed update and pushing the version tag, add `--draft <release-notes-file>` to verify the installer's signature and upload all four assets to a GitHub draft. Check the draft's assets before publishing it.

## Find an installed engine

Installed copies expose four string values under `HKEY_CURRENT_USER\Software\TopoTopo`.

| Value | Contents |
| --- | --- |
| `App` | Absolute path to `TopoTopo.exe` |
| `Node` | Absolute path to `resources\engine\node.exe` under the installation |
| `Cli` | Absolute path to `resources\engine\dist\cli.js` under the installation |
| `Version` | TopoTopo package version |

Pass a package or workspace file path to `App` to open it. Hosts can run `Node` with `Cli` as its first argument to use the engine without opening a window.
