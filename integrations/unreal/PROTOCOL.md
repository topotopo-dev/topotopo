# The TopoTopo cook protocol for the Unreal plugin

This is the contract between the TopoTopo command line and the Unreal plugin (`TopoTopo/`). The cook is the one the
Godot addon uses, so [the Godot protocol](../godot/PROTOCOL.md) defines the jobs file, the progress lines, the report, the
record and freshness; this page says what differs for Unreal. Protocol version **1**, record schema **1**. TopoTopo's side
is `src/host/cook.ts`, `src/host/cook-command.ts` and `src/host/unreal.ts`; its tests are `test/unreal.ts`.

## Finding TopoTopo

As for Godot, with Editor Preferences > Plugins > TopoTopo in place of Godot's editor settings. The CLI: `TOPOTOPO_CLI`; the
TopoTopo Path setting; `node_modules/topotopo/dist/cli.js` in the project folder or a folder above it; `"install".cli` in the
user's config (`~/.topotopo/config.json`, or the file `TOPOTOPO_CONFIG` names), which `topotopo unreal setup` writes;
`topotopo.cmd` / `topotopo` on `PATH`. On Windows, a valid desktop installation is checked after project dependencies and before the install record. Node: `TOPOTOPO_NODE`; the Node Path setting; the Windows desktop installation; `"install".node`; `node` on `PATH`; then
`C:/Program Files/nodejs`, `/usr/local/bin`, `/opt/homebrew/bin` and `/usr/bin`. Node 22.18 or newer runs TopoTopo. Open in TopoTopo launches the desktop app with the package when available, otherwise it opens the browser viewer.

## Commands

```text
topotopo cook <.topo | package folder | folder>... --for unreal [--into </Game/folder>] [--flat] [--skip a,b] [--instancing packed|expand] [--force] [--no-cache] [--timeout <s>] [--report <file>] [--progress json] [--quiet]
topotopo cook --jobs <jobs.json> [--force] [--no-cache] [--progress json]
topotopo unreal setup <unreal project folder or .uproject> [--no-enable] [--editor-only]
topotopo unreal status <unreal project folder or .uproject> [--strict] [--json]
```

The plugin runs `<node> <cli> cook --jobs <jobs.json> --progress json`, adding `--force --no-cache` for Recook, with the jobs
file and the report under `Saved/TopoTopo/reports/`:

```json
{"for": "unreal", "protocol": 1,
 "jobs": [{"package": "C:/game/Content/props/props.topo", "report": "C:/game/Saved/TopoTopo/reports/props-1f2e3d4c.json", "timeout": 600}]}
```

`into` in a job and `--into` take a content path (`/Game/...`) or an absolute folder under `Content/`. A jobs file without
`"for"` means Godot, so the plugin always writes it. Exit codes are Godot's. Exit 2 means a package outside `Content/` or a
plugin's `Content/`, a package directly in `Content/`, a published copy, or a folder name Unreal refuses in a content path.

## The import options

`<id>.topo.import` under `[params]`, with Godot's keys: the plugin writes it from the package asset's options, and the cook
reads it. `outputs/folder` is relative to the package folder or a content path. The options as the record holds them, where
`folder` is a normalised content path:

```json
{"folder": "/Game/props/outputs", "instancing": "packed", "per_output_folders": true, "skip": ["kit"]}
```

## Output files

Assets are the plugin's business; a cook writes intermediate files, below the project, at the content path of the output's
folder under `Saved/TopoTopo/`. Everything there belongs to the cook. For the option above, an output `crate` goes in
`Saved/TopoTopo/Game/props/outputs/crate/`:

| kind | files |
|---|---|
| mesh | `<id>.glb`; prims named `*_lod<n>` split into `<id>.glb` and `<id>_lod<i>.glb`, without the suffix inside; `<id>.sockets.json` when it has `scene_null` points. An empty mesh output has no files |
| instances | `<id>.instances.csv`, `<id>.instances.meshes.json`, `<id>_meshes/<source>.glb`, and `<id>.glb` for any plain meshes beside them |
| points | `<id>.points.csv` |
| textures | one PNG per image |
| terrain | the `unreal_landscape` bundle with `landscape.json`, `heightmap.png`, `heightmap.json` and `layers/*.png`. Placement requires `exact_fit` |
| scene | by what it holds: with a heightfield a terrain bundle, else as mesh and instances |
| curves, material, volume | none: skipped, with why |

