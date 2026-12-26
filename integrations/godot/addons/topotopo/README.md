# TopoTopo for Godot 4.7

Each TopoTopo package lives in a folder with an `<id>.topo` file. For ordinary packages, use the generated GLBs
and PNGs in your levels. The `.topo` shows their status. The add-on keeps these outputs current when the graphs
change and preserves Godot's Advanced Import Settings.

A package whose entry graph declares generator inputs can also be placed directly in a 3D scene.
Drag its **.topo** file into the viewport. Each copy gets its own settings in the Inspector.

## Placing a generator

- Select the placed node to change its inputs. Once you finish an edit, Godot keeps the previous model visible
  until its replacement is ready. Wait for **Up to date** before saving. Enable **Live Cook** in the TopoTopo
  editor settings for updates.
- For a curve input, use **Edit Path**. Move a point with Godot's own path tools and release the mouse.
  A generator under an existing `Path3D` follows the nearest such ancestor. Elsewhere it creates a local
  editable path from its defaults. The generator keeps your local path when you temporarily reparent it.
- A list exposes a **Count** followed by one section per entry. Increasing it creates editable rows.
  Shrinking it keeps your edits to hidden rows for later. Drag a self-contained GLB or a PNG/JPEG from the
  FileSystem dock into a matching module or texture slot.
- **Save Preset** stores your overrides in a `.topopreset` file. **Apply Preset** replaces the overrides on a
  placement of the same generator. The curve and transform stay with the placement. Edits are independent
  after applying. Fields you leave at their defaults continue to follow the source.
- The level stores the last successful model. Unchanged placements reopen without a cook. Export converts them
  into ordinary Godot nodes. After changing shared sources, open each affected level, let it refresh and save
  before exporting. Use **Set up project** to keep editor code out of the export presets.

See the Canal House and Quayside Promenade examples in `integrations/godot/generators` in the TopoTopo
repository. This version supports single, self-contained entry graphs with one mesh or instance output and
up to one curve. All external models and images for a placement must use declared inputs. Keep the package
and assigned files at their project paths. Generated placement files in `.godot/topotopo/placements` are
a local cache. They can be rebuilt from the package and your saved scene.

## Install

With the TopoTopo app (Windows) and no terminal: install this addon from the Godot Asset Library, enable
**Project > Project Settings > Plugins > TopoTopo**, open the **TopoTopo** panel and press **Set up project**. It hides
each package's TopoTopo folders from Godot (`.gdignore`), adds the cook's files to `.gitignore`, keeps the addon out of
every export preset, records where TopoTopo and node are, and says each step in the panel and in Output. It uses the
TopoTopo the panel found (the app's own engine) and leaves the addon you installed alone. Press it again after you
add an export preset or a package.

With a command line:

```text
topotopo godot setup <godot project folder>
```

It copies this addon into `addons/topotopo/` (with `--no-addon` it leaves the addon as it is), records where TopoTopo
and node are, hides each package's TopoTopo folders from Godot (`.gdignore`), enables the plugin, adds the cook's files
to `.gitignore` and keeps the addon out of every export preset. If Godot has the project open, enable
**Project > Project Settings > Plugins > TopoTopo**.

## In the editor

- **The TopoTopo panel** (bottom panel): which TopoTopo cooks, each package's state, its outputs (drag one into a
  scene), errors per output with the node and a hint, skipped outputs, orphans, and Open in TopoTopo, Recook, Show
  Outputs, Show Report, Remove Orphans. **Set up project** runs the setup described under Install. **Locate TopoTopo...** sets where it is; **Import When Unfocused** is Godot's
  own setting, for working beside the viewer.
- **The FileSystem dock's context menu** on a `.topo` or any of its outputs: Open in TopoTopo, Recook, Show Cook Report.
- **Project > Tools > TopoTopo**: Cook Stale Packages, Recook All, Show TopoTopo Panel.
- **A failed output** keeps its last good GLB. The `.topo` gets Godot's ImportFail icon, Output has
  `TopoTopo: <package> > <output>: [<node>] <message> (hint: …)`, and a toast and the panel say it too.

## Settings

Editor Settings > FileSystem > Import > TopoTopo (per machine): `topotopo_path` (a TopoTopo `src/cli.ts`, `dist/cli.js`
or folder; empty: found by itself), `node_path`, `live_cook` (cook when package files change), `watch_interval`
(seconds; 0: only when the editor gets focus) and `cook_timeout`.

TopoTopo is found in this order: the environment variable `TOPOTOPO_CLI`, the editor setting, `node_modules/topotopo`
in the project folder or above it, the TopoTopo Windows app (nothing else to install: its own engine is used), the
install record `topotopo godot setup` writes, `topotopo` on `PATH`. On macOS and Linux install the npm package.

## What to commit

The addon, the packages with their `.gdignore` files, `<id>.topo.import`, each package's `.topotopo/godot.json`, and the
output folders with Godot's `.import` files. Not `.godot/`, `*.topotopo-part` or `.topotopo/cook.lock`. A teammate or
build machine without TopoTopo then imports the committed outputs as they are.

## CI

Godot exits 0 even when imports fail, so check the packages after importing:

```text
godot --headless --path <project> --import
topotopo godot status <project> --strict
```

Without TopoTopo on the machine: `godot --headless --path <project> --script res://addons/topotopo/tools/check.gd`
exits 1 when a package is stale, failed or never cooked.

The contract between this addon and TopoTopo is `integrations/godot/PROTOCOL.md` in the TopoTopo repository.
