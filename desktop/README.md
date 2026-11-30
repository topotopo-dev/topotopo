# TopoTopo desktop

The Windows app opens a `.topo` package in its editor and a `.topows` workspace in its browser. Opening the same file again brings its window forward. Starting the app without a file opens the home page. Closing the last window also closes its engine and editors.

## Build an unpacked app on Windows

Install Node 22.18 or newer and extract the official Node Windows zip for your architecture. Run these commands from the repository root.

```powershell
npm ci
npm ci --prefix desktop
cd desktop
npm run unpack -- <extracted-node-folder> <new-output-folder>
```

The build uses the zip's `node.exe` and `LICENSE`, the engine's npm tarball and its locked runtime dependencies. Open `TopoTopo.exe` under the output folder's `app\win-unpacked` directory on x64. To open a file from a terminal, pass its path to that executable. Keep the executable alongside its resources.