The GLB is y up, in metres, with materials and embedded images, and uncompressed. A GLB that would require an extension
Interchange does not read fails that output and writes nothing. Prims named `<x>-convcolonly` or `<x>-colonly` are renamed
`UCX_<mesh>_<nn>`, numbered in order, where `<mesh>` is the first other prim name (or the output id, which unnamed prims
then take): Interchange makes them the mesh's convex collision. A `-colonly` piece adds a warning, since it becomes convex.
GLBs cooked for Unreal store the source block in `asset.extras.source` as a canonical JSON string for Interchange.
The cook reads the block to identify the package that owns the GLB. The CSVs have the PCG columns in Unreal axes and centimetres:
X = x, Y = z, Z = y, with rotation as a rotator. Sockets use the same axes:

```json
{"format": "topotopo-sockets", "version": 1, "units": "centimetres, Unreal axes X = x, Y = z, Z = y",
 "sockets": [{"name": "handle", "location": [0, 0, 120], "rotation": {"pitch": 0, "yaw": 0, "roll": 0}, "scale": [1, 1, 1]}]}
```

The record is `<package>/.topotopo/unreal.json`, committed. It names files relative to the project, and a missing output file
does not make a package stale: a checkout without `Saved/TopoTopo/` is still current. What it commits instead is the `.uasset`
files.

## The import steps

Each output of a report carries `import`: what the plugin does with its files, in order. What each kind becomes in Unreal is
decided here, on TopoTopo's side, and tested without the editor.

```json
{"as": "static_mesh", "file": "Saved/TopoTopo/Game/props/outputs/crate/crate.glb", "folder": "/Game/props/outputs/crate", "name": "crate",
 "lods": ["Saved/TopoTopo/Game/props/outputs/crate/crate_lod1.glb"], "sockets": "Saved/TopoTopo/Game/props/outputs/crate/crate.sockets.json"}
```

| `as` | fields | the plugin |
|---|---|---|
| `static_mesh` | `file`, `folder`, `name`, optional `lods`, `sockets` | imports the GLB with Interchange as one Static Mesh `folder/name`, its materials and textures in `Materials/` and `Textures/` below it, never reusing a material of the same name; an asset that exists is updated in place and takes the GLB's values again, except properties changed in the editor since (Interchange's Preserve Editor Changed Properties), and the materials this plugin's imports made from that GLB, which the package asset lists per output, are reimported from it with all of its values (an import over a mesh leaves them as they were; a copy of one made in the editor is not touched); the LOD GLBs are imported aside first; when the GLB has `UCX_` nodes, the mesh's old simple collision is removed first and put back if the import fails; each LOD GLB becomes the next LOD and LODs beyond them are removed; sockets tagged `TopoTopo` are replaced; a step that fails saves nothing, and its asset stays as it was |
| `texture` | `file`, `folder`, `name` | imports the PNG as a Texture |
| `instances` | `file`, `folder`, `name`, `meshes` | writes a TopoTopo Instances asset from the rows, its groups by the `Mesh` column (every row is read before the asset changes); `meshes` maps each value to an asset; rebuilds actors in open levels |
| `points` | `file`, `folder`, `name`, optional `meshes` | writes a PCG Data Asset; the columns that are no native point property become attributes (whole numbers, numbers or strings), and `meshes` adds a `MeshPath` attribute |
| `landscape` | `file`, `folder`, `name` | keeps the bundle's path on the package asset. Place Terrain in Level and `TopoTopo.PlaceTerrain` use the same bundle importer as `TopoTopo.ImportScene` |

A step runs when a file it names has another hash in the record than when it last ran, when its asset is missing, or on Recook.
An output whose `state` is `failed` runs no steps: its assets stay. A step the plugin does not know fails that output and asks
for `topotopo unreal setup`. The package asset is saved only when the cook changed it (its outputs, status or the hashes it
imported), so the cook of every package at startup writes nothing when nothing changed.

