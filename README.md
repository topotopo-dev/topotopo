# <img src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/brand/mark.svg" alt="" width="44" height="44" align="top"> TopoTopo

TopoTopo is an open-source procedural 3D engine. Start with an editable model from the
[Library](https://topotopo.dev/library/) or ask your AI agent to build a project.
Adjust the controls in the Windows editor, save your own copy and export the mesh.

[Try the controls](https://topotopo.dev/try/) · [Get TopoTopo for Windows](https://topotopo.dev/get/) · [First steps](https://topotopo.dev/docs/) · [Connect an agent](https://topotopo.dev/docs/#agent)

[![A greenhouse high above the city in the Floor 86 film](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/scripts/site/img/floor-86.jpg)](https://topotopo.dev/#floor-86)

[Watch Floor 86](https://topotopo.dev/#floor-86) · [Open the editable tower](https://topotopo.dev/library/floor-86/)

Each project describes its geometry as a JSON node graph. The same graph and seeds reproduce the same
model. The engine runs on Node and WebAssembly without a GPU, with a CLI for people and an MCP server for agents.

- **200+ node types**: generators, curves and splines (Bezier/NURBS), sweeps, deformers, attributes and groups, polygon
  modelling (bevel, knife, bridge, quad fill), UVs (xatlas unwrap, LSCM), remeshing (isotropic, quad, voxel) and LOD,
  scattering and instancing, robust booleans, Voronoi fracture, an SDF/implicit toolkit and sampled SDF grids,
  heightfield terrain (masks, hydraulic and thermal erosion, roads, scattering), procedural textures and bakes,
  cloth draping and inflation (XPBD), L-systems, text, loops, a frame solver, in-graph checks, and code nodes. TopoTopo's
  own packages, ready-made generators (walls, houses, roofs, stairs, props, trees, rocks, roads, PCG helpers), are
  used like nodes. Every node documents its params and carries an example that is cooked in the tests.
- **Familiar to Houdini users**: SOP-style nodes, attributes, groups and `.geo` export; Houdini node names work as
  aliases. Blender Geometry Nodes and Unreal PCG users will recognise the rest.
- **Rust/WASM kernels**: a straight skeleton (pitched roofs and polygon offsets from any footprint, holes included),
  sampled SDF grids with CSG, morphology and sharp dual contouring (`voxel_remesh`), field-aligned quad remeshing
  (`remesh_quad`), and heightfield erosion and drainage (virtual-pipe and stream-power models, D8/D-infinity flow) are
  compiled from a Rust crate in [kernels/](kernels) to WebAssembly: deterministic, no native build.
- **Time**: every cook happens at a frame. Only time-dependent nodes re-cook when the frame changes, and the `solver`
  node advances a simulation frame by frame from its cached previous state.
- **Agent and MCP support**: TopoTopo ships an MCP server, so LLM agents can build graphs in one call, read text
  summaries, look at a multi-view **render**, edit incrementally with content-hash caching, and verify their work with
  `assert`, `explain` and `diff`. JS escape hatches (`wrangle` with `@P` syntax, `script`, `sdf_expr`) cover what the
  node library does not.
- **Pipeline output**: glTF/GLB through gltf-transform (materials from the `material` node with embedded base colour,
  normal, roughness and ORM maps, including textures generated in the graph, vertex colours, uv, custom attributes, polylines and points; optional meshopt compression
  and quantization), Houdini `.geo` (every attribute and group, packed prims as `PackedGeometry`), CSV point streams
  with Unreal PCG columns, points JSON, USDA (UsdPreviewSurface materials), OBJ, PLY, STL and lossless JSON, with
  Y/Z-up and scale. Mesh splitting follows the `name` attribute, for Unreal, Blender and Houdini. The `file` node reads
  the same formats back (glTF with meshopt and external buffers, `.geo` and uncompressed `.bgeo`, CSV).

  **Houdini.** Houdini 22 loads packed `.geo` instances as Packed Geometry with their point attributes intact.
  Run [`topotopo_materials.py`](integrations/houdini/README.md) to build the shaders under `/mat` from the exported material table.

  **Scene and folder import.** Give the `file` node a GLB/glTF scene, a `.blend` file, or a folder of models.
  Scene empties become points, shared meshes stay packed, and object names, hierarchy paths and custom properties
  arrive as attributes. `.blend` uses Blender's own headless exporter (install Blender; `TOPOTOPO_BLENDER` selects
  the executable). Folders load supported files in name order; `name` is the file stem, or `<stem>/<name>` for files
  with multiple object names, ready for `copy_to_points {variants: 'name'}`.

- **Instancing**: packed primitives (Houdini's packed prims) keep a million copies as a million points plus one shared
  mesh: `copy_to_points {pack: true}` (with variants), `pack`, `unpack`. Transforms, merges, deletes and attribute nodes
  work on the instances; other nodes unpack them automatically with a warning. GLB export writes
  `EXT_mesh_gpu_instancing` with per-instance attributes, USDA a `PointInstancer` with per-instance primvars, CSV and
  points JSON an instance stream (one row per instance with its transform and a `Mesh` column, plus a sidecar and one
  GLB per source mesh, for Unreal PCG), and the renderer draws them within a triangle budget.
- **Terrain**: heightfield volumes with noise, masks, erosion (droplet, virtual pipes, stream power, thermal), drainage
  maps, roads and scatter; export as Unreal Landscape heightmaps (16-bit PNG or RAW `.r16` with a JSON sidecar holding
  the import scale) and 8-bit weight layers, or as one `unreal_landscape` bundle: heightmap, every layer, a manifest
  with the exact Landscape import settings, the meshes and the instance stream.
- **Textures**: a Substance Designer / Houdini Copernicus style image node family for PBR materials (noise, patterns,
  cells, grunge, shapes and signed distance fields with offsets, booleans and bevels, flood fill, blends, levels and
  histogram tools, warps, slope and directional blur, make it tile, normal, height, curvature and AO conversions,
  channel packing), with widths and distances in metres so a graph gives the same maps at any resolution, and bakes
  from meshes in uv space (AO, curvature, thickness, normals and height from a high-res mesh, island ids, masks, vertex
  colour). Your own PNGs (8 or 16 bit, grey or colour) load as
  images with `image_file` and go through the same nodes. Images travel with the geometry, materials reference them as
  `image:<name>`, and glTF/USD exports carry them, so assets ship with textures whose licence is the graph's.
- **Live preview and controls**: a local three.js page that refreshes whenever a graph changes. Click any node to
  see its result. A graph's exposed `params` appear as sliders, checkboxes, selects and colour pickers; dragging one
  re-cooks only the nodes that read it, the newest value replacing a cook still running, and the page shows which
  node is cooking and for how long, with a Stop button. Drop your own files
  anywhere on the page: they land in the package `inputs/` folder (with `topotopo view`, the `inputs/` folder beside
  the graph file), show as grey reference layers (a PNG as a flat picture), and `file` nodes read them as
  `inputs/<name>`.

**Documentation:** [topotopo.dev](https://topotopo.dev) has the node reference, TopoTopo's own packages, the example
renders and the release notes, generated from this repository (`npm run site`).

![market street](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/examples/renders/market_street.png)

## Setup

The [Windows editor](https://topotopo.dev/get/) includes the engine. For the CLI and MCP server, use Node ≥ 22.18.

**As a package.** Download [topotopo-0.8.1.tgz](https://github.com/topotopo-dev/topotopo/releases/download/v0.8.1/topotopo-0.8.1.tgz)
from the GitHub release. In a new folder containing the download, install it locally. Running `npx topotopo`
without a local install can fetch an older version from the npm registry.

```bash
npm install ./topotopo-0.8.1.tgz
npx topotopo --version                                     # topotopo 0.8.1
```

In the same folder, try these commands.

```bash
npx topotopo --help                                         # first job and full command reference
npx topotopo init parts                                     # a package; its first graph, parts/graphs/main.json, is a box
npx topotopo parts/graphs/main.json --render out.png --size 1000x650 --export out.glb
npx topotopo --catalog                                      # node types by category
npx topotopo --help-node erosion                            # node help also accepts aliases
npx topotopo --help-topic export                            # a help topic (the MCP help tool's text)
npx topotopo edit parts                                     # open the package in the editor
npx topotopo view graph.json                                # open one graph in the live 3D viewer
npx topotopo mcp --package parts                            # connect an AI client over stdio
```

To start from an example instead of a box, run `npx topotopo --help-topic examples`, then
`npx topotopo init --example machined_bracket bracket`. For the latest changes on the main branch,
build from a clone (below).

For headless builds, see [Build in CI](#build-in-ci).

**Open on Windows.** The per-user desktop installer adds a Start menu entry and registers
`.topo` packages and `.topows` workspaces with Explorer. Opening the same file again brings its
window forward. The Unreal plugin can cook with the installed engine while the app is closed.
See the [Windows build instructions](https://github.com/topotopo-dev/topotopo/tree/main/desktop).

**Open in the browser.**

```bash
topotopo open              # open the home page
topotopo open parts        # open a package
topotopo open --stop       # stop the background web app
```

Use `topotopo open` with a package (`.topo`), workspace (`.topows`) or folder. The web app it starts stops after
two minutes with no open pages or running editors, once any running bake finishes.
Choose **Make it a package** after opening a plain folder, or use
**New package** on the home page to create a folder under `Documents/TopoTopo` or a parent folder you choose.
Both actions open the new package in the editor. If a file or folder fails to open, the browser shows what happened
and what to try next.

**Share an editable package.** A portable `.topo` contains the graphs, assets, referenced inputs and dependency
copies in one ZIP archive. The original package keeps its usual folder layout and JSON manifest.

```bash
topotopo pack parts parts.topo
topotopo pack parts parts-with-exports.topo --include-bakes
topotopo open parts.topo
topotopo unpack parts.topo parts-copy
```

`pack` includes a cached thumbnail when it matches the package. It does no cooking. Use `--include-bakes` to
add the current 3D preview, if available, and existing exports. Check that the exports are current before sharing.
Linked packages become local snapshots. Use literal paths under `inputs/` or variables bound
to those paths. Keep media self-contained, for example use GLB for a mesh with textures. The limit is 4,096 files
and 256 MiB both compressed and expanded. Check your graphs, assets and media for private information before
sharing. Only open projects from trusted sources.

`open` extracts a download into the TopoTopo home folder under `imports/` and opens that working copy in the
editor. Open the same download again to resume your edits. The download stays unchanged. Use `unpack` to choose
a new destination or to inspect the project before opening it. Neither command replaces an existing package.
Run `topotopo unpack parts.topo --reuse` to print the path to the editable manifest, extracting it if needed.
For TopoTopo 0.6.5 or earlier, rename a portable download to `.zip`, extract it into a new folder and open the
`.topo` inside that folder.

Run `topotopo --version` for the installed version or `npm view topotopo version` for the latest on npm. See the
[release notes](https://github.com/topotopo-dev/topotopo/blob/main/docs/release/). To try unreleased changes, build the tarball from a clone: `npm pack`, then
`npm install -g ./topotopo-<version>.tgz` (or, without `-g`, into a folder of your own).
`import { Engine } from 'topotopo'` gives the engine API (`src/index.ts`) with its type declarations, and
`import { createNodeHost, openPackage } from 'topotopo/node'` the Node host and packages with the packages they use, for a
script that cooks package outputs itself (a world generator): `openPackage(engine, dir)` puts the packages a package uses, its
graphs and assets in the engine's root scope, and `packages.addFor(graph)` adds what a graph names on first use.

**Uninstall.** Stop a running web app with `topotopo open --stop`, then run `npm uninstall -g topotopo`. If you only used `npx`,
there is no global install to remove.

Delete the TopoTopo home folder (`~/.topotopo` or `TOPOTOPO_HOME`) and the config file (`~/.topotopo/config.json`
or `TOPOTOPO_CONFIG`) to remove settings and logs. The cook cache is at `~/.topotopo/cache/cook` or
`$TOPOTOPO_CACHE/cook`. The node cache is at `topotopo/nodes` under `%LOCALAPPDATA%` on Windows,
`~/Library/Caches` on macOS or `$XDG_CACHE_HOME` (default `~/.cache`) elsewhere, unless moved by
`TOPOTOPO_NODE_CACHE_DIR`. Delete those cache folders to clear them. You can also delete local caches in
`.cache/blend/` for converted Blender files, `.web/` for package previews and `packages/.cache.json` for file hashes.
Your packages, inputs and exports stay where you saved them.

**From a clone.** Development runs the TypeScript sources directly (Node type stripping); there is no build step for
working on the code or running the tests. `npm run build` (run by `npm pack`) compiles `src/` to `dist/` for the package.

```bash
npm install
```

```bash
npm test
```

`npm test` cooks every node type and checks geometry invariants, compares golden fingerprints, runs random-graph
property tests and a wrangle fuzz, checks the node reference is current and cooks every node's documented example,
round-trips every file format and runs the MCP server end to end, the way a real client would. See
[Testing](#testing). To re-render the examples into `examples/renders`:

```bash
npm run showcase
```

To browse the examples in the live 3D viewer without an MCP client:

```bash
npm run preview
```

The viewer opens a package (`topotopo edit <package>`, the MCP server's package, or `topotopo view graph.json`) with
the package's default graph in view; the browser tab is named after the package. A package's graphs are the files in
`graphs/` and the graph files beside its manifest, `<id>.topo`. A package without graphs shows its name, how a graph gets
built, the line that connects Claude Code to its folder, and TopoTopo's built-in packages. A folder that is no package
says so and how to make it one. The left panel
has four tabs: **Scene** (the graph's nodes and guides), **Outputs**, **Inputs** and, in a package, **Packages** (see
[Packages](#packages)). **Outputs**, the default, shows each graph's results, one card per result, and their textures;
click one to inspect it alone, and **Scene** in the top bar returns to the whole scene. Publish extra results in graph
JSON with `"outputs": {"rotor": {"node": "rotor_final", "label": "Rotor"}}`, keeping `"output"` as the default (a
named output of the output node is the default one, marked so). Each card says what the result is with the words
packages and search use, mesh, instances, points, curves, terrain, textures, material, volume or scene, and its size in a line
beside it ("2049 × 2049 samples, 2 m apart"), and offers only the formats that write it, each with a line saying what
it writes (a terrain: 16-bit PNG or RAW heightmap with its JSON sidecar, mask PNGs, the Unreal Landscape bundle; a
mesh: GLB, glTF, USD, OBJ …). While a result cooks again its card keeps its picture; a card whose cook was stopped
says it is out of date.
**Download** gets the result in the format you pick as a browser download: the file itself, or one zip when the
format writes several files (a heightmap and its sidecar, a textures folder). **Export** writes it into `exports/`:
the first click asks for a format and a file there and stores that target in the graph (`"export": "glb"`, or
`{"format": "obj", "path": "parts/rotor.obj", "up_axis": "z"}`, on the graph or on an output); later clicks overwrite
the same file, the card's details give its full path, and **Export all** writes every target. MCP `export {output}`
and the CLI's `--export-all` write the same targets. Downloads and exports both carry the record of how they were
made (see below); in the Saved files and Inputs lists a sidecar or `.source.json` shows with the file it describes.
A heightfield's details have a layer picker: the terrain shows that layer (the mask by default) in red. **Inputs**
lists your files in `inputs/`, with **Add input** (or drop files anywhere on the page); the agent is told about new
ones in its next tool answer. Images open in a 2D viewer with layers and channels (generated textures default to
RGB; use A to inspect packed alpha/AO); JPEG/WebP are for viewing only. Exports always go into the package's
`exports/`: the folder of the nearest `.topo` file above the graph, from the viewer, the CLI and the agent alike (a
graph file in no package exports beside itself). For `topotopo view graph.json`, `inputs/` is beside that graph.

The **Controls** panel, at the top of the right column, holds the graph's exposed vars; **Properties** below it says
what the selection is. Above the controls, and in the status bar, the cook in progress: the node cooking and the time
so far, then the last cook's time, or the failing node and its message. **Stop** in the status bar ends a cook at the
next node (long nodes such as erosion stop between their iterations; others finish first, and the line says so); the
view keeps the last finished result. Changing a value while a cook runs starts over with the newest value. The status
bar also says what the view shows and its size; other messages appear over the view and clear themselves.
**Edge check** in the viewport's shading menu draws open, non-manifold and flipped edges as the render tool does.
**Guides** lay a scene out by hand where sliders are not enough: the **+** button in the viewport, a right click or Shift+1–4
places a null, draws a curve or an area and sets a volume's two corners, on your reference layers or the ground. Drag a
guide to move it and a point (a CV, a null, a volume's corner) to move that point; the move tool (W) puts arrows and
squares on the selection that move it along one axis or in one plane, the rotate tool (E) rings that turn it and the
scale tool (R) handles that size it (a volume turns about Y only and scales along its own sides), and Properties takes
a typed position (`+2` adds two metres), a null's rotation (the long arm of its cross is its front, and a graph reads
it as `orient`) and a volume's size and its turn about Y; double-click a curve's line to add a CV and a CV to remove
it; every change is one undo step. Guides are saved as `inputs/markers.json`, curves and areas
as polylines and nulls as points, each with its `name` and `role`, and a graph reads them like any input
(`{"type": "file", "params": {"path": "inputs/markers.json", "missing": "empty"}}`, which cooks before the first guide
exists). The scene cooks again after a guide edit, and an agent reads the same file. Try it on the example village:
`topotopo edit examples/guided_town`. There, curves named `road…` become roads with lamp posts, `fence…` fences, areas
named `house…` houses on that footprint, `forest…` woods; volumes clear the woods, and nulls named `bench…`, `lamp…`
or `tree…` place one.

![guides: before and after](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/guides-before-after.png)

With `topotopo view graph.json` the graph file stays as you wrote it: the values you tune are kept by the viewer,
through exports, output switches and saves of the file (a value goes back to the file's only when its declaration in
`params` changes or the var is removed). A mark shows each value that differs from the file; ↺ takes one back,
**Reset all** takes all of them back, and **Save values** writes them into the file's `vars`. The viewer's writes to
the file (saved values, export targets) change only those values: formatting, key order and number spellings stay.

When a generator rewrites a graph a person has been tuning, `topotopo refresh graph.json generated.json` (or `-` to read
the generated graph from stdin; the MCP `build` tool's `mode: "refresh"`) writes the new graph but keeps the values the
person changed (while they still fit the new ranges and options), their control labels and steps, node `ui` and `meta`.
Each refresh records the values it took from the generator in `meta.generated_vars`, so a value nobody touched follows
the generator. It prints what it kept, reset and dropped.

A left drag on a result or on empty space orbits around the surface beneath the cursor, a middle or a right drag
pans and the wheel zooms toward the cursor; Alt with the left, middle or right button orbits, pans and zooms over
anything. A click selects only what you edit (guides, their CVs, inputs) and a drag on one moves it at once; cooked
results never select on a plain click: hover names them and Shift-click selects one to read its output, node, counts
and material. Shift-drag box-selects guides and CVs, Ctrl takes out, Esc clears. `?` lists every key.

**Threads.** Heavy per-element work (noise displacement, attribute noise, occlusion rays, point wrangles) runs in
chunks on a pool of worker threads, and independent graph branches cook concurrently. The output is the same bit for
bit with or without it. `TOPOTOPO_WORKERS` sets the number of threads (default: CPU threads − 1; `0` turns the pool
off). Threads start on first use and stop after 30 s idle (`TOPOTOPO_WORKERS_IDLE_MS`); small inputs stay on the main
thread.

### Connect to Claude Code

Open a package in TopoTopo and choose **Build with an AI agent**. **Add to Claude Code** writes the package folder's `.mcp.json`.
You can also copy the command and run it in the package folder. The Windows desktop app fills in the paths to its bundled engine.
Start Claude Code in that folder, then ask it what to build. The package editor shows its changes live.

With TopoTopo installed globally and on `PATH`:

```bash
claude mcp add topotopo -- topotopo mcp --package /absolute/path/to/package
```

To run the server through `npx`:

```bash
claude mcp add topotopo -- npx -y topotopo mcp --package /absolute/path/to/package
```

On native Windows, use `-- cmd /c topotopo mcp` or `-- cmd /c npx -y topotopo mcp` before the package argument.

From a clone, the repository includes [.mcp.json](https://github.com/topotopo-dev/topotopo/blob/main/.mcp.json) (it runs `node src/mcp/server.ts`), so opening a Claude
Code session in this folder offers the `topotopo` server. To register a clone from anywhere, use an absolute path:

```bash
claude mcp add topotopo -- node /absolute/path/to/topotopo/src/mcp/server.ts --package /absolute/path/to/topotopo/package
```

### Other MCP clients (Claude Desktop, …)
With TopoTopo installed globally and on the client's `PATH`:
```json
{
  "mcpServers": {
    "topotopo": {
      "command": "topotopo",
      "args": ["mcp", "--package", "C:/path/to/package"]
    }
  }
}
```
To run the server through `npx`:
```json
{
  "mcpServers": {
    "topotopo": {
      "command": "npx",
      "args": ["-y", "topotopo", "mcp", "--package", "C:/path/to/package"]
    }
  }
}
```
From a clone, run the sources instead: `"command": "node"`, `"args": ["C:/path/to/topotopo/src/mcp/server.ts",
"--package", "C:/path/to/topotopo/package"]` (`node src/cli.ts mcp …` is the same server).

Options: `--viewer` (start the live preview immediately), or set `TOPOTOPO_PORT`, `TOPOTOPO_PACKAGE`,
`TOPOTOPO_SCRIPT_TIMEOUT_MS`, `TOPOTOPO_SIM_TIMEOUT_MS`, `TOPOTOPO_WORKERS` and `TOPOTOPO_CACHE_MB` (the memory kept for cooked
results; default a quarter of the machine's memory). The server exits when the client closes its stdin.
`TOPOTOPO_PORT` sets the editor's port. Set `TOPOTOPO_WEB_PORT` for the web app used by `topotopo open` and `topotopo web`.

The server and the command line keep the result of every node that took half a second or more to cook in a cache folder
(`topotopo/nodes` in your OS cache folder: `%LOCALAPPDATA%` on Windows, `~/Library/Caches` on macOS, `$XDG_CACHE_HOME` or
`~/.cache` elsewhere; at most 4 GB, least recently used first), and the next run that cooks the same node loads it instead.
Entries are compressed (zstd). A cook report says which nodes came from it. `TOPOTOPO_NODE_CACHE_DIR` moves the folder, `TOPOTOPO_NODE_CACHE=off` (or
`--no-cache` on the command line) switches the cache off; deleting the folder clears it.

A stored result is used when the node's type, params, inputs and engine code (and the Node and library versions) are the
same and every file it was made from is as it was: the files the node and the nodes below it read, side files such as a
`.mtl` or a glTF buffer and the font of a `text` node included, as their modification time and size, so a tool that
changes a file and keeps both is not noticed. Not kept: a node that cooks a graph inside itself (`foreach`, `graph_ref`,
assets, package outputs, `solver`), a result with an SDF volume, and anything made from a URL, a `.blend` converted by
Blender, a node type a scope defines used inside another graph, a `solver`, or a script that runs nodes with `lib.run`.
The nodes inside those graphs, and a script that does not call `lib.run`, are kept.

The package folder holds `graphs/` (one JSON file per graph), `assets/` (saved assets), `inputs/` and `exports/`.
`inputs/` is where you put your own material: meshes, guide curves and points, blockouts and PNG masks from Blender,
Houdini or Unreal (glTF, OBJ, STL, PLY, .geo, CSV, PNG). The agent's `inputs` tool lists and describes them, and a
`file` node reads one as `inputs/<file>` (a PNG as an image for the texture nodes). Naming objects `path.river`, `zone.park`, `site.well`, `volume.no_trees` or
`blockout.house` tells the agent what they mean (help topic `inputs`).

On startup, `--package` uses the root of any containing package, creates a package in a missing or empty folder
or one holding only `graphs/`, `assets/`, `inputs/` and `exports/` (ignoring OS metadata files), or opens a session
in a folder with other contents, creating any missing standard folders and leaving package creation to
`workspace {action: "init"}` or `topotopo init <folder>`.
The default folder, `<cwd>/topotopo`, takes the name of the folder it is in. The first tool reply says what happened.

## Build in CI

Pin `topotopo` to an exact version in `devDependencies`, commit `package-lock.json`, and run `npm ci`.
Run the TopoTopo commands in an npm script so the local `topotopo` command is on `PATH`.
Set `TOPOTOPO_HOME`, `TOPOTOPO_CONFIG`, `TOPOTOPO_CACHE` and `TOPOTOPO_NODE_CACHE_DIR` to paths
inside the CI workspace. `TOPOTOPO_CONFIG` takes a file path. The other three take directory paths.

- `topotopo check <package>` cooks the working graphs' published outputs and the newest published versions
  in scope. Use `topotopo check .` from the package folder. It exits 1 if a package or output check fails,
  including a failing assertion.
- In the package folder, run `topotopo graphs/main.json --locked --export-all` for each graph you ship,
  substituting its path. It writes each published output into `exports/` using its export target or the first
  fitting format. It exits 1 on a graph, cook or export error, including missing or changed locked dependencies.
  Add `--force` to rewrite unchanged outputs.

For a build that also runs Unreal, see [Without a window (CI) in the Unreal plugin README](integrations/unreal/TopoTopo/README.md#without-a-window-ci).

## MCP tools

| tool | purpose |
|---|---|
| `library` | Search the official Asset Library, import a version by key, assemble a scene, save a portable project or reopen it offline. Try `{ "action": "search", "query": "blue wheel" }`. Both tags must match the same version at the default strength. Use `minMatch` to broaden or narrow a tag search (0–4, default 2), or choose a single `matchTag` from the returned `tagChoices`. |
| `catalog` | node types by category (filter/search), with the outputs of the packages the open package uses and of TopoTopo's own packages |
| `help` | exact node docs (params, defaults, ranges, aliases, examples) and topics: graph, inputs, expressions, time, wrangle, groups, attributes, sdf, heightfield, textures, loops, instancing, rbd, pcg, curves, particles, assets, packages, uv, trim_sheets, render, export, verify, cloth, workspace, recipes; a package output's params, inputs, version and note, also one search found that the package does not use yet |
| `build` | create/replace a graph and cook it; `dry_run`, `mode: "merge"` or `"refresh"` (a regenerated graph that keeps what a person tuned), optional `render`, `frame` (also on edit, inspect, render, export); `params` declare the vars a person tunes (type, desc, min, max, options, label, step), shown as controls in the viewer |
| `edit` | incremental ops: set, add, insert-after, remove (auto-rewire), connect, rename, replace, output, vars, bypass |
| `inputs` | `list` the files in the package `inputs/` folder (kind, size, date, counts, bbox, object names; PNG size and bit depth) and `describe` one: polygons vs open polylines vs loose points vs packed prims, bbox, attributes, groups, every `name` / `role` value, materials |
| `inspect` | one-screen summary (counts, triangles, bbox to the millimetre, parts, materials, images, uv state, open edges), `detail: "budget"` (triangles per part, per LOD and per node), `detail: "scene"` (the glb export read back: nodes, sockets, parents, meshes, materials, images), attribute stats, topology health (a closed solid or why not: open edges counted after welding uv/normal seam splits, non-manifold edges, flipped faces, inward pieces, degenerate faces, each with the part and world position of the first one and the fix; pieces, volume, genus, render/export triangle slivers), element listings, images (size and per-layer ranges), `detail: "uv"` (exact uv overlaps split into in-tile, tiling and across-LOD overlap with parts and positions, collapsed and out-of-tile triangles, charts, utilization, per-piece texel density; `json: true`) |
| `render` | PNG with persp/front/right/top views (every 3D view fits the bounds; `zoom` is relative to that fit), three-quarter views (`front_left`, `back_right`, …), `size: "1600x600"` for wide views, `transparent` background, `grid: false`, a reference image behind the views (`underlay`, `underlay_opacity`, `underlay_fit`), scene empties as labelled dots (`sockets`), `turntable`, a `uv` view (`quad_uv`), uv checker, a `texture` view of images and `textures: true` for base colour maps on meshes, colour by attribute (+ `legend`), group highlight, flipped normals in blue; opt-in overlays: `section` view and `clip` plane with filled caps, edge overlays (`wireframe` all / hard / boundary / groups), `glyphs` (N, up, orient, v), group / piece / attribute labels and point / prim numbers, `shading` flat / matcap / zebra (reflected bands that show how smoothly a surface flows) / ao, `grey` (neutral clay for matcap, a value check for pbr), `shading: "pbr"` (the exported metallic-roughness material with its base colour, normal, orm and roughness maps under a fixed studio rig; deterministic, `exposure` in stops), `scale: 2`, `view_labels: false` (no view labels or axis gizmo, as in the built-in packages' thumbnails), `bounds` (world-space `[[x0, y0, z0], [x1, y1, z1]]` that every 3D view frames, so a timelapse or turntable shares one camera), `footer: false` (no footer strip), `heightfield_res` (heightfield quads drawn per side, default 256, or `"full"`), `heightfield_layer` (the heightfield layer drawn in red, default the mask, or `"none"`); a footer line names what is shown (help topic `render`) |
| `export` | glb / gltf / obj / usda / ply / stl / json / geo / csv / points.json (packed instances: instance rows + meshes sidecar + one GLB per source); heightfields: png16 / r16 (+ JSON sidecar with the Unreal import numbers) / mask_png / unreal_landscape (a directory bundle); images: textures (one PNG per image; glb/gltf embed and usda writes the textures materials use); every export records its source (graph, vars, seeds, frame, version) to be made again |
| `graphs` | list / get / delete / rename / duplicate package graphs (stored as JSON in the package's `graphs/`) |
| `assets` | save a graph with vars as a reusable node type (like an HDA); list / get / delete; `fork` copies a package output's graph (TopoTopo's own included) into the package's assets to edit |
| `explain` | describe a node's geometry in words: "reads as" summary, pieces, watertight, genus, flipped normals, symmetry planes, principal axis, wall thickness, degenerate faces, attributes, groups |
| `diff` | compare two graphs, nodes or frames: counts, bbox delta, attribute/group changes, heightfields, images and SDF grids, Hausdorff and mean distance, verdict; `render: true` adds an overlay (grey same, blue only b, orange only a) |
| `preview` | start the live viewer and return its URL |
| `workspace` | the workspace around the open package: `show` it, list or unlist its shared libraries with `libraries` (when the person names one), or make a folder one with `init_workspace`; the person's registered workspaces and libraries (the web app): `list` / `get` (with thumbnail) / `create` / `set` / `bake`, and `open`, which makes a package the folder every tool and the viewer work in, or `init`, which makes the server's folder a package; the packages the open package uses: `packages` (one line each; with `package`, one package's outputs), `search` (the outputs of every place the package looks in by words, kind and tag, and whether the package can use them), `use`, `remove`, `follow` (a package's working folder for the session), `publish` (with `dry_run: true` a dry run, which the agent shows the person before publishing), `outdated` (the newer versions and their notes) and `update` (a before/after with overlay renders, applied with the versions it showed when the person says so) |

## Graph format

```json
{
  "vars": { "count": 200 },
  "nodes": {
    "ground": { "type": "terrain", "params": { "size": [30, 30], "height": 3 } },
    "pts":    { "type": "scatter", "in": ["ground"], "params": { "count": "=count", "seed": 1 } },
    "rock":   { "type": "sphere", "params": { "type": "ico", "level": 2, "radius": 0.3 } },
    "rough":  { "type": "noise_displace", "in": ["rock"], "params": { "amplitude": 0.08, "frequency": 4 } },
    "rocks":  { "type": "copy_to_points", "in": ["rough", "pts"] },
    "out":    { "type": "merge", "in": ["ground", "rocks"] }
  }
}
```

The conventions are Houdini's: Y-up, metres, degrees, and attributes such as `P N Cd uv pscale orient up width name class`.
An asset faces +Z, as in glTF and Houdini: the front view looks at it from +Z, the back view from −Z.

Any param can be an expression: a string starting with `=` is evaluated as JavaScript with the graph `vars`
(`"=count * 2"`), the cook time (`frame`, `time`, `fps`, `timeInc`) and functions that read other nodes of the same
graph: `npoints('pts')`, `nprims`, `nvertices`, `bbox('base').size.y` (also `min`, `max`, `center`), `centroid`,
`detail('n', 'attr')`, `point('n', i, 'P')`, `prim('n', i, 'attr')` and `ch('box1/size')` for another node's param.
Referenced nodes become dependencies: they are cooked first, editing them re-cooks the reader, and unknown names or
cycles are reported before cooking. Node names must be string literals; these functions are not available in `vars`.
Expressions run in a sandbox that sees only these names, `Math`, the conversions (`Number`, `parseFloat`, `parseInt`,
`String`, `Boolean`, `isFinite`, `isNaN`) and the helpers listed by `help {topic: "expressions"}`.

Code reads graph vars the same way, by their bare name: `wrangle`, `script`, `sdf_expr`, `heightfield_layer`, the
parametric nodes and the expressions of `group` and `assert` (`@P.y += height`, not `vars.height`). Vars are read-only,
and a node re-cooks when a var its code names changes. A var's name must be one code can read: not a JavaScript
keyword, a helper (`noise`, `rand`, `length` …), a built-in or the time (`frame`, `time`); validation names the clash.

Group patterns look like `top`, `!top`, `0-10` or `@P.y>0.5`. A wrangle snippet looks like this (`amplitude` and `seed`
are graph vars):

```js
@P.y += noise(mul(@P, 2)) * amplitude;
@Cd = hsv2rgb(rand(@ptnum, seed), 0.6, 1);
if (@P.y < 0) removepoint(0, @ptnum);
```

## Security

A graph is code: `"=expr"` params and the code of `wrangle`, `script`, `sdf_expr` and similar nodes are JavaScript
taken from the graph JSON. On Node, expressions and wrangles run sandboxed in separate `vm` realms with a timeout
(`TOPOTOPO_SCRIPT_TIMEOUT_MS`, default 30 s): an expression sees only graph vars, the cook time, `Math` and the
documented helpers (no `process`, `require`, `import`, `fetch` or `globalThis`), and a runaway loop fails its node
instead of hanging the process. The same timeout covers `script`, `heightfield_layer` and the parametric nodes, an
`sdf_expr` field wherever it is sampled (`sdf_to_mesh` and `sdf_grid` run their whole sampling under it), and reading
whatever such code throws. Params that count something have upper bounds (larger values are clamped), and the
long-running nodes (`rbd_settle`, `rbd_stack`, `drape`, `inflate`, `particles`, `heightfield_erode`, `remesh_quad`) stop
with an error after `TOPOTOPO_SIM_TIMEOUT_MS` (default 10 minutes; the WASM calls of the last two only when the worker
pool is on). Both limits are environment variables in milliseconds that the CLI, the MCP server, the live viewer and
package cooks all read; a node stopped by the script limit says so and names it, and a cook report lists the slowest
nodes and, for a `script`, the time of its `lib.run` calls by node type (the CLI with `--timing` lists every node).
That contains mistakes, not attackers: sandboxed code can still allocate memory and burn CPU until the
timeout, combinations of large params and inputs can still exhaust memory, and a `vm` realm is not a hard security
boundary. Do not cook graphs from untrusted sources in a privileged process.

## Node types

Image cutouts and atlases: [workflow guide](https://github.com/topotopo-dev/topotopo/blob/main/docs/image-cutouts.md), [example graph](examples/image_cutouts.json).
Four general nodes crop images, trace masks, extend edge pixels and pack aligned maps. Material alpha masking
is preserved in GLB and shown in the live and headless previews.

| category | nodes |
|---|---|
| generate | `box` `grid` `sphere` `tube` `torus` `platonic` `points` `point_grid` `parametric_surface` `terrain` `lsystem` `text` `beam` (beams between points or along curve segments, any profile) |
| curve | image contours `trace_image`; drawing outlines `blueprint` (side, top, front and rear views of a sheet as scaled curves in 3D); `parametric_curve` `line` `circle` `curve` `spiral` `shape2d` `resample` `carve` `ends` `sweep` `polywire` `revolve` `extrude` `offset_curve` `boolean2d` `fill` `loft` (polygons, or one NURBS surface through sections and rails) `trim_surface` (openings and patches cut into NURBS surfaces by outlines) `surface_to_mesh` (quad meshes with bands around trims) `lines_plan` (a quad cage for a smooth body from its feature lines, fitted so subdivide passes through them) `voronoi2d` `triangulate2d` `bezier` `nurbs` (Bezier/NURBS curve prims, evaluated exactly wherever they are used) `convert_curve` `spline_fit` `fillet_curve` `offset_curve_3d` `project_curve` `curve_attribs` `straight_skeleton` (skeleton, polygon offset, pitched roof) |
| transform | `transform` `match_size` `mirror` |
| deform | `noise_displace` `twist` `bend` `taper` `smooth` `peak` `jitter` `ray` `soft_transform` `lattice` `path_deform` `point_deform` `rest` |
| attribute | `attrib_create` `attrib_randomize` `attrib_promote` `attrib_delete` `attrib_rename` `attrib_copy` `attrib_transfer` `attrib_array` `attrib_noise` `attrib_string` (names from a pattern, find/replace, case) `color` `material` `measure` `connectivity` (float/int tuples, strings, and float[]/int[]/string[] array attributes) |
| measure | `curvature` `occlusion` (ambient occlusion, cavity, thickness) `distance` `assert` (in-graph checks: watertight, counts, bbox, edge length, degenerate, self-intersections, attributes, groups, expression) |
| group | `group` `delete` `group_promote` `group_expand` `group_combine` `group_delete` `group_rename` (point, vertex, prim and edge groups) |
| topology | `sort` `normal` `fuse` `clean` `reverse` `facet` `triangulate` `subdivide` `poly_extrude` `solidify` (constant-thickness shell, mitred folds, rims; invalid results are errors) `poly_bevel` `grid_split` `fill_holes` `bound` `decimate` `remesh` (voxel) `remesh_isotropic` `remesh_quad` (field-aligned, quad-dominant) `mesh_repair` `lod` `knife` `polysplit` `edge_divide` `dissolve` `edge_collapse` `polybridge` `polyfill` `remove_interior` (faces buried inside other parts) |
| copy | `copy_xform` `scatter` (count or density per m², density attribute + 0..1 mask, blue noise, relaxation, exact min distance, per-prim cap) `copy_to_points` (real copies or packed instances; variants by attribute or weights) `pack` `unpack` |
| pcg | `mask` (slope, height, curvature, occlusion, distance, direction, noise, attribute, group, inside; combine) `attribute_from_map` (PNG → attribute by uv or planar projection) `orient` (orient/N/up from normals, a surface, curve tangents, a direction or target; random yaw, tilt, scale) `points_along_curve` `cluster` (k-means, radius) `prune` (overlap, density, expression, near geometry) |
| solid | `convex_hull` `boolean` `clip` `minkowski` `smooth_solid` `voronoi_fracture` `slice` |
| sdf | `sdf_shape` `sdf_expr` `sdf_combine` `sdf_modify` `sdf_from_mesh` `sdf_to_mesh` (implicit, lazily sampled); sampled grids (Rust/WASM): `sdf_grid` `grid_combine` `grid_offset` `grid_blur` `grid_dilate` `grid_erode` `grid_resample` `grid_to_mesh` (sharp dual contouring or marching cubes) `grid_to_sdf` `voxel_remesh` |
| heightfield | `heightfield` `heightfield_noise` `heightfield_from_mesh` `heightfield_from_image` `heightfield_to_mesh` `heightfield_to_sdf` `heightfield_remap` `heightfield_blur` `heightfield_terrace` `heightfield_clip` `heightfield_cutout` `heightfield_layer` `heightfield_mask_by_feature` `heightfield_mask_by_object` `heightfield_mask_noise` `heightfield_mask_blur` `heightfield_mask_expand` `heightfield_erode` `heightfield_fill_sinks` `heightfield_flow` `heightfield_project` `heightfield_path` `heightfield_scatter` `heightfield_resample` `heightfield_transform` `heightfield_crop` (grids in XZ with named layers; tiles cropped from a map match it; export `png16`/`r16`/`mask_png` for Unreal Landscape) |
| uv | `uv_project` `uv_transform` `uv_unwrap` (xatlas) `uv_flatten` (LSCM) `uv_layout` `uv_autoseam`; trim sheets `trim_sheet` `trim_map` `trim_layout` `hotspot` (one sheet description, bands along a path or on selected faces, a layout to bake, rectangles fitted by size) |
| texture | every length in metres (a generator says how many its image covers with `texture_size`, a filter reads it from the image, and on a bake's atlas it works per texel and inside each island); generators `tex_noise` `tex_pattern` `tex_cells` (with crystal facets) `tex_gradient` `tex_constant` `tex_shape` `tex_sdf_shape` (signed distance in metres) `tex_grunge` (dirt, leaks, spots) `tex_splatter` `tex_scratches` `tex_text`; PNG files `image_file`; filters `tex_blend` `tex_levels` `tex_curves` `tex_blur` `tex_directional_blur` `tex_slope_blur` `tex_warp` (directional, slope, vector, non-uniform, multi-directional) `tex_transform` `tex_make_tile` `tex_edge_detect` (Sobel, or lines of a width in metres along an outline) `tex_invert` `tex_threshold` `tex_clamp` `tex_quantize` `tex_auto_levels` `tex_histogram_scan` `tex_histogram_range` `tex_histogram_select` `tex_normal_from_height` (relief in metres) `tex_normal_blend` (reoriented normal blending) `tex_normal_normalize` `tex_normal_invert` `tex_height_from_normal` `tex_curvature` `tex_ao` (ground-truth AO in metres) `tex_height_to_ao` `tex_channel` (ORM packing) `tex_colorize` `tex_tile_sampler` (scale, rotation and intensity maps, several stamps, id and colour outputs) `tex_output`; shapes and regions in metres `tex_sdf_from_mask` `tex_sdf_op` (offset, round, stroke) `tex_sdf_boolean` `tex_sdf_to_mask` `tex_bevel` `tex_distance` `tex_flood_fill`; cutouts and atlases `tex_crop` `tex_dilate` `tex_pack`; bakes in uv space `bake_ao` `bake_curvature` `bake_thickness` `bake_position` `bake_normal` `bake_world_normal` `bake_height` `bake_island_id` `bake_mask` `bake_vertex_color` `bake_flow` (runs that flow down the surface from source parts) `bake_material` (the material table: base colour, roughness, metallic, a mask per material and kind) `bake_measure` (facing, height, distance, 3D noise, occlusion, cavity, shelter, visibility, curvature and group measured in 3D, one layer each, no seams) `bake_edge_wear` (paint wear on edges measured at a radius: nested chip, bare and core layers, ragged in 3D, more near handled parts) `bake_triplanar` (tiling images projected in world metres: colour, roughness and normal with no uv seam); `tex_layers` (a layer stack of mask expressions, colours, roughness, metallic and height writing base colour, normal, ORM and height on the covered texels); `tex_compact` (keeps the layers of bakes that something reads, the 0..1 ones as 16-bit floats); weathering in one node: `weather` (chips, grime, dust, splash, rain and rust runs, sun fade and moss by the material kind of each part: base colour, normal, a packed map in the stated layout and every mask) and `weather_masks` (packed masks per seeded variant on a second uv for an engine material; kit pieces each weathered alone); `texture_to_material` `tex_to_heightfield` `heightfield_to_tex` (images are 2D float layers carried on the geometry, each named after the node that made it; glb/usda embed them, export format `textures` writes PNGs) |
| sim | `particles` (Houdini POPs in one node: emission from points, gravity, drag, wind, curl noise, point/heightfield/SDF fields, attraction, floor and mesh collisions with die/slide/bounce, trails as polylines; steps with the frame, each frame's state cached; bit-identical on the worker pool) `rbd_settle` (drop pieces onto a terrain, container or ground until they rest; Rapier rigid bodies, packed instances stay packed) `rbd_stack` (drop them one at a time into piles) `drape` (XPBD cloth: colliders, floor, pins, wind, self collision) `inflate` (pressure: cushions, balloons) |
| code | `wrangle` `script` |
| flow | `merge` `switch` `null` `input` `foreach` `solver` `graph_ref` (plus saved assets) |
| io | `file` (obj, stl, ply, glb/gltf, geo/bgeo, csv, points.json, json), `scene_null` (named scene empty / attachment socket: a meshless glTF node under the root, an empty or a mesh) |
| package | the outputs of packages by full name, TopoTopo's own among them: `topotopo/architecture/stairs` `topotopo/architecture/house` `topotopo/architecture/roof_skeleton` `topotopo/props/crate` `topotopo/nature/tree_lowpoly` `topotopo/nature/forest_patch` `topotopo/street/road_strip` …; every one is listed with its thumbnail under [TopoTopo's own packages](#topotopos-own-packages) |

Every node's inputs, parameters (types, defaults, ranges, options, aliases) and outputs are listed in the generated
[node reference](https://github.com/topotopo-dev/topotopo/blob/main/docs/nodes.md).

## Examples

An example is a worked answer to a real request, complete from what goes in to a finished, exportable result. Each has
a card, `examples/<name>.md`, that says in plain words what it does (the request, the params a person tunes, the named
outputs and their kinds, what it promises and how it looks), and a graph, `examples/<name>.json`, that is today's way
to do it: the card is the contract, and `npm test` checks the graph against it, so the graph can be rebuilt whenever
there is a better way. Agents get them from the MCP `help` tool (topic `examples` lists them, `{examples: ["name"]}`
gives a card and its graph, ready to build), the command line from `topotopo --help-example <name>`, and the npm
package ships them. [docs/examples.md](https://github.com/topotopo-dev/topotopo/blob/main/docs/examples.md) has the house rules, the card format and the list.

[examples/](examples) holds 20 examples, each rendered by `npm run showcase` into
[examples/renders](https://github.com/topotopo-dev/topotopo/blob/main/examples/renders) (a graph's `meta.render` takes any `render` tool option, its `meta.frame` the frame
an animation is shown at):
- Streets and towns: `market_street` (a street with houses, lamp posts and a park, from TopoTopo's own packages),
  `town_from_lots` (irregular lots along streets, each with a house that follows its shape) and `guided_town`
  ([examples/guided_town](examples/guided_town), a package of its own: a village laid out along the road, plots, fence,
  woods and clearing in its `inputs/markers.json`; open it with `topotopo edit examples/guided_town` and drag them).
- Terrain: `forest_on_terrain`, `eroded_valley`, `terrain_tiles` (a large terrain cooked as seamless tiles) and
  `unreal_landscape` (an eroded terrain that fits an Unreal Landscape exactly, with paint layers, a road and instances).
- Hard surface and assets: `machined_bracket`, `scifi_panel`, `rail_along_curve` and `asset_cleanup` (a broken scan
  turned into a game asset with UVs and levels of detail).
- Simulation: `fracture_settle` (rigid bodies), `sparks` (particles), `growth` (a solver, frame by frame) and
  `cloth_drape`.
- Organic and materials: `blob_creature` (blended SDF shapes), `lsystem_tree`, `ocean_surface`, `material_set`
  (tileable stone, wood and painted metal from texture nodes alone) and `image_cutouts` (props traced from pictures).

`npm run export:demo` writes the Unreal plugin's demo file set (landscape bundle, `scene.glb`, `scene.usda`,
`scene.geo`, `instances.csv` with meshes) to `out/unreal_landscape/` from `examples/unreal_landscape.json`.

To cook a graph from the command line:

```bash
node src/cli.ts examples/lsystem_tree.json --render out/tree.png --export out/tree.glb
node src/cli.ts examples/machined_bracket.json --render out/bracket.png --section x:0.3 --wireframe hard --labels pieces --shading matcap
node src/cli.ts examples/machined_bracket.json --views front --size 1600x700 --underlay ref.png --render out/compare.png   # a reference image behind the view
node src/cli.ts examples/market_street.json --inspect budget   # triangles per part, per LOD and per node
node src/cli.ts examples/market_street.json --inspect scene   # what the glb export holds: nodes, sockets, materials, images
node src/cli.ts examples/eroded_valley.json --output terrain --export out/terrain.png   # 16-bit heightmap + terrain.json (Unreal)
node src/cli.ts examples/unreal_landscape.json --node level_out --format unreal_landscape --export out/level   # Landscape bundle
node src/cli.ts examples/forest_on_terrain.json --output trees --export out/trees.csv --pcg   # instance rows + trees.meshes.json + trees_meshes/*.glb
node src/cli.ts examples/forest_on_terrain.json --var seed=11 --var rock_density=0.8 --render out/forest.png   # vars for one run
node src/cli.ts view examples/unreal_landscape.json   # live viewer at http://127.0.0.1:7341: node list, per-node geometry, re-cook on save
node src/cli.ts --help-topic export   # a help topic; --catalog ends with the list
```

`--var name=value` sets a graph var for one run without editing the file (repeat it; numbers, `true`/`false` and JSON
values are parsed, other text is a string; an unknown name lists the graph's vars). `--output <name>` renders, exports
and inspects a named output (the graph's `"outputs"`) instead of the default one; `--output` naming a node (or `--node`
naming an output) says which flag to use. Repeat `--output` to export several outputs in one run: each takes the
options after it up to the next `--output` (its `--export`, `--render`, `--inspect`, export options), the options before
the first apply to every output, and the graph, its packages and the nodes the outputs share (a material's maps) load
and cook once (`graph.json --output wall --export wall.glb --output gate --export gate.glb`). Relative paths inside a graph (file nodes, texture maps) read from its package
folder: the nearest folder with a `.topo` file at or above the graph file, else the graph file's folder (the MCP server
and the viewer use the same rule), and `--export-all` writes into that folder's `exports/`. Several `--render` flags
share one cook: the options after a `--render` apply to that render, those before the first to every render (a warning
names options left after the last of several). Renders draw heightfields at up to
256 quads per side, so a 513 × 513 field shows at 257 × 257 and the footer says so; `--heightfield-res full` draws
every sample. They show the mask layer in red; `--heightfield-layer flow` shows another layer (`none`: none).

Every export records how it was made in a `source` block: the graph's name and the SHA-256 of its JSON as cooked, the
output and node, frame and fps, every var after overrides, the seeds the graph sets, the format and options, and the
TopoTopo version; the options are every one the format reads, the defaults included, so a later default change does not
change what a record replays. Heightmaps (`png16`, `r16`) keep it in their `.json` sidecar, instance rows in `<name>.meshes.json`
and the Unreal Landscape bundle in `landscape.json`; every other export writes `<file>.source.json` next to the file (a
`textures` folder gets `source.json` inside it), and glTF also carries it as an object in `asset.extras.source`. GLBs
cooked for Unreal store that field as a canonical JSON string for Interchange. The same graph, values and options
give the same bytes, so the manifest is enough to make the export again: pass its output
(`--output`) or node (`--node`), `--frame`, `--fps`, one `--var name=<value as JSON>` per var, `--format` and every
option as its flag (`--up-axis z`, `--custom-attribs` / `--no-custom-attribs`, `--layers a,b`; help topic `export`).

Animated graphs cook at a frame (`--frame 40`) or over a range. With `--frames`, output paths may contain `{frame}` or
`{frame:04}`; without a pattern, `.0001`-style frame numbers are inserted before the extension:

```bash
node src/cli.ts examples/growth.json --frames 1-24 --render "out/growth_{frame:04}.png" --export out/growth.glb
```

## Unreal Engine 5.8

A package inside `Content/` imports as a source asset through the
[TopoTopo plugin](integrations/unreal/TopoTopo/README.md): each published output becomes ordinary Unreal
assets. A mesh becomes a Static Mesh with its materials, textures, LODs and sockets; instances become meshes, a
**TopoTopo Instances** asset you drag into a level (hierarchical instanced static meshes) and a PCG Data Asset; points
become a PCG Data Asset; textures become Textures; use **Place Terrain in Level** on the package to place the landscape. Auto
Reimport redoes it when the `.topo` changes, and the plugin cooks in the background when a graph, input or asset does.
Only what changed cooks and imports again, assets update where they are, and a failed output keeps its last good assets.
The `.uasset` files and the record `<package>/.topotopo/unreal.json` are committed; cooked files stay in `Saved/TopoTopo/`.

```text
topotopo unreal setup <unreal project folder or .uproject> [--no-enable] [--editor-only]
topotopo unreal status <unreal project folder or .uproject> [--strict] [--json]
topotopo cook <.topo | package folder | folder>... --for unreal [--into </Game/folder>] [--flat] [--skip a,b] [--instancing packed|expand] [--force] [--no-cache] [--timeout <s>] [--report <file>] [--progress json] [--quiet]
```

`unreal setup` copies the plugin to `Plugins/TopoTopo/`, removes older installs made by TopoTopo, and enables the plugin.
It records where TopoTopo is, excludes its working folders from Auto Reimport and adds the cooked files to `.gitignore`.
Unreal builds the C++ plugin when the project opens. `unreal status --strict` exits 1 when a package is stale, failed,
never cooked or still seen by Auto Reimport. See `--help-topic unreal` and the [cook protocol](https://github.com/topotopo-dev/topotopo/blob/main/integrations/unreal/PROTOCOL.md).

The plugin reads CSV or `points.json` directly into PCG and provides a **TopoTopo Instance Spawner**. Use
**Tools > Import TopoTopo scene** to import a bundle's meshes, instances and Landscape. Generate the
`unreal_landscape` demo with `npm run export:demo`. If you use the example as a package, it publishes the landscape,
road, trees and rocks separately. Place them together with **Place Terrain in Level** or `TopoTopo.PlaceTerrain`.
The [plugin README](integrations/unreal/TopoTopo/README.md) covers setup, headless cooking and placement, PCG and editor tests.

## Godot 4.7

**Editable generators.** Drag a generator's `.topo` file into a 3D scene, then adjust the inputs on each copy
in the Inspector. A curve input uses the nearest `Path3D` ancestor or creates an editable path. Try the
[Canal House and Quayside Promenade](https://github.com/topotopo-dev/topotopo/tree/main/integrations/godot/generators).
Change a floor, drop in a GLB or move a corner. Wait for **Up to date** and save each affected scene before
exporting. The game loads the saved models as ordinary Godot nodes.

To author a generator, add [`meta.generator`](https://github.com/topotopo-dev/topotopo/blob/main/docs/generator-inputs.md)
to the entry graph. Run `topotopo --help-topic generators` or ask your agent to call `help {topic:"generators"}`
for a working example with an open path and a replaceable mesh.

**Ordinary packages.** A package inside a Godot project imports into it as `<id>.topo`. Each published mesh output becomes a plain GLB that Godot
imports itself (sockets as `Node3D`, LOD pieces as sibling meshes, packed instances as `MultiMeshInstance3D`), and a
textures output becomes PNGs. Levels place and load the GLBs; their Advanced Import Settings survive every recook.
Only outputs whose sources changed cook again, only files whose bytes changed are written, and a failed output keeps
its last good GLB. The GLBs, their `.import` files and the record `<package>/.topotopo/godot.json` are committed, so a
teammate or build machine without TopoTopo still builds the game.

```text
topotopo godot setup <godot project folder> [--no-enable] [--no-addon]
topotopo godot status <godot project folder> [--strict] [--json]
topotopo cook <.topo | package folder | folder>... --for godot [--into <folder>] [--flat] [--skip a,b] [--instancing packed|expand] [--adopt] [--force] [--no-cache] [--timeout <s>] [--report <file>] [--progress json] [--quiet]
topotopo cook --jobs <jobs.json> [--force] [--no-cache] [--progress json]
```

`godot setup` copies the plugin into `addons/topotopo/` (not with `--no-addon`), records where TopoTopo is, hides each package's TopoTopo
folders from Godot (`.gdignore`), enables the plugin, adds the cook's files to `.gitignore` and keeps the addon out of
every export preset. The plugin's panel has a **Set up project** button that does the same without a terminal (the
TopoTopo app is enough; it passes `--no-addon`, the addon is already installed). `godot status --strict` exits 1 when a package is stale, failed, never cooked or exposes its
folders: run it in CI after `godot --headless --import`. `topotopo cook --for godot` writes exactly what the plugin
writes (options from `<id>.topo.import`, flags override them). Exit codes: 0 ok, 1 an output or package failed, 2 a
usage or setup error. `--help-topic godot` has the details; the plugin's contract is
[integrations/godot/PROTOCOL.md](https://github.com/topotopo-dev/topotopo/blob/main/integrations/godot/PROTOCOL.md).

In the editor, the plugin ([integrations/godot/addons/topotopo](integrations/godot/addons/topotopo/README.md)) cooks
in the background while you work: save a graph in TopoTopo's viewer (right-click a `.topo` or one of its outputs:
**Open in TopoTopo**) or let an agent change it over MCP, and the changed GLBs reimport and open levels update. A
failed output shows Godot's ImportFail icon on the `.topo`, an Output line naming the node, a toast and a row in the
**TopoTopo** panel, while levels keep the last good GLB. Without TopoTopo on a machine, the committed outputs are used
and `godot --headless --path <project> --script res://addons/topotopo/tools/check.gd` checks them in CI. To try it,
set up the demo project with `topotopo godot setup integrations/godot/demo` and follow its
[README](https://github.com/topotopo-dev/topotopo/blob/main/integrations/godot/demo/README.md).

## Web app

`topotopo web` is a file explorer of your workspaces and libraries with TopoTopo's knowledge on top, at
http://127.0.0.1:7340 by default. Every folder is a page that mirrors the folder on disk, so you audit a game where its files are.
`TOPOTOPO_WEB_PORT` sets the port for both `topotopo open` and `topotopo web`. With that variable unset, `topotopo web`
also accepts `--port`. If the requested port is occupied when `open` starts the app, it picks a free port, prints the
address it actually opens, and records its port in `web.lock`.

```bash
topotopo workspace add D:/games/my-game
topotopo library add props D:/shared/props
topotopo web
```

`topotopo web --json --port 0` starts a private web session on a free loopback port. Its first stdout line is
`{"url":"http://127.0.0.1:PORT/"}`, and diagnostics go to stderr. JSON sessions stay up until stdin closes or the
web app receives a stop request. They use `--port` directly (a free port by default) and stay independent of
the shared `web.lock` used by `topotopo open`.

`topotopo open <file.topo | file.topows | folder>` finds your web app (a small lock file, `web.lock`, in `~/.topotopo`),
starts one unseen when none runs, lists the package or workspace for that run when the config does not (the config
is not changed), and opens your browser at the editor for a `.topo` file or at the page for a workspace file or folder. With no
path it opens the home page; `topotopo open --stop` asks the web app it started to stop (running bakes finish, editors end) and waits for it; a web app from another version of TopoTopo is used as it is, and its pages say at the top that TopoTopo has changed since it started, with a button that stops it. A web app that has been asked to stop (a running bake finishes first) is waited for to leave, and another is started. A lock whose port accepts connections but never answers is given up after about 15 seconds. All the waits of `open` share 75 seconds. A package in no workspace or library is listed by itself, nothing around it is read. A folder holding neither file offers **Make it a package**.
A file or folder that cannot open shows an error page and still exits with code 1 and a message on stderr.
`TOPOTOPO_HOME` names the TopoTopo folder instead of `~/.topotopo`; `TOPOTOPO_BROWSER_LOG` names a
file the address is written to instead of opening a browser (scripts and tests).

- **Start screen**: **Recent** (files and folders), then **Your files**, each a card that opens the `.topo` file in
  the editor, then TopoTopo's **Built-in assets**, each a tile that opens it in the editor with its sliders. The header
  has the search, **New**, **Open…** (a `.topo` file, in the editor), **Open folder…**, **Connect** and **Previews**;
  in the desktop app Open… and Open folder… are the system's pickers, in a browser each asks for the path. The search
  finds every file by name, tag and what it uses, and their assets by name, kind and tag.
- **Open folder…** shows every `.topo` file in a folder and its subfolders (not in dot folders, `node_modules`,
  `topotopo-packages`, engine build folders or another file's folder; the first 400) as cards with their pictures,
  their paths from the folder and the files each uses; a card opens the file in the editor, **New file here** makes
  one in the folder. The folder goes in Recent. It needs no `.topows` file.
- **Workspaces, libraries, versions and publishing** are hidden in the app until **Show workspaces, libraries and
  versions** at the end of the start screen turns them on (`"advanced": true` in `~/.topotopo/config.json`, or
  `TOPOTOPO_ADVANCED=1`): then the workspaces and libraries are folded away at the end of the start screen, each a
  card with a few pictures from inside and its counts of packages, folders, files and flags, the cards open package
  pages, and the editor's Uses tab has Check publish. The CLI and the MCP server keep all of them either way.
- **Try mode**: a built-in asset opens in the editor on a copy of its package's newest version
  (`~/.topotopo/try/<id>/`, made again whenever no editor runs on it). A bar says nothing is kept, and **Save as…**
  makes a package of your own from the copy, with your changes and the graph you were on as its default. A try copy is
  never listed, baked or put in Recent.
- **Folder pages** at `/w/<workspace>/<path>/` and `/l/<library>/<path>/` lead with what there is to look at: a card
  per subfolder (with a picture and counts) and the folder's files by type: images to view large, sounds and videos in
  players, models (`.glb`, `.gltf`) in 3D on a click, the rest to open or download. Below one divider come its notes
  and its flags. The same addresses serve the files, read only and with ranges (players seek); SVG and HTML are
  downloads only.
- **Notes**: every `.md` and `.txt` file in a folder is a box on its page: a `README` first, then documents, then
  text files, each in file name order (`01-overview.md` first). A folder of many notes shows 24 as boxes (always those
  with a flag) and lists the rest with its files; a link to one of them opens it on its folder's page. Markdown
  renders (front matter as the note's properties, headings, lists, emphasis, code, quotes, tables, links, images; raw
  HTML stays text). A link shows what it leads to: an image, a sound or video in a player, a model as a 3D view, a
  folder or package as a card titled with the link's words, a YouTube or Vimeo address in its privacy player
  (youtube-nocookie.com, player.vimeo.com, the only outside content the web app loads), a heading (`#usage`,
  `other.md#setup`), anything else as a link. Alone in its paragraph the card, picture or player stands in its place;
  in running text the link stays a link, marked with an icon, and the card, picture or player follows the paragraph.
  Paths are read from the note's folder (`/` from the workspace's root); `res://` from the Godot project, `/Game/`
  from Unreal's `Content/`. A link to a missing file is struck through. A path that leaves the tree, names a drive or
  a network share (`\\host\share`) or passes hidden folders stays text and is never looked up.
- **Packages**: a folder with a `.topo` file shows its package on its page: the baked preview in 3D (the wheel
  scrolls the page until you click into it, or hold Ctrl), description, tags and links, Open in editor and Re-bake;
  its assets (each opens its graph in the editor, with its sliders) and exports; its pictures (attachments, and the images in its folders such as `previews/`);
  its versions, the packages that use it and those it uses; its folders and files. Below the divider: its notes, its
  graphs (each folded to a line), how its preview baked, its flags and the snippets for a board. Previews bake by
  themselves when a package changes. Open **Previews** to see what's being made, what's waiting and what failed.
  **Pause** lets the current preview finish and holds the rest. **Skip** keeps the previous preview until the
  package changes or you press **Re-bake**, which moves its preview to the front of the line. After a failed bake
  the last good preview stays, marked.
  The editor's **Export** dialog writes to `exports/`. To save a copy through your browser, use **Download** next to
  the file field. Warnings from a successful export are folded under the warning count in the success message.
- **Flags**, one line below a page's divider that opens to the list, and counted on the cards of the folders above
  it: a link in a note to a missing file, a preview that did not cook (with why), a package that publishes versions
  and has none or has changes no version holds, an export older than its graph (its recorded source no longer matches
  the graph), published outputs that no package of the workspace uses. Each says what to do. Audits run in the
  background and are made again for the workspace or library that changed; a very large tree is audited in part, and
  its pages say where it stopped.
- **Hidden**: dot folders, `node_modules`, `topotopo-packages/`, a package's `versions/` and `packages/`, the engines'
  caches (`.godot`, `Intermediate`, `Saved`, `DerivedDataCache`, `Binaries`) and the files Godot writes beside yours
  (`*.import`, `*.uid`), also when reached by another name (a link, a Windows short name); Unreal's `.uasset` and
  `.umap` files are one line with a count. An engine project inside a workspace is one card that opens as pages of
  its own, not audited.

Each package keeps a stable address for boards and wikis: `/p/<workspace or library>/<id>` leads to its folder page,
`/p/<…>/<id>/thumb.png` is its thumbnail and `/embed/<…>/<id>` a 3D view to frame. Workspaces and libraries share one
set of names; a library inside a registered workspace shows as the workspace's folder. The web app listens on
127.0.0.1 only and never cooks in its own process.

## Workspaces, packages and libraries

Three words: a **workspace** is a folder tree, one production (a game, an archviz job), with one `<name>.topows` file
at its root (the file's name is the workspace's name); every folder in it with a `.topo` file is a **package**, and the packages of a workspace find each other
by themselves; a **library** is a shared folder of packages registered on this machine (`topotopo library add <name>
<folder>`), which a workspace lists to use it. TopoTopo's built-in library is always there.

The workspace's preferred place is inside the engine's content folder: the Godot project folder or a folder in it,
Unreal's `Content/` or a folder in it. Explorer, the engine and the web app then show one tree, and each package's
`exports/` lies inside the engine project, where the engine imports from. Plain folders group packages (a Godot project
keeps its content in `assets/`):

```text
my-game/                         the Godot project
  project.godot
  my-game.topows                 {"libraries": ["props"], "engine": {"type": "godot", "project": "project.godot"}}
  topotopo-packages/             one copy of each package version the workspace uses
  assets/props/lantern/          a package: lantern.topo, graphs/, inputs/, exports/, attachments/
  assets/levels/yard/            a package that uses studio/rocks from the props library
```

`topotopo workspace init` makes a folder a workspace: it finds the engine project at or above the folder, else one
below it (`--engine godot:<path>|unreal:<path>|none` names it), and says when Unreal will not see the workspace (outside
the project's `Content/` or a plugin's), which packages lie outside an engine project found below it, and which Godot
export presets would ship TopoTopo's files, with the `exclude_filter` entries to add (`*/attachments/*, */graphs/*,
*/inputs/*, *.topo, */exports/*.source.json, */exports/.outputs.json`). `topotopo workspace library add props` lists a
shared library for the workspace (a registered name, or a folder outside the workspace, written as its path from the
workspace); `remove` unlists it. The tools never add a library by themselves.

Where a package finds packages: in a workspace, in the workspace itself, then in the shared libraries its file lists,
in order, then in TopoTopo's built-in library. Outside a workspace, in the library the package is in (read from the
package's own checkout, so its siblings come from the same worktree), then in every other registered library, then in
the built-in library. A name comes from the first place that has it, and the same name in a later place is not used
(`topotopo packages` and search say so). Only the built-in library has the packages named `topotopo/…`. Two folders of
one workspace or library publishing the same name leave that name out until one is renamed, and publishing blocks.

The scan that finds a workspace's packages does not enter a package (a package holds no other), and skips dot folders,
`node_modules`, `topotopo-packages`, Unreal's `Binaries`, `Intermediate`, `Saved`, `DerivedDataCache`,
`__ExternalActors__` and `__ExternalObjects__`, C#'s `bin` and `obj` beside a project file, a folder holding another
engine project, another workspace and a TopoTopo checkout.

**Godot.** Inside a Godot project TopoTopo keeps a `.gdignore` in each package's `versions/`, `packages/` and `inputs/`,
its working folders, so Godot imports none of them; `topotopo check` adds one that is missing. `attachments/`,
`exports/` and `graphs/` stay visible to the engine, until `topotopo godot setup` hides `graphs/`, `assets/` and
`exports/` too for the Godot plugin (see [Godot 4.7](#godot-47)). Files Godot writes beside ours (`*.import`, `*.uid`,
`*.translation`) never count as TopoTopo's: a package publishes the same version with or without them.

**Unreal.** Auto Reimport (Editor Preferences, Loading and Saving) watches `Content/` and imports a new or changed
source file. `topotopo unreal setup` keeps TopoTopo's working folders out of it (see [Unreal Engine 5.8](#unreal-engine-58)):
`graphs/`, `assets/`, `inputs/`, `exports/`, `versions/`, `packages/`, `attachments/`, `.topotopo/` and `topotopo-packages/`.
The `*.uasset` files Unreal writes beside an export never count as TopoTopo's.

## Packages

A package can use the published outputs of other packages by name, as node types: `{"type": "studio/trees/pine"}`, or
`studio/trees` for the package's default output. An output's params are the vars of its graph that its node reads, and
its inputs are that graph's input nodes. A package that publishes versions has its author name it once in its manifest (`"name":
"studio/trees"`); each version is a frozen copy in its `versions/` folder, numbered big.small
by what changed for the packages that use it (a removed or renamed output, param or input, a narrower range or a
removed option makes a big version). A package that uses another keeps a copy of the version it uses, so it cooks the
same on every machine and what it uses never changes by itself: outside a workspace in its own `packages/`, named in
its manifest; in a workspace in the workspace's `topotopo-packages/`, whose `uses` names one version of each package for
the whole workspace, so an update shows the before/after of every place any package uses the updated package and
changes them all. A package that publishes versions keeps its own copies, since they are published with it. Hashes read
text files with LF line ends, so a checkout that turns them into CRLF changes nothing, and `init` writes a
`.gitattributes` that keeps `versions/` and `packages/` byte for byte.

The first build or edit that names a package adds it, once the graph validates; a rejected graph adds and writes
nothing. A graph-file cook adds it too and says so; `--locked` makes it fail instead, for a build machine. `topotopo
remove` drops a package no graph names any more, with the copies nothing else uses. Only a package uses packages:
`topotopo init` (MCP: `workspace {action: "init"}`) makes a folder one, and the MCP server makes its folder one when it
starts if the folder is in no package and holds nothing but `graphs/`, `assets/`, `exports/` and `inputs/`, or nothing
at all. A package's own graphs name its other outputs the same way, a house of the package's walls: they resolve to the
same version, with no entry in `uses`, and outputs that name each other in a loop are refused. To tune a package while
looking at one that uses it, `--follow studio/trees` (or the MCP `workspace` tool's `follow`) uses the package's
working folder for one session. Exports record the package versions they used. TopoTopo's built-in packages are used,
copied and locked like any other (a newer version in a TopoTopo release shows as an update).

**Files used by path.** Your own `.topo` files use each other by path, live, with no versions and no copies:
`topotopo use ../houses/houses.topo` (in the editor: **Add asset from file…** in the Packages tab, which offers the
files beside this one) writes `"files": {"houses": "../houses"}` into the manifest, and the graphs name that file's
assets `file/houses/<asset>` (`file/houses` for its default). Each node is a placed copy with its own params; a param
it does not set follows the other file, so saving that file changes every copy that left it alone, and every open
editor that uses it cooks again. A used file's own files are read from its folder; a file that uses itself through
others is refused. `topotopo remove file/houses` stops using one once no graph names it. A package that publishes
versions cannot use files by path.

An export target is a path inside the package's `exports/` folder (`"export": {"format": "glb", "path":
"props/crate.glb"}`); with the workspace inside the engine project, the engine imports it from there.

Every published output says what it is. Publishing cooks it as a package that uses this one would, in the package's
own scope, and records its kind (`mesh`, `instances`, `points`, `curves`, `terrain`, `textures`, `material`, `volume`, or
`scene` for several of these), its tags and its description, from the graph's `outputs`: `{"pine": {"node": "out", "kind":
"mesh", "tags": ["conifer", "low-poly"], "description": "…"}}`. A `kind` written there is checked: publishing refuses
an output of another kind, or one that cooks to nothing, and build and the viewer warn before that. An output of
another kind than before makes the version big; tags and descriptions are small changes. A `material` output holds
materials and their maps with no geometry (texture nodes into `texture_to_material` with no mesh); another package puts
it on its meshes through the `material` node's second input, and publishing records each map's size (help topic
`materials`). Publishing checks the
outputs' declarations first and stops there when one is wrong, says each problem once, and names a version number only
for what would publish. `topotopo publish --dry-run` (MCP: `publish {dry_run: true}`) runs every check and says the
version number it would get, its changes, blocks and warnings, writing nothing. `topotopo search conifer --kind mesh`
(MCP: `workspace {action: "search"}`) finds outputs in the places the package looks in and TopoTopo's built-in library,
and in a workspace also in the registered libraries it does not list, saying the `workspace library add` that lists one.

`topotopo outdated` lists the packages a package uses that have newer versions, with their notes, and the update to run
for each. `topotopo update studio/trees` shows a before/after first: every place the package uses the updated package, cooked
with the version in use and the new one, what changed and the notes in between, without writing anything (a big
version is named with `--to`, and the before/after says what the package's graphs must change: params it no longer
has, values its narrower range clamps, options it dropped). It ends with the command that applies exactly that update,
`--from` the version in use `--to` the new one with `--apply`.

In the live viewer (`topotopo edit levels/forest`, or `topotopo view` on a graph in a package) the **Packages** tab
has **Find packages**, a search of the places the package looks in and TopoTopo's built-in packages, and a box per
package in use: its
version and a badge (up to date, update available, live), the nodes that use it (a click shows one), and its outputs,
folded, with the ones in use marked. Where a package has a working folder of its own, **Source: Published 1.1 | Live
folder** shows that folder's unpublished edits for the viewer session, and every save there cooks the scene
again; results and exports that use it are marked as holding unpublished edits. **Update to 1.2…** shows first what
changes in each place the package uses it (a with the version in use, b with the new one, or both overlaid, chosen
over the view) and applies it only when you confirm; a big version whose graphs must change asks once more and gives a
line to copy for your agent. The Scene tree marks the nodes of a package with an update or a live folder. In a
package that publishes versions the tab shows its last version, whether it changed since, and **Check publish**, the dry run.

The commands (a folder named must exist; without one, the current folder's package):

```text
topotopo workspace [folder]
topotopo workspace init [folder] [--name n] [--engine godot:<path>|unreal:<path>|none] [--library <name or folder>] [--follow | --no-follow]
topotopo workspace library add|remove <name or folder> [--workspace <folder>]
topotopo workspace add|list [folder]
topotopo init [--example <name>] [folder] [--name owner/name]
topotopo use owner/name [owner/name ...] [folder] [--version 1.1]
topotopo remove owner/name [folder]
topotopo packages [owner/name] [folder]
topotopo publish [folder] --note "..." [--big] [--dry-run]
topotopo search [words] [folder] [--kind k] [--tag t]
topotopo outdated [folder]
topotopo check [folder]
topotopo update owner/name [folder] [--to 1.4] [--render <folder>]
topotopo update owner/name [folder] --from 1.3 --to 1.4 --apply
```

```bash
topotopo workspace init game
topotopo init game/assets/trees --name studio/trees
topotopo publish game/assets/trees --dry-run
topotopo publish game/assets/trees --note "first version"
topotopo workspace library add props --workspace game
topotopo search conifer --kind mesh ./game/levels/forest
topotopo use studio/trees game/levels/forest
topotopo packages game/levels/forest
topotopo outdated game/levels/forest
topotopo update studio/trees game/levels/forest
topotopo update studio/trees game/levels/forest --from 1.0 --to 1.1 --apply
```

`topotopo --help-topic packages` and `--help-topic workspace` (MCP: `help {topic: "packages"}`) have the details.

## TopoTopo's own packages

TopoTopo comes with packages of its own, four packages of ready-made generators in its built-in library
([library/](library)), used by full name like any package's outputs. `topotopo/architecture` has walls with windows
and doors, whole houses, roofs (gable, hip, and straight-skeleton roofs for any footprint), stairs, railings, pillars,
arches, floors, trusses and scaffolds; `topotopo/nature` rocks, cliffs, trees, bushes and logs, and forests, grass and
rock fields that dress a surface; `topotopo/props` barrels, crates, pallets, sandbag walls and pipe runs;
`topotopo/street` roads, lamp posts, bollards, benches, street signs, fences and cables:

```json
{ "nodes": { "stairs": { "type": "topotopo/architecture/stairs", "params": { "steps": 16, "style": "open" } } } }
```

TopoTopo carries them built in, so they work offline and every package finds them without listing a library: the first
graph that names an output copies its package's version into the package's `packages/` and locks it, as for any package,
and a newer version in a TopoTopo release shows as an update (`topotopo outdated`) instead of changing a scene by
itself. A graph outside a package cannot use them: `topotopo init` makes its folder one (the MCP server makes a
folder one that holds nothing but TopoTopo's own folders). Each output documents its typed parameters (`help {nodes: ["topotopo/architecture/stairs"]}`, or
[docs/nodes.md](https://github.com/topotopo-dev/topotopo/blob/main/docs/nodes.md#package-nodes)), puts its pivot at the base (Y up, metres), and tags every piece with
`name` and `material` attributes, so exports split and shade cleanly. Outputs that follow a curve (`railing`, `fence`,
`pipe_run`, `road_strip`) take it as input 0 and those that dress a surface (`scatter_rocks`, `forest_patch`,
`grass_clumps`) take the surface as input 0; without an input they build a default one, which is what the thumbnails
show. A built-in package's pieces build on each other (the house is the package's walls and roof), and its default output
(`topotopo/nature` alone, or `topotopo/nature/lineup`) lines its outputs up. Every output has its kind pinned and tags
a game developer searches by (`conifer`, `modular`, `masonry`, `street-furniture`): `topotopo search --tag
street-furniture`. `assets {action: "fork", name: "topotopo/architecture/stairs"}` copies
an output's graph into the package's assets to edit. [examples/market_street.json](examples/market_street.json) builds a
street with the built-in packages' road, lamp posts, walls and roofs, fence, benches, trees and bushes:

![market street](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/examples/renders/market_street.png)

Help for built-in outputs also shows their bounding box size in metres at the defaults when the output has a bounding box.
`npm run builtin` rewrites the built-in packages' line-ups, sizes, thumbnails and the tables below. `npm run builtin -- --publish nature
--note "..."` publishes a built-in package's next version, numbered as for any package (TopoTopo's own packages are published there
and nowhere else), and `npm test` fails while a built-in package's working folder differs from its newest version.
`node test/builtin.ts` cooks every output at its defaults and at the ends of every numeric range.

<!-- builtin:start (generated by npm run builtin) -->

**topotopo/architecture** 1.0: walls with windows and doors, houses on any footprint, gable, hip and straight-skeleton roofs, stairs and spiral stairs, railings, pillars and arches, brick walls, tiled and hexagonal floors, trusses and scaffolds.

| | | | |
|---|---|---|---|
| <img src="library/architecture/thumbs/arch.png" width="120" alt="topotopo/architecture/arch"><br>`topotopo/architecture/arch` | <img src="library/architecture/thumbs/beam_truss.png" width="120" alt="topotopo/architecture/beam_truss"><br>`topotopo/architecture/beam_truss` | <img src="library/architecture/thumbs/brick_wall.png" width="120" alt="topotopo/architecture/brick_wall"><br>`topotopo/architecture/brick_wall` | <img src="library/architecture/thumbs/door_frame.png" width="120" alt="topotopo/architecture/door_frame"><br>`topotopo/architecture/door_frame` |
| <img src="library/architecture/thumbs/hex_grid_floor.png" width="120" alt="topotopo/architecture/hex_grid_floor"><br>`topotopo/architecture/hex_grid_floor` | <img src="library/architecture/thumbs/house.png" width="120" alt="topotopo/architecture/house"><br>`topotopo/architecture/house` | <img src="library/architecture/thumbs/pillar.png" width="120" alt="topotopo/architecture/pillar"><br>`topotopo/architecture/pillar` | <img src="library/architecture/thumbs/railing.png" width="120" alt="topotopo/architecture/railing"><br>`topotopo/architecture/railing` |
| <img src="library/architecture/thumbs/roof_gable.png" width="120" alt="topotopo/architecture/roof_gable"><br>`topotopo/architecture/roof_gable` | <img src="library/architecture/thumbs/roof_hip.png" width="120" alt="topotopo/architecture/roof_hip"><br>`topotopo/architecture/roof_hip` | <img src="library/architecture/thumbs/roof_skeleton.png" width="120" alt="topotopo/architecture/roof_skeleton"><br>`topotopo/architecture/roof_skeleton` | <img src="library/architecture/thumbs/scaffold.png" width="120" alt="topotopo/architecture/scaffold"><br>`topotopo/architecture/scaffold` |
| <img src="library/architecture/thumbs/spiral_stairs.png" width="120" alt="topotopo/architecture/spiral_stairs"><br>`topotopo/architecture/spiral_stairs` | <img src="library/architecture/thumbs/stairs.png" width="120" alt="topotopo/architecture/stairs"><br>`topotopo/architecture/stairs` | <img src="library/architecture/thumbs/tile_floor.png" width="120" alt="topotopo/architecture/tile_floor"><br>`topotopo/architecture/tile_floor` | <img src="library/architecture/thumbs/wall_segment.png" width="120" alt="topotopo/architecture/wall_segment"><br>`topotopo/architecture/wall_segment` |
| <img src="library/architecture/thumbs/window_frame.png" width="120" alt="topotopo/architecture/window_frame"><br>`topotopo/architecture/window_frame` |  |  |  |

**topotopo/nature** 1.0: rocks and cliff blocks, low-poly trees, bushes and logs, and forests, grass clumps and scattered rocks that dress a surface.

| | | | |
|---|---|---|---|
| <img src="library/nature/thumbs/bush.png" width="120" alt="topotopo/nature/bush"><br>`topotopo/nature/bush` | <img src="library/nature/thumbs/cliff_block.png" width="120" alt="topotopo/nature/cliff_block"><br>`topotopo/nature/cliff_block` | <img src="library/nature/thumbs/forest_patch.png" width="120" alt="topotopo/nature/forest_patch"><br>`topotopo/nature/forest_patch` | <img src="library/nature/thumbs/grass_clumps.png" width="120" alt="topotopo/nature/grass_clumps"><br>`topotopo/nature/grass_clumps` |
| <img src="library/nature/thumbs/log.png" width="120" alt="topotopo/nature/log"><br>`topotopo/nature/log` | <img src="library/nature/thumbs/rock.png" width="120" alt="topotopo/nature/rock"><br>`topotopo/nature/rock` | <img src="library/nature/thumbs/scatter_rocks.png" width="120" alt="topotopo/nature/scatter_rocks"><br>`topotopo/nature/scatter_rocks` | <img src="library/nature/thumbs/tree_lowpoly.png" width="120" alt="topotopo/nature/tree_lowpoly"><br>`topotopo/nature/tree_lowpoly` |

**topotopo/props** 1.0: barrels, crates, pallets, sandbag walls and pipe runs.

| | | | |
|---|---|---|---|
| <img src="library/props/thumbs/barrel.png" width="120" alt="topotopo/props/barrel"><br>`topotopo/props/barrel` | <img src="library/props/thumbs/crate.png" width="120" alt="topotopo/props/crate"><br>`topotopo/props/crate` | <img src="library/props/thumbs/pallet.png" width="120" alt="topotopo/props/pallet"><br>`topotopo/props/pallet` | <img src="library/props/thumbs/pipe_run.png" width="120" alt="topotopo/props/pipe_run"><br>`topotopo/props/pipe_run` |
| <img src="library/props/thumbs/sandbag_wall.png" width="120" alt="topotopo/props/sandbag_wall"><br>`topotopo/props/sandbag_wall` |  |  |  |

**topotopo/street** 1.0: roads with kerbs and sidewalks, lamp posts, bollards, benches, street signs, fences and hanging cables.

| | | | |
|---|---|---|---|
| <img src="library/street/thumbs/bench.png" width="120" alt="topotopo/street/bench"><br>`topotopo/street/bench` | <img src="library/street/thumbs/bollard.png" width="120" alt="topotopo/street/bollard"><br>`topotopo/street/bollard` | <img src="library/street/thumbs/cable.png" width="120" alt="topotopo/street/cable"><br>`topotopo/street/cable` | <img src="library/street/thumbs/fence.png" width="120" alt="topotopo/street/fence"><br>`topotopo/street/fence` |
| <img src="library/street/thumbs/lamp_post.png" width="120" alt="topotopo/street/lamp_post"><br>`topotopo/street/lamp_post` | <img src="library/street/thumbs/road_strip.png" width="120" alt="topotopo/street/road_strip"><br>`topotopo/street/road_strip` | <img src="library/street/thumbs/sign_post.png" width="120" alt="topotopo/street/sign_post"><br>`topotopo/street/sign_post` |  |

<!-- builtin:end -->

## Testing

`npm test` runs these layers in order; each can also run alone.

| layer | command | what it checks |
|---|---|---|
| smoke | `npm run test:smoke [-- filter]` | every node type cooks on its fixture inputs and passes the geometry invariants (`checkGeo`) |
| golden | `npm run test:golden [-- filter]` | every node fixture, every `examples/*.json` graph and every output of TopoTopo's own packages matches its fingerprint in `test/golden/` |
| property | `npm run test:property` | 150 random node chains: no exception escapes the engine, invariants hold, cooks are deterministic, the cache returns the same result after a param is changed and restored; plus a wrangle fuzz (random, malformed and never-ending snippets), hostile `=expr` expressions (escapes and endless loops, pool off and on), hostile code params (`heightfield_layer`, `sdf_expr`, parametric nodes), `sdf_expr` fields that hang only when `sdf_to_mesh`/`sdf_grid` sample them, and thrown values whose message never comes back (wrangle, script; also with a poisoned realm) |
| docs | `npm run test:docs` | `docs/nodes.md` matches the node definitions and `docs/examples.md` the example cards; this README's node table lists every node type |
| examples | `npm run test:examples [-- filter]` | every node type has an `example` (shown by `help` and in `docs/nodes.md`) and it cooks without errors or warnings: a node spec on the node's fixture inputs, a graph as written |
| io | `node test/io.ts` | export → import round trips for every format |
| interop | `npm run test:interop` | glTF (validator), Houdini `.geo`/`.bgeo`, CSV/PCG and points JSON round trips; instance rows and their Unreal transforms, per-instance glTF/USD attributes, packed `.geo`, textures, the Unreal Landscape bundle, `export:demo` |
| uv | `npm run test:uv` | unwrap/flatten/layout: finite uv in 0..1, topology kept, LSCM angle error, no island overlaps (also random island sets in the property test), uniform texel density, texel weights, fit atlas/udim/stack, orient world, long charts cut, thin charts joined, no stretched charts, slivers and merged parts, decimate and lod keeping the uv free of folds, box projection mirroring, inspect uv density and per-tile utilization, GLB round trip, uv view size |
| render | `node test/render.ts` | every render option renders at the expected size; pixel probes for edge overlays, section caps (incl. inside-out), clip, glyphs, labels, legends, shading, the footer line, `view_labels: false`; default output unchanged by the new code paths |
| remesh | `npm run test:remesh` | remesh_isotropic edge lengths, watertightness, Cd continuity, box features, adaptive size, group/boundary/seams, timing; decimate seams, lock_border, points; mesh_repair winding, duplicates, holes, non-manifold split, slivers, self-intersections; lod levels and names |
| quad remesh | `node test/remeshquad.ts` | Rust/WASM quad extraction, provenance, continuous UVs and seams, groups, determinism and pool parity; `node bench/remeshquad.ts` measures the 100k-triangle case |
| mcp | `node test/mcp.ts` | the MCP server end to end over stdio |
| cook | `npm run test:cook` | `cook --for godot` on neutral props: layout, the record, GLBs Godot reads, determinism, incremental cooks, failures, the foreign-file guard, orphans, options, the lock, the cache, the jobs file, `godot setup` and `status`, and the freshness golden values the Godot addon is tested against (`node test/cook.ts --update` rewrites them) |
| arrays | `node test/arrays.ts` | array attributes: storage, merge and builder rules, wrangle `f[]@`/`i[]@`/`s[]@` and helpers, `attrib_array`, JSON, inspect, fingerprints, every node type fed array attributes |
| packed | `node test/packed.ts` | packed prims: model (clone, subsets, merge dedup, builder, bbox), pack/unpack round trips, packed copies equal real copies, transforms, auto-unpack, JSON/GLB/USD, render budget, every node type fed instances |
| heightfield | `node test/heightfield.ts` | heightfields: the volume model, every heightfield node's behaviour (round trips, masks, crops and tiles that match the whole map, erosion determinism and mass conservation, the same erosion settings at three spacings, roads, scattering), the erosion speed target (512² × 100 iterations), png16/r16/mask_png export through the PNG decoder, render/inspect hooks, MCP export |
| pcg | `npm run test:pcg` | scatter v2 (density counts, density attribute and mask ratios, relaxation, exact min_distance, per-prim cap, emitted attributes, prim uv, seeds, legacy defaults), every mask feature and combine mode, attribute_from_map on generated 8/16-bit and RGB PNGs (projections, filters, wrap, file stamp), orient modes against surface normals and copy_to_points, points_along_curve arc spacing, cluster k-means/radius, prune overlap/density/expression/near geometry, copy_to_points variant weights and packed = real copies |
| splines | `npm run test:splines` | Bezier against its closed form, a rational NURBS circle, de Boor = de Casteljau, arc length, closest point, exact Bezier ⇄ NURBS conversions, interpolation and fitting; spline prims through clone/merge/subsets/JSON; auto-conversion and its warning; every spline node's behaviour (fillet arcs, constant 3D offset along a helix, projection onto a plane and a heightfield, monotonic curveu); render and export; every node type fed spline prims |
| cards | `npm run test:cards [-- filter]` | every example graph against its card (`examples/<name>.md`): the card's params and named outputs are the graph's, with its ranges, defaults and kinds; each promise is an `assert` upstream of an output; every output cooks at the defaults to its kind with no warnings, every piece named and with a material, and again across the params' ranges, options and switches ([docs/examples.md](https://github.com/topotopo-dev/topotopo/blob/main/docs/examples.md)); `npm test` runs it without that sweep, CI runs both |
| builtin | `npm run test:builtin [-- filter]` | every output of TopoTopo's own packages, cooked as a package that uses it: typed, documented params; cooks at its defaults (cold cache, under 1 s), at both ends of every numeric range, with every enum option and flipped bool, and on its fixture curve or surface; `name` and `material` on every prim; pivot; promised watertightness; each package's line-up, thumbnails and README table current, and its working folder its newest version; `assets` fork / list / get / delete; the catalog and help |
| textures | `npm run test:textures` | texture nodes and bakes: generators deterministic and tileable (every noise basis repeats at u + 1), blend modes against known values, blur keeps the mean, normal maps (flat = (0.5, 0.5, 1), slope directions, OpenGL/DirectX, resolution-independent strength), AO of a plane white and of a box interior dark, curvature bright on bevels, padding, island ids = xatlas charts, normals and height from a high-res mesh, texture_to_material and ORM packing, glTF embeds PNGs (validator), USD writes files, the textures format, the texture view and texture sampling, merge/clone/JSON, fingerprints, pool on/off identical, 2048² noise timing |
| particles | `npm run test:particles` | the particles node: emission counts and lifetimes, attribute and group carry, determinism, pool on/off bit-identical (noise, fields, mesh and floor collisions, trails), particles never below the floor or a mesh and never inside a closed one, spheres kept pscale off a mesh, trail lengths/curveu/ages, max_particles, max_births (step cap, batched runs = one run), frames = one long run (resume, jump back, substeps, moving emitter), point/heightfield/SDF fields, wind, attraction, analytic Perlin gradients and divergence-free curl noise, 100k particles × 200 steps |
| rbd | `npm run test:rbd` | rbd_settle / rbd_stack: rocks rest on the ground plane, a terrain mesh and a heightfield (exact hulls checked independently: no vertex below the surface or inside another piece beyond 5 mm / 1 cm; reduced hulls within 5 % of a radius), every piece settled and touching something, bit-identical across cooks, engines and pool on/off, input order independent (also coincident pieces of different shapes), packed = unpacked, static `active` = 0 pieces, initial `v`, fallen pieces and `delete_fallen`, the overlap warning, `ground_plane` auto, `max_pieces`, a 12-crate pile that keeps every crate, animate (frame 1, resumed frames, last frame = settled), every collision shape, and the 1,000-piece timing |
| limits | `npm run test:limits` | resource limits: every int param that counts something has a max (absurd counts such as `resample {count: 1e15}` are clamped instead of running the process out of heap; `point_grid` refuses huge products), and the long-running nodes (rbd_settle, rbd_stack, drape, inflate, particles, heightfield_erode, remesh_quad) stop with an error naming them at `engine.simTimeoutMs`, pool off and on (the WASM calls of remesh_quad and the erosion kernels on a pool worker, same bits as on the cooking thread) |
| cloth | `npm run test:cloth` | drape and inflate: pinned cloth hangs without NaN or stretch (with and without tethers), draped cloth rests outside a box and above the floor within the thickness with its rest lengths kept, sharp box corners stay under the cloth, open colliders from both sides, determinism and pool on/off bit-identical, max_points, pins input and pin_snap, the pin attribute, wind, self collision stacking two layers, inflate volume monotonic in pressure, stencil/colouring/chain helpers |
| pool | `npm run test:pool` | worker pool: lazy start, close, transfer round trips, every ported node bit-identical with the pool on and off, concurrent branches and shared in-flight cooks, the lazy switch, kernel errors, crashes and timeouts, the size threshold, the CLI and MCP server exiting; `test:pool` also runs the golden layer with every kernel forced onto the pool. `npm test` passes with `TOPOTOPO_WORKERS=0` and with the default |

Fixtures (source geometry, per-node inputs and params) live in `test/fixtures.ts`; `fixtureGraphFor(type)` builds the
graph every layer uses to cook a node.

**The Godot addon** has its own tests, outside `npm test` because they need Godot:
`GODOT=<the Godot 4.7 editor, on Windows its _console.exe> npm run test:godot` runs the addon in that editor, headless,
with its settings and cache in a temp folder: the GDScript port of the record and freshness against the golden values
of `test/cook.ts`, first and incremental imports, sockets, extracted textures and MultiMesh buffers as the cook wrote
them, an output's own Godot settings surviving recooks, failures, a machine without TopoTopo, published copies, an
export pack, a C# project, the window's flow (background cooks, reimports, the panel) and the demo project. Without
`GODOT` it is skipped.

With the same `GODOT` setting, run `npm run test:godot-generators` to install the store ZIP in a disposable project,
add the examples from the panel, edit and duplicate placements, then save, reopen and check exports. This includes
a stale level test that changes a GLB on disk without reopening its scene.
Build the standalone add-on with `npm run pack:godot -- topotopo-godot.zip` using a new destination file.

**Golden fingerprints.** A fingerprint holds counts, the bbox (rounded to 1e-4), the attribute schema and group names
per class, and hashes of positions (quantised to 1e-5), topology and every attribute (1e-4). They are stable across runs
and tolerant to float noise, and there is one JSON file per node or example, so a change shows up as a readable git
diff. When a change to geometry output is intended:

```bash
npm run test:update            # rewrite test/golden/*.json (removes files for deleted nodes)
npm run test:update -- sweep   # only names containing "sweep"
git diff test/golden           # review what changed, then commit it with the code
```

A failing golden prints each changed field with its old and new value. Nothing depends on the machine: the `text`
node defaults to the bundled `assets/fonts/DejaVuSans.ttf`, so its fingerprint is the same everywhere.

**Property tests and fuzz.** `node test/property.ts --count 1000 --seed 7` explores more graphs; a failure prints
the graph JSON and the `--seed S --only I` flags to reproduce it. `--strict` also fails on node errors that look like
internal JS errors. `node test/fuzz.ts --count 500` runs more wrangle snippets.

**Node reference.** `npm run docs` regenerates [docs/nodes.md](https://github.com/topotopo-dev/topotopo/blob/main/docs/nodes.md) from the `NodeDef`s. Commit it with any
node or param change; `npm test` fails while it is stale.

**Benchmarks.** `npm run bench` times named cooks (scatter, copy, packed copy, unpack, subdivide, boolean, noise,
wrangle, SDF meshing, triangulate, merge, fuse) against targets from the roadmap and prints a Markdown table. `--quick` uses smaller sizes,
`--filter name` selects cases. Results go to `bench/last.json`; `bench/baseline.json` is a reference run (informational,
never failing). Compare with the thread pool off: `TOPOTOPO_WORKERS=0 npm run bench -- --filter noise`.
`node bench/expr.ts` cooks graphs with 1000 `"=expr"` params (cold and cached) to time the expression sandbox.

CI (`.github/workflows/ci.yml`) runs `npm run typecheck`, `npm test`, `npm run build`, `npm run pack:test` and
`npm run site:check` on Linux and Windows (Node 22, plus Node 24 on Linux) for every pull request and every push to
`main`. `test/portability.ts` (part of `npm test`) covers what one platform cannot see: generated files that must not
depend on the locale, exact file-name case, a symlinked checkout and LF line endings.

**Package.** `npm run pack:test` builds and packs the npm tarball, installs it into an empty folder in a temp
directory and uses it from there: the `topotopo` bin (help, cooking an example with a render), the library import and
its types, the built-in library of TopoTopo's own packages (a package's first use copies a built-in package from it), the bundled font,
the worker pool, the WASM kernels and the MCP server over stdio. It takes about a minute and is not part of
`npm test`; run it before a release (see [CONTRIBUTING.md](https://github.com/topotopo-dev/topotopo/blob/main/CONTRIBUTING.md)).

## Layout

`src/core` holds the geometry model and algorithms. `src/graph` holds the node system and cooking engine, and `src/nodes`
the node library. The renderer is in `src/render`, import/export in `src/io`, and the MCP server, tools and docs in
`src/mcp`. `src/viewer` has the live preview, `src/web` the web app (a page per folder of the workspaces and libraries), and `src/host` the Node
host (sandbox, files, fonts).
`dist/` (not in git) is the compiled package: `npm run build` mirrors
`src/` there one to one, so the built-in library, fonts, kernels and worker entry are found relative to either.

## Support

TopoTopo is free and stays free. You can [support the maintainer](https://topotopo.dev/support/)
with a one-time contribution or sponsor monthly through [GitHub Sponsors](https://github.com/sponsors/faxlab).
Contributions fund work on the editor and the free Library. Sponsorship comes with no obligations either way.

For releases and new packs, about once a month, join the [mailing list](https://topotopo.kit.com/54b6b32c3f).
Ask questions, share work in progress and give feedback in [#topotopo on the FaxLab3D Hotline Discord](https://discord.gg/8vj94PA84Q).

## Licence

Apache-2.0 (see [LICENSE](LICENSE)). Third-party components and their licence texts are listed in [NOTICE](NOTICE).
Contributions follow [CONTRIBUTING.md](https://github.com/topotopo-dev/topotopo/blob/main/CONTRIBUTING.md) and the [code of conduct](https://github.com/topotopo-dev/topotopo/blob/main/CODE_OF_CONDUCT.md).