When a mesh output cooks to nothing, it is still a mesh if its kind is pinned as `mesh` or the cook record knows it as a
mesh. The output sets `empty: true`, with empty `files`, `written` and `import` arrays, the warning `it is empty (no mesh)`
and any node warnings. It is `written` when it becomes empty and `unchanged` on a repeat. The record drops its file hashes
and retains any old intermediate files as orphans. The plugin keeps the Static Mesh asset and clears the mesh component on
actors tagged for that output in open levels. When geometry returns, the plugin reimports the asset and assigns it to the
tagged actors again. Place Terrain in Level skips the output while it is empty.

The writing rules are Godot's, with two differences. A file below `Saved/TopoTopo/` that the package's record does not list is
taken over, unless another package placed it: its record lists the file, or the GLB or PNG names it. Then the output fails with
one sentence naming both package assets (`... belongs to /Game/a/a, and /Game/b/b would write over it`). And two outputs whose
steps would make assets of one content path, which only a flat folder allows, fail the second (`"crate" and "look" would both
make the asset /Game/p/outputs/crate`).

## Setup and status

`unreal setup` copies the plugin to `Plugins/TopoTopo/`, replacing what an earlier setup copied and leaving what the build
wrote beside it (`Binaries/`, `Intermediate/`). It writes the install record, enables the plugin in the `.uproject`, adds the
exclusions to the `/Game/` entry of Auto Reimport in `Config/DefaultEditorPerProjectUserSettings.ini`, and adds `*.topotopo-part`,
`**/.topotopo/cook.lock`, `**/.topotopo/*.engine` and `Saved/TopoTopo/` to `.gitignore`. Setup removes earlier TopoTopo plugin folders and their
`.uproject` entries when their descriptors identify TopoTopo as the creator. It warns about other folders with those names.
`--no-enable` skips enabling the new plugin. The exclusions are `*/graphs/*`, `*/assets/*`, `*/inputs/*`, `*/exports/*`, `*/versions/*`,
`*/packages/*`, `*/attachments/*`, `*/.topotopo/*`, `*/topotopo-packages/*`, `topotopo-packages/*`, `*topotopo-workspace.json`;
the plugin adds any that are missing when the editor starts, because a user's saved settings can hold another list. They match
those folder names anywhere under `Content/`, so a folder of that name that is no package's is not auto-imported either.
Exclusions per package folder were weighed and left: a new package's files reach Auto Reimport together with its `.topo`,
before a rule for it could be written.

`unreal status` reports the TopoTopo plugin and lists every package under `Content/`, with the freshness rule, each output, and the folders Auto Reimport still
sees. Packages belong under the project's `Content/` for now: one in a plugin's `Content/` is listed as unsupported, and `cook`
refuses it (exit 2), because the plugin watches and cooks only the project's `Content/`. `--strict` exits 1 when a package is not
current, a folder is seen or a package is unsupported. `--json` prints the same as JSON. An `--into` or `outputs/folder` that
starts with `/Game` is a content path; any other absolute path is a folder on disk, which must lie under `Content/`.

## Reimporting

The `.topo` is the source file of its package asset, so Auto Reimport reimports when it changes. The exclusions keep the working
folders from Auto Reimport, so the plugin watches `Content/` itself: a change under a package's `graphs/`, `assets/` or `inputs/`
waits 0.5 s for quiet, then cooks that package in the background; a change in `topotopo-packages/` or the workspace file does so
for every package. When the cook ends, its steps run once no Play session, dialog, save, other import or open transaction is in
the way. The same runs for every package at startup. In an interactive editor, Recook, an import option change and a
`.topo` import or reimport run in the background like Live Cook, with a Cancel button in the notification. A cook a person
starts takes priority over queued Live Cook changes. Changes made while a cook runs stay queued and cook after it.
Cancel ends the cook process and keeps the last good assets. `TopoTopo.CookAll` and unattended editors cook synchronously.
Undoing an import option writes it back to `<id>.topo.import`.
