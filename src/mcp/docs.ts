// LLM-facing documentation: operating guide, topic pages, and generated node references.
import type { GraphSpec, NodeDef, ParamDef } from '../graph/types.ts';
import { CATEGORY_ORDER } from '../graph/registry.ts';
import { PACKAGE_COMMANDS } from '../packages/commands.ts';
import { GODOT_COMMANDS } from '../host/godot-commands.ts';
import { UNREAL_COMMANDS } from '../host/unreal-commands.ts';
import { graphLines } from './graphlines.ts';
import { examplesIndexText } from './examples.ts';
import { recipesText } from './recipes.ts';

export const PUBLIC_LIBRARY_ENABLED = process.env.TOPOTOPO_BENCH !== '1';

const PUBLIC_LIBRARY_GUIDE = `OFFICIAL LIBRARY (the library tool)
Search published editable 3D assets with library {action:"search", query:"park", limit:5}. Search uses the public
Library's local catalogue and the same ranking as the Library website. It does not change the open package or
download projects. Each match has a specific version key, links, why it matched and control names and values.
Filter by tags, category, model, effort or tunable:true. All filters match one edition. A valid cached catalogue
works offline. Use library {action:"refresh"} to check for a new catalogue release.

For tag searches, inspect tagChoices and each result's evidence. With query:"blue wheel", tagMode:"both"
means blue and wheel describe the same version. The wheels themselves may be a different colour. Choose
matchTag:"wheel" to follow just that tag. Use minMatch to broaden or narrow a tag search (1 loose,
2 relevant by default, 3 strong, 4 defining). At 0, even unmatched items can appear. Explicit tags
remain required. For names and more complex queries, use the returned reason.

library {action:"import", key} opens a fresh, verified local copy of that exact version, with its saved values.
The regular build, edit, render and export tools work in it now. An unavailable or damaged download leaves
the current package open.

When asked to build a scene, choose matching versions and call library {action:"assemble", title,
placements:[{id:"bench_left", key, position:[-2,0,0], rotation:[0,0,0], controls:{width:2.1}},
{id:"bench_right", key, position:[2,0,0]}]}. Use the same version key for both benches. The tool opens a new
editable scene. A version is stored once in linked/ and each placement has its own graph node, transform and
vars derived from the asset's actual saved controls. The asset's source values stay in its bundled copy.
Position is in metres (Y up), rotation in degrees, scale is a number or XYZ vector. The reply lists the exact
variable names for later edits: edit {ops:[{op:"vars", vars:{"bench_left__control_width":2.4}}]}.
In Studio these controls appear grouped by placement.

library {action:"save", path:"park.topo"} makes a portable archive including the scene and all its linked copies.
It refuses an existing file. Move or share the archive, and use library {action:"open", path} to open a fresh
editable copy offline. It also opens in Studio. A normal export of the assembled scene gives a mesh or other
geometry format. Local built-in and registered package search stays available via workspace {action:"search"}.`;

const INSTRUCTIONS_BASE = `TopoTopo: a procedural geometry engine (Houdini-SOP style) you drive with JSON node graphs.

WORKFLOW
Start a scene, an asset or a pipeline from the closest complete example: help {topic:"examples"} lists them, each with a card (the request, what goes in, what comes out, what it promises) and today's graph; help {examples:["name"]} gives one to build and adapt.
0. inputs {action:"list"} → the person's own files in the package inputs/ folder (guide curves, sites, zones, blockouts, PNG masks). Building a landscape or scene: look there first and build on them (help topic "inputs").
1. catalog → see node types (100+, Houdini names work as aliases: copytopoints, attribwrangle, polyextrude, mountain…) and TopoTopo's own packages, ready-made generators by full name (topotopo/architecture/house, topotopo/nature/tree_lowpoly, topotopo/street/road_strip …).
2. help {nodes:[...]} for exact params before using unfamiliar nodes; help {topic:"wrangle"|"graph"|"recipes"…} for concepts.
   For a .topo the person can drag into Godot and edit per placement, read help {topic:"generators"} before building.
3. build {graph} the WHOLE network in one call (dry_run:true validates without cooking). Every response reports errors per node with did-you-mean hints.
4. render to SEE it (quad view: persp/front/right/top; backfaces are tinted blue = flipped normals; views "quad_uv" + checker:true for UVs; overlays for specific questions: wireframe "hard"/"boundary", views "section", glyphs "N", label_groups, shading "matcap", see help topic "render"). inspect for numbers (bbox, attributes, watertightness).
5. edit {ops} for incremental changes (set params, insert nodes, rewire) — only downstream nodes re-cook.
6. export to glb/gltf (materials, textures, meshopt), geo (Houdini), csv (Unreal PCG points / instance rows), points.json, usda, obj/ply/stl/json for Unreal, Blender, Houdini; unreal_landscape = a whole terrain scene for Unreal. Every export records its source (graph, vars, seeds, frame, version) so it can be made again (help topic "export").
7. verify: assert nodes guard invariants in the graph (watertight, counts, bbox, expr, heightfields, images); explain {graph} reads a result in words; diff {a, b} shows what an edit changed. See help topic "verify".
OUTPUTS: publish intended deliverables in graph.outputs: {"rotor":{"node":"rotor_final","label":"Rotor"}}. The default graph.output stays unchanged. The viewer lists every graph and named result, its generated textures and image layers; clicking a result isolates it. Each card says what the result is (mesh, instances, points, curves, terrain, textures, material, volume or scene; its size) and offers the formats that write it: Download (the export as a file, or a zip with its sidecars) and Export (writes to its target). Write export target paths relative to the package's exports/ folder. Use "path": "lamp.glb" for exports/lamp.glb and leave off the "exports/" prefix. Rendered images and exports are saved and visible too. Use descriptive names; keep intermediate work in the node outliner. Rename/remove edits maintain published references. In a package that publishes versions, give each output "tags" (["conifer", "low-poly"]: search finds outputs by them) and a "description" (else its graph's is recorded); "kind" (mesh, instances, points, curves, terrain, textures, material, volume, scene; a mesh with scene_null sockets is a mesh; materials alone are a material) pins what it must cook to: build warns and publishing blocks when it does not.
INSTANCING: copy_to_points {pack:true} / pack make packed instances (millions stay cheap; glb, usda and geo export them as instances, csv/points.json as one row per instance). See help topic "instancing".
PCG: mask → scatter {density_mask} → orient → prune → copy_to_points {pack, variants, variant_weights}; points_along_curve, cluster, attribute_from_map. See help topic "pcg".
CURVES: bezier / nurbs make spline prims (CVs + order, exact everywhere); convert_curve, resample, fillet_curve, offset_curve_3d, project_curve (roads on terrain), spline_fit, curve_attribs (curveu, frames, ramps). NURBS surfaces (grid type nurbs, loft output surface) are exact smooth surfaces that nodes convert when they need polygons, with convert_curve to choose the resolution and trim_surface to cut openings from closed outlines. SMOOTH BODIES (hulls, shells, product and vehicle bodies) from a drawing: blueprint (sheet → outline curves at scale) → loft output surface (sections, optional rails) → trim_surface (openings) → surface_to_mesh (quad game mesh with bands round openings); recipe "smooth_body_from_a_drawing". See help topic "curves".
FLOWING FORMS: cars, bikes, boats, products, shells: draw the long feature lines along the body and let lines_plan build the quad cage (it fits it so the smoothed surface passes through the lines), then subdivide; creases for character lines, groups for openings; judge the surface with render shading "zebra" (smooth bands = smooth surface) and "matcap" with grey. Do not build smooth bodies from boxes and bevels. See help topic "recipes" (Flowing body from lines).
CLOTH: drape {steps} simulates a mesh as cloth over a collider (input 1) and the floor, from pins (pin_group / input 2) and in wind; inflate {pressure} puffs a closed mesh into a cushion or balloon. See help topic "cloth".

CONVENTIONS: Y-up, metres, angles in degrees (wrangle trig uses radians), turning right-handed (counter-clockwise seen from the + end of the axis); transform rotate turns about world X, then Y, then Z. An asset faces +Z (its front looks towards +Z, as in glTF and Houdini; its right side is +X): the front view looks at it from +Z, back from −Z. Houdini attribute names (P N Cd uv pscale orient up scale width name class piece). Polygons are closed prims, polylines are open prims.
GRAPH: {"nodes": {"name": {"type": "...", "in": ["upstream", ...], "params": {...}}}, "output": "name", "vars": {"k": 1}}. Params accept "=expr" using vars by their bare name (e.g. "=height*0.5"), time (frame, time) and other nodes (npoints('pts'), bbox('base').size.y, ch('box1/size')). Code (wrangle, script, sdf_expr, heightfield_layer, parametric, group and assert expressions) reads vars the same way: height, not vars.height.
HUMANS TUNE VARS: declare "params" for the 3–8 vars a person would tune ({"k": {type, desc, min, max, options, label, step, group}}); the live viewer (preview) shows them as sliders and menus, under a heading per "group". Every declared param needs a "desc" (what it does and its unit: the control's hover text; without one the build warns). People change vars at any time, so read the graph (graphs {action:"get"}) before assuming a var's value. See help topic "graph".
TIME: build/edit/render/inspect/export take "frame" (default 1). solver = per-frame feedback (growth, accumulation). See help topic "time".
PARTICLES: particles(emitter points, collision mesh, field) = Houdini POPs in one node: emission, gravity/drag/wind, curl noise, fields, floor and mesh collisions, trails as polylines; steps with the frame. See help topic "particles".
ESCAPE HATCHES: wrangle (per-element JS with @P/@Cd syntax), script (whole-geometry JS with the engine library, help topic "script"), sdf_expr (signed distance functions). If a node is missing, write it with these.
TERRAIN: heightfield → heightfield_noise → heightfield_erode → masks / heightfield_path → heightfield_scatter + copy_to_points, heightfield_to_mesh; heightfield_crop works on one tile of a big map; export png16 for an Unreal Landscape, or unreal_landscape for the landscape + layers + instances bundle. See help topic "heightfield".
PHYSICS: rbd_settle drops pieces (packed instances) onto a terrain/container/ground until they rest, so scattered rocks and props sit in contact; rbd_stack drops them one at a time into piles. See help topic "rbd".
WORKSPACE, PACKAGE, LIBRARY: a package is a folder of graphs and the models they make, marked by one <id>.topo file; every tool works in the open package. A workspace is a folder tree with one <name>.topows file at its root (the file's name is the workspace's name), best inside the engine's content folder (the Godot project, Unreal's Content/): every folder in it with a .topo file is a package, its packages find each other by themselves, use the shared libraries its file lists and share one copy of each package version, and their exports stay in each package's exports/, where the engine imports them. A library is a registered folder of packages, shared across workspaces; outside a workspace a package finds packages in every registered library. The web app (topotopo web) shows the workspaces and libraries (the person's board links to them), and TopoTopo ships one library built in. The workspace tool works on all three: workspace {action:"list"} finds a package, {action:"open"} makes it the folder every tool works in, {action:"create"} starts one, {action:"show"} says what the open package's workspace holds, {action:"check"} cooks what it relies on and lists what broke (after a TopoTopo update). See help topic "workspace".
PACKAGES: a package uses the published outputs of other packages as node types, {"type": "owner/name/output"} (help {nodes:[...]} gives their params and version); a build that names one adds it to the package once the graph validates. TopoTopo's own packages are four packages built into TopoTopo, used the same way: topotopo/architecture (walls, windows, doors, houses, roofs, stairs, railings, floors), topotopo/nature (rocks, cliffs, trees, bushes, logs, forests, grass), topotopo/props (barrels, crates, pallets, sandbags, pipes) and topotopo/street (roads, lamp posts, bollards, benches, signs, fences, cables), e.g. {"type": "topotopo/nature/rock", "params": {"size": 2}}. Only a package's graphs use packages: when the server starts it makes its folder a package if the folder holds nothing but a package's own folders (its first reply says so), and workspace {action:"init"} makes any other folder one when the person says so. workspace {action:"packages"} lists them, {action:"search", query?, kind?, tag?} finds outputs in the places the package looks in ("a conifer", every terrain) and says whether the package can use each, {action:"libraries", add} lists a shared library the person names for the workspace, {action:"publish", dry_run:true} says what publishing would do (show it to the person; publish {note} only when they say so), {action:"outdated"} lists newer versions, {action:"update", package} shows the before/after of an update, which you apply (from, to, apply:true) only when the person says so. See help topic "packages".`;
export const INSTRUCTIONS = INSTRUCTIONS_BASE + (PUBLIC_LIBRARY_ENABLED
  ? '\nOFFICIAL LIBRARY: library {action:"search", query:"park"} finds published editable 3D assets, with local cached search offline. import {key} opens an exact version. assemble {title, placements} opens a new editable scene with independent placement controls. Use the library tool when asked to find existing assets or build a scene from them. See help topic "library".'
  : '');

/**
 * The complete example of help topic "inputs": guides.glb's path.* curves cut roads into a heightfield and its zone.*
 * areas mask a tree scatter; the vars a person tunes are exposed as params. test/mcp.ts cooks it on a real guides.glb.
 */
export const INPUTS_EXAMPLE: GraphSpec = {
  nodes: {
    guides: { type: 'file', params: { path: 'inputs/guides.glb' } },
    roles: { type: 'wrangle', in: ['guides'], params: { run_over: 'prims', code: "s@role = s@role || @name.split('.')[0].toLowerCase();" } },
    paths: { type: 'delete', in: ['roles'], params: { group: '@role=path', keep: true } },
    zones: { type: 'delete', in: ['roles'], params: { group: '@role=zone', keep: true } },
    areas: { type: 'ends', in: ['zones'], params: { mode: 'close' } },
    ground: { type: 'heightfield', params: { size: '=extent', resolution: 1 } },
    hills: { type: 'heightfield_noise', in: ['ground'], params: { amplitude: '=relief', element_size: 60 } },
    road: { type: 'heightfield_path', in: ['hills', 'paths'], params: { width: '=road_width' } },
    zone_mask: { type: 'heightfield_mask_by_object', in: ['road', 'areas'], params: { by: 'footprint', distance: 0, falloff: 3 } },
    off_road: { type: 'heightfield_layer', in: ['zone_mask'], params: { layer: 'mask', expression: 'mask * (1 - path)' } },
    spots: { type: 'heightfield_scatter', in: ['off_road'], params: { density: '=tree_density', align: 'upright', seed: 3 } },
    tree: { type: 'topotopo/nature/tree_lowpoly', params: { height: 7 } },
    trees: { type: 'copy_to_points', in: ['tree', 'spots'], params: { pack: true } },
    land: { type: 'heightfield_to_mesh', in: ['off_road'], params: { color: 'terrain' } },
    out: { type: 'merge', in: ['land', 'trees'] },
  },
  output: 'out',
  vars: { extent: 200, relief: 6, road_width: 5, tree_density: 0.02 },
  params: {
    relief: { type: 'float', min: 0, max: 30, step: 0.5, label: 'Hill height (m)', desc: 'terrain relief in metres' },
    road_width: { type: 'float', min: 2, max: 12, label: 'Road width (m)', desc: 'flat width of the roads drawn as path.*' },
    tree_density: { type: 'float', min: 0, max: 0.1, step: 0.005, label: 'Trees per m²', desc: 'tree density inside the zone.* areas' },
  },
};

export { graphLines };

export const TOPICS: Record<string, string> = {
  ...(PUBLIC_LIBRARY_ENABLED ? { library: PUBLIC_LIBRARY_GUIDE } : {}),
  workspace: `WORKSPACE, PACKAGE, LIBRARY (the three words, and the workspace tool)
- A WORKSPACE is a folder tree: one production, a game, an archviz job, with one <name>.topows file at its root. Its
  best place is inside the engine's content folder (Godot: the project folder or a folder in it; Unreal: Content/ or a
  folder in it), so Explorer, the engine and the web app show one tree and the engine imports each package's exports/.
- A PACKAGE is a folder of graphs and the models they make, marked by one <id>.topo file, its manifest (the file's
  name is the package id). Every folder of a workspace with a .topo file is a package of it, and the packages of a
  workspace find each other by themselves. Every tool works in one package, the open package; only a package's graphs
  use other packages. A package that publishes versions is used by other packages by name (help topic "packages").
- A LIBRARY is a folder of packages registered on this machine by name (\`topotopo library add <name> <folder>\`, kept
  in ~/.topotopo/config.json), shared across workspaces: a workspace lists the libraries it uses. TopoTopo's built-in
  library, "topotopo", is always there. Workspaces and libraries share one set of names.
The workspace tool works on all three; its actions that use or publish packages are in help topic "packages".

A PACKAGE'S FOLDER
  props/lantern/lantern.topo   {title, description, tags, graph:"main", bake:{graph?, node?, frame?}, links:[{label, url}],
                                name?:"owner/name", uses}
  props/lantern/graphs/ assets/ inputs/ exports/  graphs, saved assets, the person's input files, exports
  props/lantern/attachments/    concept art, references, source files (shown on the package's page)
  props/lantern/.web/           thumb.png, preview.glb, bake.json: derived, never edit
A folder holds one package at most (two .topo files in a folder are an error), and a package holds no other package.
Plain folders group packages: props/, levels/, a Godot project's assets/.

WORKING IN A PACKAGE
- workspace {action:"list", query?, tag?} → find one in the registered libraries and workspaces (and the open
  package's workspace); workspace {action:"get", library, id, thumbnail:true} → what it holds ("library": a library's
  or a workspace's name).
- workspace {action:"open", library, id} (or {path}) → every tool (build, edit, render, export, inputs, assets,
  preview) now works in that folder. Build the package's model into graph "main" (or the manifest's "graph").
- workspace {action:"create", library, path:"props/barrel", title, tags, links} → a new package in a library or a
  workspace, opened.
- workspace {action:"init"} → the server's folder becomes a package where it is none (<id>.topo in its folder), when
  the person wants its graphs to use packages. When the server starts it makes its folder, named or not, a package
  if the folder is in no package and holds nothing but what TopoTopo makes itself (graphs/, assets/, exports/,
  inputs/), or nothing at all; a folder with anything else in it (a repository, the person's own files) stays as it is
  until the person says so.
- workspace {action:"set", tags, links, description, bake:{frame: 48}} → edit the manifest (bake.frame for
  simulations that settle after frame 1; bake.node to show one part).
- workspace {action:"bake"} → render the previews now and see the thumbnail.
Put reference images the person gives you in attachments/, guide files in inputs/. Links in "links" point back to the
board or concept pages, so the package page and the board link both ways. To find a ready-made output ("a conifer",
every terrain): workspace {action:"search", query?, kind?, tag?}.

WORKSPACES: <name>.topows at the workspace's root, one per folder; the file's name is the workspace's name (my-game.topows), as a package's .topo file names the package:
  {"libraries": ["props", "../shared/materials"],
   "engine": {"type": "godot", "project": "../project.godot"}, "follow": false, "uses": {"topotopo/props": "1.1"}}
Paths are written from the workspace's folder. The person makes one: CLI topotopo workspace init <folder>
[--engine godot:<path>|unreal:<path>|none] [--library <name or folder>] [--follow]; MCP workspace
{action:"init_workspace", path, ...} when the person says so. workspace {action:"show"} (CLI: topotopo workspace)
says what the open package's workspace holds: its packages as the scan finds them.
- THE SCAN: every folder below the root with exactly one .topo file is a package; the scan does not enter a package.
  It skips dot folders, node_modules, topotopo-packages, Unreal's Binaries, Intermediate, Saved, DerivedDataCache,
  __ExternalActors__ and __ExternalObjects__, C#'s bin and obj beside a .csproj or .sln, a folder holding another
  engine project than the workspace's own, another workspace (listed, not scanned) and a TopoTopo checkout; it goes 16
  folders deep and says which folder it cut off there.
- WHERE A PACKAGE LOOKS: in a workspace, the workspace itself, then the shared libraries its file lists, in order, then
  TopoTopo's built-in library. Outside a workspace: the library the package is in (a registered library's root or a
  library.json above it, read from the package's own checkout), then every other registered library, then the built-in
  library. A name comes from the first place that has it; the same name in a later place is not used (packages and
  search say "also in …, not used"). Only the built-in library has the packages named "topotopo/…". Two folders of one
  place publishing the same name leave the name out (said, naming both), and publishing blocks while they do. A library
  listed by the workspace that lies inside it, or holds it, is a problem: its packages are found by themselves.
- SHARED LIBRARIES: "libraries" holds registered names and paths to folders outside the workspace. The person lists
  one: CLI topotopo workspace library add|remove <name or folder> [--workspace <folder>]; MCP workspace
  {action:"libraries", add:"props"} (a relative path is read from the server's folder), only when the person names it.
  {action:"libraries"} alone says what the workspace lists. Registering a library is the person's own act.
- ONE COPY PER WORKSPACE: the packages inside share one copy of each package version, in topotopo-packages/ beside the
  file, whose "uses" names one version of each package for the whole workspace. A first use in any package adds it
  there; Update compares every place any package of the workspace uses the updated package, and applying changes them
  all. A package that publishes versions keeps its own uses and copies (they are published with it). workspace init
  moves the copies of the packages inside that kept their own.
- FOLLOWING: "follow": true shows the workspace's own packages live from their working folders, for looking (the
  viewer, renders, inspect); exports and publishing use the published versions (but an export told to follow one,
  help topic "packages", FOLLOWING), and an export made while following says which it used.
- THE ENGINE: "engine" names the engine project ({"type", "project"}, the path written from the workspace and leading
  upward when the workspace is inside it) or "none" (kept). workspace init finds it: the nearest at or above the
  folder, else one below. It says when Unreal will not see the workspace (outside the project's Content/ or a plugin's),
  which packages lie outside a project found below (their exports are not imported), and which Godot export presets
  would ship TopoTopo's files, with the exclude_filter entries to add. An export lands in its package's exports/, which
  the engine imports where the workspace is inside it. Inside a Godot project TopoTopo keeps a .gdignore in each
  package's versions/, packages/ and inputs/ (its working folders, not game content); files engines write beside ours
  (*.import, *.uid, *.uasset …) never count as TopoTopo's.
- CHECK: workspace {action:"check"} (CLI: topotopo check) cooks the newest version of the workspace's packages that
  publish, every graph of the others and the newest versions in the shared libraries it lists, and lists what broke
  and why; it changes nothing but missing .gdignore files. Run it after a TopoTopo update.

LIBRARIES AND THE WEB APP: a library holds packages in folders below it; the parent folders ("props") are a package's
collection, and an id is unique in its library or workspace. The web app (\`topotopo web\`, http://127.0.0.1:7340 by default)
mirrors the folders of the registered workspaces (CLI: topotopo workspace add <folder>) and libraries.
\`topotopo open <file.topo|file.topows|folder>\` starts the web app when needed and opens the path in the browser.
The web app started by open stops after two minutes with no open pages or running editors, once any running bake finishes.
A web app started with \`topotopo web\` keeps running until you stop it.
The home page has New package. Opening a plain folder offers Make it a package. Both open the new package in the editor.
File and folder errors show in the browser, and open still exits with code 1 and a message on stderr.
TOPOTOPO_WEB_PORT sets the web app's port for open and web. TOPOTOPO_PORT sets the editor's port.
If the requested port is occupied when open starts the app, it prints the actual address and records its port in web.lock.
The front page
shows each as a card (TopoTopo's built-in library last) and searches every package and output; every folder is a page
(/w/<workspace>/<path>/, /l/<library>/<path>/) that leads with what a person looks at: its package when it holds a
.topo file (preview, outputs with their kinds and tags, exports, pictures, versions, the packages that use it and those
it uses), its subfolders and its files by type (images, sounds and videos in players, models in 3D); below a divider
its notes, a package's graphs and bake, and its flags. Notes: every .md and .txt
file of a folder is a box on its page, in file name order; markdown renders, and a link shows what it leads to (an
image inline, a sound or video in a player, a .glb in 3D, a folder as a card, a YouTube or Vimeo address in its
player), relative to the note's folder, res:// from the Godot project, /Game/ from Unreal's Content/; a link to a
missing file is a flag. The other flags: a preview that did not cook, a package with no version or with changes no
version holds, an export its graph would now make differently, published outputs no package of the workspace uses. Each package keeps
a stable address (/p/<library or workspace>/<id>, leading to its folder page), a thumbnail (…/thumb.png) and an iframe
embed (/embed/<library or workspace>/<id>) that the person's board pastes. It bakes the previews by itself after
graphs, assets or inputs change, from the graph named in "graph" (or "bake": another graph, a node, a frame);
an asset on a package's page opens its graph in the editor. TopoTopo's own packages show the thumbnails they keep of
their outputs and open in the editor on a try copy (~/.topotopo/try/<id>/, nothing kept) whose Save as makes a package
of your own with the graph shown as its default. The app shows the person .topo files and folders: Open folder… lists
every .topo file in a folder with pictures, and a file's card opens its editor. It hides workspaces, libraries,
versions and publishing unless "advanced": true is in ~/.topotopo/config.json; the tools here keep all of them, so
talk to the person about files and folders.`,
  graph: `GRAPH FORMAT
{
  "nodes": {
    "ground": {"type": "grid", "params": {"size": [10, 10], "divisions": [20, 20]}},
    "pts":    {"type": "scatter", "in": ["ground"], "params": {"count": "=rock_count", "seed": 1}},
    "rock":   {"type": "sphere", "params": {"type": "ico", "level": 2, "radius": 0.2}},
    "rocks":  {"type": "copy_to_points", "in": ["rock", "pts"]},
    "out":    {"type": "merge", "in": ["ground", "rocks"]}
  },
  "output": "out",
  "vars": {"rock_count": 200},
  "params": {"rock_count": {"type": "int", "min": 0, "max": 2000, "label": "Rocks", "desc": "number of rocks", "group": "Scatter"}}
}
- "vars": graph constants that "=expr" params and code read by their bare name ("=rock_count * 2", @P.y += height).
  Name them so code can: letters, digits and _, and not a JavaScript keyword (class, default …), a helper (noise,
  rand, length, detail …), a built-in (Math, Number, JSON …), the time (frame, time, fps, timeInc) or a wrangle name
  (ptnum, Frame …); the build says when a name is taken. "params": one entry per var a person would tune (3–8 of them):
  {type (float int bool string enum), desc, min, max, options (enum: strings or numbers; the var holds the option,
  so [4, 8, 16] gives numbers), label (control name), step (slider step), group (a heading)}.
  The live viewer (preview) renders them as controls: sliders for numbers with a range, menus for options, checkboxes
  for bools. They are also the parameters when the graph is saved as an asset.
  desc: what the param does and its unit ("gap between cliffs, metres"): the control's hover text. Every declared
  param needs one; a param without a desc is a build and cook warning. label: the control's name, short; it may carry
  the unit ("Gap between cliffs (m)"; a long one wraps to two lines). group: the heading the Controls list the param
  under ("group": "Scatter"): a heading a person can close, the groups in the order of their first param, params
  without a group above them. The viewer lists undeclared vars apart, closed under "other vars".
  min/max are the slider's range, not a limit on the person: a value typed past them is kept (the slider widens to it;
  ↺ brings back the declared value and range), and a refresh keeps it. They do limit a caller: a graph that uses this
  one as an asset or package output has a value outside them clamped (below), except the graph's own value.
- For editable placements in Godot, expose vars through meta.generator on the entry graph.
  See help topic "generators" for a working graph with a spline and a replaceable mesh.
- People change vars at any time (the viewer's controls edit the stored graph): read it with graphs {action:"get"}
  before assuming a var's value, and edit {op:"vars"} rather than rebuilding to change one. When a person asks to
  keep a value, keep it.
- Command line: --var name=value sets a var for one run without editing the file (repeat it; numbers, true/false and
  JSON values are parsed, other text is a string; an unknown name lists the graph's vars), and --output <id> renders,
  exports and inspects a named output instead of the default: topotopo terrain.json --output land --var relief=8
  --render r.png --export land.glb. Exports record the vars they were made with (help topic "export", SOURCE).
  Several outputs in one run (the graph and the maps they share load and cook once): repeat --output, each taking the
  options after it up to the next one; options before the first apply to all: topotopo kit.json --scale 100
  --output wall --export wall.glb --output gate --export gate.glb --render gate.png
- The viewer shows each cook as it runs (the node, the time) and has a Stop button: a cook a person stopped fails with
  "cook stopped" at the node it stopped at. That is their decision, not an error to retry: ask before cooking it again.
- "in": ordered input list (null = unconnected), a single name, or {"inputName": node} (names from help).
- Expressions work inside JSON arrays and object values. This cage reads its top line, panel limits and crease from vars.
  {"vars":{"h":0.2,"body_length":2},"nodes":{"cage":{"type":"lines_plan","params":{
    "lines":{"bottom":[[0,-0.2,-1],[0,-0.2,1]],"belt":[[0.3,0,-1],[0.3,0,1]],"top":[[0,"=h",-1],[0,"=h*0.5",1]]},
    "ends":"open","groups":{"panel":{"between":["belt","top"],"from":"=-body_length/4","to":"=body_length/4"}},
    "creases":{"top":[[-1,"=h*5"],[1,"=h*5"]]}
  }}},"output":"cage"}
- Output node: "output" (a node's name; for a published output write its node, outputs.<name>.node), else a node
  named out/OUT, else the last unconnected node.
- Optional "outputs": {"rotor":{"node":"rotor_final","label":"Rotor"}} publishes additional deliverables beside
  the default. Publish complete assets and useful separate parts; the viewer isolates each on click and lists
  its textures/layers. In a package that publishes versions they are its outputs; "publish": false keeps one (a viewer-only
  preview) out of the package, "tags" and "description" say what it is to search, and "kind" pins what it cooks to
  (help topic "packages"). Rename/remove edits maintain references. The latest render of each graph node is saved as
  exports/renders/<graph>-<node>.png (each render overwrites it) unless save_to is supplied. Render and build replies
  end with the absolute path they saved. Explicit render/export destinations are registered in the viewer too.
- Optional "export" (on the graph for the default output, or on an entry of "outputs") is where that output
  exports: a format ("glb" → exports/<graph or output id>.glb) or {"path":"parts/a.obj","up_axis":"z"}
  (the export tool's options). The target infers the format from an unambiguous extension. Set "format" for .png,
  .json and paths without a supported extension. Write paths relative to the package's exports/ folder.
  Use "path": "lamp.glb" for exports/lamp.glb and leave off the "exports/" prefix. TopoTopo drops that prefix with a
  warning. The old "engine:" prefix is gone: a path with it is refused. In a workspace inside an engine project, the engine imports from
  the package's exports/ folder. The person's Export buttons in the viewer, export {output} / export {all:true} and the CLI's --export-all write these
  targets; set one with edit {op:"export", output?, export}.
  The CLI's --export-all also exports published outputs without a target when the editor offers a fitting format.
  The viewer's Download buttons need no target: they offer the formats that fit the output (a heightfield: png16,
  r16, mask_png, unreal_landscape; a mesh: glb, gltf, usda, obj …) and hand the person the files, with their record.
  The Export dialog also offers Download to save a copy through the browser. A successful export names what it wrote
  and folds any warnings under their count.
- Node names: letters, digits, _ . -  Node types & params are case/underscore-insensitive and accept Houdini-style aliases.
  CLI --help-node accepts node aliases. CLI graph-file cooks and refresh accept a leading UTF-8 BOM in graph JSON.
- "bypass": true passes input 0 through. "note": free text. "ui": {x,y} reserved for the future GUI.
- A value outside a param's range (help gives min/max; a package output's "params" declarations) is clamped with a
  warning. "strict": true on the graph makes it the node's error instead, for every node of the graph; "strict" on a
  node (true or false) overrides the graph's for that node. Use it where a clamp would hide a mistake (an asset whose
  range is narrower than the values its caller passes). Nested graphs (loop bodies, assets, package outputs) follow
  their own "strict"; dry_run reports the same errors.
- Vectors: a single number broadcasts ("size": 2 → [2,2,2]). Colours accept [r,g,b], "#ff8800" or names.
- build mode "merge" upserts nodes into the existing graph; edit ops: set, add, remove (auto-rewires), connect, rename, output, vars, bypass, replace, insert (after a node, rewiring its consumers).
- REGENERATING a graph a person works on: build mode "refresh" (or "topotopo refresh graph.json generated.json", for a
  generator outside TopoTopo; - reads stdin). The new graph's nodes, wiring, outputs and var declarations (type, range,
  options, default) win. Kept from the graph it replaces: each var value the person changed, while it still fits the
  new declaration (same kind of value, a whole number for an int, one of the options; a value past min/max is kept,
  as in the viewer; one that no longer fits takes the new value and is reported); a control's label and step when
  the new graph gives none; a
  control the person added for a var the new graph has; each node's "ui" when the new node has none; meta keys the new
  graph does not set. A value counts as the person's when it differs from what the last refresh gave: each refresh
  records the generated values in meta.generated_vars, so a value nobody touched follows the generator. Vars the new
  graph lacks are dropped. The report lists what was kept, reset and dropped.
- Several graphs can coexist (name param); graph_ref composes them. Graphs persist as JSON in the package.
- "fragment": true marks a graph that is a piece another graph or a script completes (merging in nodes it names but
  does not hold). In the working graphs, topotopo check skips fragments without a published output.`,

  inputs: `HUMAN INPUT (guides, blockouts and masks in the package inputs/ folder)
People feed in their own material by dropping files into <package>/inputs/ (or onto the live viewer, or with its Add
input button): meshes, guide curves and points drawn in Blender, Houdini or Unreal, placeholder blockouts, PNG masks and
heightmaps. Every tool answer ends with a note when inputs/ has files new or changed since your last call. Before building a
landscape or scene, call inputs {action:"list"}; inputs {action:"describe", path} tells what one holds (polygons, open
polylines, loose points, packed prims; bbox in metres; attributes; every name and role value; materials). Read a file
with a file node: {"type":"file","params":{"path":"inputs/guides.glb"}} (relative paths read from the package folder,
the nearest folder with a .topo file at or above the graph, else the graph's folder; the list gives the exact path).
MARKERS: what a person places by clicking in the live viewer (the guides tools: null, curve, area, volume; they drag
  them about afterwards) is written as inputs/markers.json with the same name and role attributes (sites: points with
  pscale and orient; paths open and zones closed polylines; volumes closed boxes), so describe it and read it like any
  other input. A graph meant to be directed by guides reads the file with "missing": "empty"
  ({"type":"file","params":{"path":"inputs/markers.json","missing":"empty"}}): it cooks before the first guide is
  drawn, and again each time the guides change. One markers.json per package: every graph in it shares the guides
  (topotopo view <graph> uses the graph's package's inputs/ too). Guides can be written: a markers.json of that geometry
  (by hand or by a graph's export) shows in the viewer's GUIDES list, ready to drag.
FORMATS: glb/gltf (+Y up already; object names → prim "name", materials → "material"; obj too: usemtl → "material",
  its .mtl (mtllib, beside it) → the material table with colours, alpha, roughness and maps), obj/stl/ply (no up axis:
  Unreal exports and Blender exports with Up = Z are Z-up, so add "up_axis":"z"), geo/bgeo (Houdini), csv and
  points.json (one point per row; columns such as name, role, pscale become point attributes), blend (needs Blender
  installed; it converts the file headlessly). Images: png (8/16-bit grey or colour).
CONVENTIONS: only Houdini attributes and groups, all optional, no add-on to install.
  name  string: the object name (the glTF importer writes it on prims; csv/points.json name columns land on points)
  role  string on points or prims: what a guide means: site, path, zone, volume, blockout (below)
  People mark roles with a name prefix on their objects: site.well, path.river, zone.park, volume.no_trees,
  blockout.house (Blender's .001 suffixes do no harm), or with a custom property "role" on the object (it arrives as an
  attribute once the importer keeps glTF extras).
  Derive role from the prefix, keeping a role the file brought (run_over "points" for point guides):
    {"type":"wrangle","in":["guides"],"params":{"run_over":"prims","code":"s@role = s@role || @name.split('.')[0].toLowerCase();"}}
  Select with group patterns: "@role=path", or straight by name prefix "@name=path.*" (a glob; space-separated tokens
  are a union: "@name=path.* @name=zone.*"), e.g. {"type":"delete","in":["guides"],"params":{"group":"@name=path.*","keep":true}}.
ROLES AND RECIPES
  site      a point marks a location (a well, a lone tree, a house spot); pscale = radius in metres, orient or N = heading.
            copy_to_points(asset, sites) {pack:true} puts a copy on every site (scaled by pscale, turned by orient/N);
            foreach {mode:"points"} builds one per site ("=attr.pscale", "=attr.name" in the body). A site drawn as a
            small mesh: pack {by:"name", pivot:"bbox_center_bottom"} gives one anchor point per object.
  path      an open polyline: road, river, wall, fence line. project_curve(paths, terrain mesh) {spacing:1} drapes it on
            a mesh; heightfield_path(terrain, paths) {width, shoulder} cuts a road into a heightfield (layer "path");
            points_along_curve {spacing, side_offset, both_sides} for posts, lamps or trees along it; sweep
            {shape:"ribbon", radius} for a road surface or a wall; heightfield_mask_by_object {by:"distance"} for a river bed.
  zone      a closed polyline or a filled polygon is an area: a park, a field, a no-build zone. Loops drawn as edges
            arrive as polylines ending on their first point: ends {mode:"close"} makes them polygons.
            On a heightfield, heightfield_mask_by_object(terrain, zones) {by:"footprint", falloff} rasterises the polygons
            into the mask layer (mode add / max / subtract / multiply combines several): heightfield_scatter reads it, and
            heightfield_noise, heightfield_remap, heightfield_blur, heightfield_terrace and heightfield_layer blend their
            effect by it (mask_layer:"mask").
            Points inside a zone (top view), as point group in_zone:
            {"type":"wrangle","in":["pts","zones"],"params":{"run_over":"points","code":"@group_in_zone = intersect(1, [@P.x, 1e6, @P.z], [0, -1, 0]).prim >= 0 ? 1 : 0;"}}
            then delete {group:"in_zone"} or {group:"in_zone", keep:true}.
  volume    a closed mesh or box: a region where scatter thins out or thickens. prune(pts, volumes) {mode:"near_geometry",
            distance:0} removes the points inside; mask(ground mesh, volumes) {by:"inside", falloff} → scatter
            {density_mask:"mask"} scatters there (invert:true for a hole); group {class:"point", pattern:"@mask>0.5"} groups
            them. Let volumes reach below the ground. On a heightfield use heightfield_mask_by_object {by:"footprint"}.
  blockout  a placeholder mesh to replace: bound {per_piece:true} gives each piece's box; foreach {mode:"pieces",
            piece_attrib:"name"} runs a body per object, where a package output takes its size from the piece
            ("width": "=bbox('piece').size.x", piece = the body's input node) and match_size(asset, piece) moves it in
            place. A footprint polygon feeds the house asset directly (its input 0).
IMAGES: PNG masks and heightmaps. heightfield_from_image {path:"inputs/height.png", size:[x, z], height_min, height_max}
  makes a terrain (16-bit greys keep the detail); with a heightfield connected it writes into layer (e.g. "mask",
  height_min 0, height_max 1), the image lying at size/center in the world (fit "field" stretches it over the
  connected heightfield instead). attribute_from_map {path, projection:"xz", size, center, name:"mask"} samples it onto
  points (scatter density_mask, prune {mode:"density"}). Textures: a node albedo = image_file {path:"inputs/albedo.png"}
  loads it as an image named "albedo" (after the node; a file node names it after the file) for the texture nodes and
  texture_to_material {base_color:"albedo"}.
EXAMPLE: inputs/guides.glb holds path.* curves and zone.* areas: roads cut into hills, trees in the zones off the road,
the vars a person would tune exposed as params:
${graphLines(INPUTS_EXAMPLE)}
Afterwards render it, and tell the person which of their guides you used for what.`,

  expressions: `PARAM EXPRESSIONS
Parameter values can use strings starting with "=" to evaluate with graph vars, including inside arrays and JSON objects.
Code and graph parameters keep their own syntax.
  "vars": {"floors": 6, "h": 3}   →   "height": "=floors*h",  "count": "=floors*4"
ONE FORM: expressions and code (wrangle, script, sdf_expr, heightfield_layer, parametric curves and surfaces, group and
  assert expressions, loop bodies) read graph vars by their bare name: height, not vars.height (an error says so).
  Vars are read-only; in code a local of the same name comes first.
Helpers: sin cos tan asin acos atan atan2 sqrt pow exp log abs floor ceil round min max sign hypot PI TAU E
         clamp fit lerp smoothstep frac mod radians degrees rand(x, seed) pick(array, i)
Conversions: Number(x) parseFloat(s) parseInt(s, radix) String(x) Boolean(x) isFinite(x) isNaN(x), Number.isInteger …
  e.g. a menu var holding text: "=Number(res) * 2".
Time: frame, time (seconds), fps, timeInc. "=sin(time*2)" animates; the node then re-cooks per frame (see topic time).
Inside foreach bodies: iteration, numiterations, value, attr (e.g. "=attr.height"), plus parent vars.
Inside solver bodies: iteration (frames since start_frame), substep, and frame/time/timeInc are the step's time.
READING OTHER NODES (n = a node of the same graph or body, named by a string literal; single quotes avoid JSON escaping):
  npoints('n') nprims('n') nvertices('n')         element counts of n's cooked geometry
  bbox('n') → {min, max, size, center, empty}      vectors are arrays with .x .y .z: "=bbox('base').size.y"
  centroid('n') → mean point position              (bbox('n').center is the box centre)
  detail('n', 'attr'[, comp])                      detail attribute value
  point('n', i, 'attr'[, comp])  prim('n', i, 'attr'[, comp])   (prim 'P' = centroid when no prim P exists)
  primintrinsic('n', i, 'name'[, comp])            computed prim values (topic instancing): "=primintrinsic('rocks', 0, 'bounds', 3)" = ymax
  ch('n', 'param') or ch('n/param')               another node's resolved param value (defaults included)
  e.g. stack on top: "translate": [0, "=bbox('base').max.y", 0]    match a count: "count": "=npoints('pts')"
Referenced nodes are dependencies: they cook first (even if not wired), changing them re-cooks this node, unknown
names get did-you-mean errors, and reading a node downstream of yourself is a cycle error.
Not supported: dynamic names (npoints(name) with a variable), and these functions inside graph "vars".
Assets: their vars become node parameters.
Expressions are per-node constants. For per-element logic use wrangle.
SANDBOX: an expression sees only graph vars (read-only copies), frame/time/fps/timeInc, Math, the helpers and
  conversions above and the reference functions; any other name (process, require, globalThis, fetch, JSON …) is an
  error, and so are import, \`this\` and assigning to a name. Errors name the param and the expression: param "size":
  expression "=…" failed: ….
  Straight-line expressions (operators, helper, conversion and Math calls) run directly; ones with functions, loops, regular
  expressions or method calls run under the script timeout (TOPOTOPO_SCRIPT_TIMEOUT_MS, default 30 s), ~0.5 ms more
  each the first time (the result is reused while the vars, time and nodes it read stay the same).
SECURITY: a graph is code. Expressions and wrangles run sandboxed with a timeout on Node, but can still allocate
  memory and burn CPU until the timeout; do not cook graphs from untrusted sources in a privileged process.`,

  time: `TIME
Every cook happens at a frame: build/edit/render/inspect/export accept "frame" (default 1). frame 1 = time 0; time = (frame-1)/fps, fps 24.
CLI: --frame 12, or --frames 1-48[:step] with --render "out/f{frame:04}.png" / --export "out/f.glb" (→ f.0001.glb, f.0002.glb …).
Only time-dependent nodes re-cook when the frame changes; everything else stays cached:
  - "=expr" params reading frame, time, fps or timeInc       "rotate": [0, "=frame*3", 0]
  - wrangles using @Frame, @Time or @TimeInc                  @P.y += sin(@Time*4 + @P.x) * 0.1;
  - scripts reading lib.frame / lib.time / lib.fps / lib.timeInc
  - solver, and loops/assets whose body is time-dependent, plus everything downstream of them.
SOLVER (Houdini SOP Solver): feedback over frames.
  {"type":"solver","in":["seed"],"params":{"start_frame":1,"body":{"nodes":{
     "prev":{"type":"input","params":{"index":0}},
     "grow":{"type":"poly_extrude","in":["prev"],"params":{"group":"@N.y>0.9","distance":0.1}}},"output":"grow"}}}
  Body inputs: 0 = previous frame's result (initial geometry on start_frame), 1 = initial, 2/3 = solver inputs 2/3 at that frame.
  Cooking frame N runs the body for frames start_frame..N (substeps times each); before start_frame the input passes through.
  Each frame's state is cached, so stepping 10 → 11 runs the body once; jumping back is a cache hit.
  Body vars (by their bare name in "=expr" params and code): iteration (frames since start_frame, from 0), substep, and
  frame/time/timeInc = the step's time (fractional between substeps).
SOLVER vs FOREACH: foreach feedback:true is count-based (N iterations in one cook, no time, cached as a whole);
  the solver's result depends on the frame you cook at and is advanced frame by frame.
PARTICLES: the particles node is a solver too: frame f runs steps + (f - start_frame) × substeps steps, every frame's state is
  cached the same way (10 → 11 runs one frame), and animate:false makes it time-independent (always "steps" steps).
LIMITS: one cook of rbd_settle, rbd_stack, drape, inflate, particles, heightfield_erode or remesh_quad stops with an error
  naming the node after TOPOTOPO_SIM_TIMEOUT_MS (default 10 min; lower steps/duration/iterations, not the limit). Params that
  count something have a max (help shows it); larger values are clamped (with a warning; a graph with "strict": true
  fails instead, see help topic "graph").
  User code (expressions, wrangles, a whole script with its lib.run calls, parametric curves and surfaces, sdf_expr
  sampling) stops after TOPOTOPO_SCRIPT_TIMEOUT_MS (default 30 s): the node fails with "exceeded N ms" and a hint naming
  the limit. Both limits are environment variables in milliseconds, read by every host the same way: the CLI, the MCP
  server, the live viewer and package cooks (a value that is not a positive number fails at start). Keep the guard: raise
  it for a cook that needs longer (a whole city in one script: 120000), not to hide an endless loop.
TIMING: a cook report (build, edit, the CLI for cooks of 1 s or more, CLI --timing for every node) says where the time
  went: "timing (41.0 s in all): city 40.1 s, roads 0.8 s", each node's own cook (its inputs count at their own nodes),
  and under a script the time of its lib.run calls by node type ("city: lib.run boolean 30× 22.0 s, lib.run
  copy_to_points 12× 9.5 s"). When the slowest node took half the script limit or more, the line says the limit.`,

  wrangle: `WRANGLE (per-element JavaScript with VEX-style @attributes)
{"type": "wrangle", "in": ["geo"], "params": {"run_over": "points", "code": "@P.y += noise(@P*2) * 0.1;"}}
run_over: points | prims | vertices | detail (once). group: limits elements.
@name reads/writes the current element's attribute. Unknown names are created on write.
  Type prefixes for new attributes: f@ float, i@ int, v@ vec3, p@ vec4/quaternion, u@ vec2, s@ string.
  Known names get Houdini types (Cd/N/v/up/scale/uv = vec3, orient = vec4, pscale/width = float, id/class = int, name = string).
ARRAYS (variable length per element): f[]@ float[], i[]@ int[], s[]@ string[]; plain @name binds an existing array.
  i[]@nbrs = nearpoints(0, @P, 0.5);   i[]@pts = primpoints(0, @primnum);   s[]@tags = ["wall"]; @tags.push("red");
  Reads are JS array copies written back after each element (so push/splice/assignment all persist). Without a []
  prefix a new attribute assigned arrays becomes a fixed-size TUPLE, so declare arrays with f[]@/i[]@/s[]@.
  len(a) append(a, v) (one entry) concat(a, b) slice(a, start, end) find(a, v) (-1 = missing) sort argsort reverse
  unique (first-occurrence order) uniquevals (sorted) isvalidindex(a, i) sum avg; min(a)/max(a) of ONE array = its
  smallest/largest entry (min(a, b) stays component-wise). All return new arrays. point(0,"nbrs",pt) reads arrays too.
Specials: @ptnum @primnum @vtxnum @elemnum @numpt @numprim @numvtx @numelem; time: @Frame @Time @TimeInc (only then is the wrangle re-cooked per frame)
Groups: @group_top = 1 (membership of the current element: point, prim or vertex group by run_over). Inputs: @opinput1_P reads input 1 at the same index.
Prim mode: @P = centroid (read-only), @N = face normal (read-only) when no prim attrib exists.
VECTORS are JS arrays with .x .y .z .w (.r .g .b) accessors. NO operator overloading (-v, v * 2, v += w, v + w stop the node with an error): use
  add(a,b,...) sub(a,b) mul(a,b,...) div(a,b) (vector/scalar broadcasting) neg dot cross length length2 distance normalize
  lerp/mix fit fit01 fit11 efit clamp smoothstep min max abs floor ceil frac mod pow sqrt sin cos… avg sum reflect project
  vec2 vec3 vec4 set radians degrees PI TAU
ROTATION (radians, like VEX): quaternion(angle, axis) qmultiply qrotate qinvert eulertoquaternion([rx,ry,rz]) dihedral(a,b) slerp
  lookat(dir, up) → quaternion with +Z along dir, +Y toward up; rotate(v, angle, axis)
RANDOM (deterministic): rand(seed...) [0,1)  randv(seed) vec3  randdir(seed) unit vec  randrange(seed, lo, hi)  randint  pick(arr, seed)  shuffle
NOISE (p = number | vec2 | vec3, ~[-1,1]): noise(p, seed) perlin, snoise simplex, vnoise vec3, worley (F1 distance), fbm(p, oct, lac, gain), ridged(...), curlnoise(p)
COLOUR: hsv2rgb(h,s,v) rgb2hsv(rgb) ramp([[0,[0,0,1]],[1,[1,0,0]]], t)
GEOMETRY QUERIES (input 0 = incoming geometry, 1..3 = other inputs):
  npoints(i) nprims(i) nvertices(i) point(i,"name",pt) prim(i,"name",pr) vertex(i,"name",v) detail(i,"name")
  primpoints(i,pr) pointprims(i,pt) neighbours(i,pt) neighbourcount primvertexcount haspointattrib hasprimattrib
  nearpoint(i,pos[,maxdist]) nearpoints(i,pos,maxdist,maxcount) xyzdist(i,pos) minpos(i,pos) closest(i,pos)→{dist,pos,prim,uv}
  These three closest-position queries search polygons and polyline segments, or points on inputs with no primitives.
  uv is [u,v] on the primitive; on a polyline u runs from 0 to 1 by vertex. A point hit has prim -1 and uv [0,0].
  With nothing to measure against, the distance is Infinity, prim is -1, pos is the query position and uv is [0,0].
  intersect(i,orig,dir)→{prim,pos,dist} (prim -1 = miss)  inpointgroup(i,"grp",pt) inprimgroup(i,"grp",pr)
  invertexgroup(i,"grp",v) inedgegroup(i,"grp",pt0,pt1)
  primintrinsic(i,"name",pr): read-only values computed per prim: "bounds" [xmin,xmax,ymin,ymax,zmin,zmax], "typename"
    ("Poly" | "PackedGeometry" | "BezierCurve" | "NURBCurve"), "vertexcount", "closed"; on packed prims "packedbounds" (the
    source's own box), "transform" (3×3), "packedfulltransform" (4×4), "pivot" (topic instancing)
EDITS (applied after the loop, geohandle 0 optional):
  addpoint(0,pos)→pt  addprim(0,"poly"|"polyline",[pts])→prim  removepoint(0,pt)  removeprim(0,pr,andpoints)
  setpointattrib(0,"name",pt,v) setprimattrib setvertexattrib setdetailattrib(0,"name",v) setpointgroup(0,"g",pt,1) setprimgroup
  setvertexgroup(0,"g",v,1) setedgegroup(0,"g",pt0,pt1,1)  (0 removes)
DEBUG: print(...) (shows as warnings), error("msg") aborts. Use 'return' to skip the rest for the current element.
VARS: read graph vars and graph params by bare name or with ch("lift"): @P.y += ch("lift");
  chf gives a number, chi rounds to an integer, chv gives a three-component array and chs gives a string.
  Graph vars are read-only; a local of the same name comes first for bare reads. Inside foreach also iteration
  numiterations value attr, inside solver iteration substep frame time timeInc. A wrangle re-cooks when a var it
  names changes. A computed channel name can depend on any graph var. Start code directly, without a leading "=".
SPEED: a point wrangle over 64k+ points that calls no geometry query/edit/print function runs in parallel on worker threads (same result).
SDF helpers are also available (see topic sdf).`,

  script: `SCRIPT (whole-geometry JavaScript)
The code is the body of async function (geo, inputs, lib). geo is a writable clone of input 0, or empty
geometry if no input is connected. inputs[i] gives the original Geometry at input i (zero-based). Clone it
before editing it. Return a Geometry, for example return geo.

lib provides Geometry, GeoBuilder, math, topology, random, noise, KDTree, TriBVH and manifold.
lib.merge(geos) combines geometries. await lib.run(type, params, ...inputs) cooks a node and returns its Geometry.
lib.warn(msg) reports a warning. Reading lib.frame, lib.time, lib.fps or lib.timeInc makes the script re-cook per frame.
Read graph vars by their bare name, for example height. Graph vars are read-only.
TOPOTOPO_SCRIPT_TIMEOUT_MS limits a script including awaited calls. The default is 30 seconds.

GEOBUILDER
  new lib.GeoBuilder(src?) creates a builder, optionally with a source Geometry for inherited attributes and groups.
  addPoint(x, y, z, src?) appends a point and returns its index.
  copyPoint(srcPt) copies a source point and returns the new point index.
  blendPoint(idx, w) blends source point indices idx with weights w and returns the new point index.
  addPrim(pts, closed = true, primSrc = -1, vtxSrc?) appends a polygon (or an open polyline) from point indices pts
    in corner order and returns the new prim index. numVertices before addPrim is the first new corner index.
  The provenance arguments are a source point index or weighted blend {i, w} for src, a source prim index for
    primSrc and one point-style source reference per corner (using source vertex indices) for vtxSrc.
  attrib(cls, name, size = 1, type = 'float', def?) returns a writable attribute on 'point', 'vertex' or 'prim'.
    def is an optional default (numeric array or string). Use .set(i, v) to write a numeric scalar, tuple, string
    or array value at the new element index i. Explicit values override inherited values.
  group(cls, name) returns a Set of new point, vertex or prim indices. Add members with .add(i).
  edgeGroup(name) returns an EdgeSet of pairs of new point indices. Add edges with .add(a, b).
  build() returns the finished Geometry.

Example with two quads, prim names, point weights and vertex UVs:
\`\`\`js
const b = new lib.GeoBuilder();
const name = b.attrib('prim', 'name', 1, 'string', '');
const weight = b.attrib('point', 'weight', 1, 'float', [0]);
const uv = b.attrib('vertex', 'uv', 3, 'float', [0, 0, 0]);
const corners = [[0, 0], [0, 1], [1, 1], [1, 0]];
for (let tile = 0; tile < 2; tile++) {
  const firstVertex = b.numVertices;
  const points = corners.map(([u, v]) => {
    const p = b.addPoint(tile * 2 + u, 0, v);
    weight.set(p, v);
    return p;
  });
  name.set(b.addPrim(points), 'tile_' + tile);
  corners.forEach(([u, v], i) => uv.set(firstVertex + i, [u, v, 0]));
}
return b.build();
\`\`\``,

  groups: `GROUP PATTERNS (any "group" param; also delete/group nodes)
  ""  or  *          all elements
  top                named group (wildcards: side*)
  !top               everything not in top     ^top  removes top from the selection so far
  ?top               top when the geometry has it, nothing when it does not (a bare name that matches no group is
                     an error); with ^ and !: "^?top" "!?top". For groups a variant may lack (help topic "materials")
  0-10  5  0-100:2   element index ranges (:2 = every 2nd)
  @P.y>0.5           attribute test, ops = == != > < >= <= ; components .x .y .z .w .r .g .b
  @class==3   @name=piece*   @Cd.r<0.2   @ptnum<100
Tokens are space-separated and applied left to right (union unless prefixed ! or ^). A wildcard (side*) or an
attribute test (@name=x) that matches nothing selects nothing; only a bare group name must exist (or be "?name").
STRING ATTRIBUTES (name, path, a material or part label):
  @name=barrel        exactly "barrel" (= and == are the same)
  @name=bar*  @name=*rel  @name=b?rrel   wildcards: * any run, ? one character; case-sensitive
  @name!=frame        every element whose name is not "frame"
  "@name=barrel @name=stock"         either (a space is a union)
  "* ^@name=barrel ^@name=stock"     all but those two
  Quotes around the value are optional (@name='bolt*'); a value cannot hold a space (it splits the tokens), so name
  parts with _ or -. < > <= >= never match a string. Digits in a string compare as text: @lod=1 matches "1", not "01".
  A prim test reads the prim attribute, then the detail one, then the point one (a string from the prim's first point,
  numbers averaged over its points); a point test reads the point attribute, then the detail one.
RECIPES: material per part {"type":"material","params":{"name":"glass","group":"@name=Glass*"}} · prims 0 to 11
  "0-11" · all glass but the first three prims "@name=Glass* ^0-2" · pieces without names: name them first with
  attrib_string {"format":"part_{piece:03}"} (connected pieces; piece_attrib for class / copynum), then select
  "@name=part_00*". Help topic "materials" has the material recipes.
FOUR CLASSES: point, prim, vertex (polygon corners), edge (unordered point pairs, Houdini edge groups).
  group node: "class": "point" | "prim" | "vertex" | "edge". delete: class vertex removes corners (a polygon losing
  one is deleted, polylines shrink); class edge deletes every prim using one of the edges.
VERTEX patterns: names, ranges (vertex numbers), @attr reads vertex then point/prim/detail attributes; @vtxnum @ptnum @primnum.
EDGE patterns (index ranges address the unique-edge list: first occurrence walking prims, polyline segments included;
  inspect {class:"edge"} lists it with p-pairs, lengths and angles):
  p3-7               the edge between points 3 and 7       p0-1-2-3   chain      p0-1-2-3-0  closed chain
  2e1                side 1 of prim 2 (its vertex 1 → vertex 2)
  boundary | unshared   edges used by one polygon     shared   used by 2+     nonmanifold   used by 3+
  angle>30  angle<=5    dihedral angle between the two polygons in degrees (box edges = 90; boundary edges never match)
  length<0.1            edge length
  border:top            border of a prim group or pattern (sides used by exactly one selected polygon)
  loop:p3-7  ring:p3-7  edge loop (straight through 4-valent quad points) / edge ring (opposite sides of quads) through
                        each edge of the token after the colon, e.g. loop:rim, ring:0
  @P.y>0                attribute test on the average of the two endpoints' point attributes; @edgenum
  group:x edge:x        only edge groups      prim:x point:x vertex:x   convert a group of that class
  A bare name is an edge group first, then a keyword above, then a group of another class.
CROSS-CLASS NAMES: a pattern may name a group of another class; it is converted:
  to points = points touched by the elements; to prims = prims whose points/vertices/sides are ALL selected;
  to vertices = vertices of the selected points/prims/edges; to edges = sides of selected prims, or edges whose two
  points are selected.
GROUP TOOLS: group_promote (from → to class, include any | all, e.g. point→prim all = prims entirely in the group,
  edge→prim any = prims using a grouped edge), group_expand (grow/shrink point/prim/edge groups by N steps; negative
  shrinks), group_combine ("a & !b | c", ^ xor, parentheses), group_delete, group_rename.
SELECTING EDGES TO BEVEL (poly_bevel group; also subdivide creases, normal hard_edges):
  "angle>80"            sharp edges only (box edges = 90, flat subdivision edges = 0)
  "angle>80 ^@P.y<0.9"  sharp edges minus those low down (^ removes): e.g. only the top rim of a box of height 1
  "border:top"          rim of a prim group (extrude's top cap, poly_extrude's front faces)
  "p3-7" "p0-1-2-3-0"   explicit edges / closed chains of point numbers
  "rim"                 an edge group made with {"type":"group","params":{"class":"edge","name":"rim","pattern":"..."}}
  "bevel_edges"         poly_bevel's output group (where the bevel meets the faces): bevel again to soften the first
  ""                    every edge shared by two polygons where the surface bends (flat edges inside a plane, such as
                        the splits of a boolean's cut face, are skipped). Boundary and non-manifold edges are skipped
                        with a warning.
  mode "points" takes a point pattern instead ("0", "@P.y>0", a point group) and truncates those corners.
EDGE GROUPS IN NODES: poly_bevel, subdivide creases (+ creaseweight attribute), normal hard_edges. Edge groups follow points:
  they survive transforms, fuse (remapped), merge (offset), copies, deletes (edges that no longer bound a prim
  drop out) and every node that rebuilds geometry where an edge's two points are copied 1:1; subdivide moves them to
  the child edges. Booleans, remesh and other solid ops drop them.
WRANGLE: @group_x works in vertices mode too; invertexgroup(i,"g",v) inedgegroup(i,"g",pt0,pt1) setvertexgroup(0,"g",v,1)
  setedgegroup(0,"g",pt0,pt1,1). Scripts: lib.halfEdges(geo) (edge loops/rings, one-rings, boundaries), lib.EdgeSet,
  lib.evalEdgeGroup(geo, pattern), lib.convertSelection(geo, from, to, sel, include).
Groups produced by nodes: poly_extrude front/side, poly_bevel bevel/bevel_corner (+ edge group bevel_edges), extrude top/bottom/side, boolean from_a/from_b, sweep caps/sides, loft caps/sides, curve fillet, remove_interior interior,
clip above/below/cap, fill_holes filled, lsystem leaves/J/K/M, voronoi_fracture inside, knife cut (edge + point) and
above/below, polysplit split (edge + point), edge_divide divided, polybridge bridge, polyfill fill, dissolve dissolved,
edge_collapse collapsed. Create custom ones with "group".`,

  materials: `MATERIALS (assign by name, range or group; name the pieces first)
A material is a prim string "material" naming an entry of the detail table "materials" (PBR base colour, metallic,
roughness, emissive, alpha, maps). The material node writes both for the prims of its group ("" = all); chain one
node per material, the later one winning where groups overlap. Maps: base_color_map / normal_map / roughness_map file
paths, or images from the texture nodes through texture_to_material (help topic "textures").
PICK THE PRIMS (any group pattern, help topic "groups"; string tests take wildcards and are case-sensitive):
  by name          {"type":"material","params":{"name":"glass","group":"@name=Glass*","alpha":0.3}}
                   "@name=*lass*" contains · "@name=glass_* @name=Glass_*" either · "@name!=frame" all but
  by prim range    "0-11" (prims 0 to 11) · "0-100:2" every second · "6-11 ^7" without 7 · "@name=Glass* ^0-2"
  by node groups   extrude "top" / "side", poly_extrude "front", poly_bevel "bevel", boolean "from_b" (the cut
                   faces), clip "cap" … ; by attribute "@P.y>1.5", "@N.y>0.9" (facing up)
NAME THE PIECES FIRST when they have no names (one node each):
  connected pieces  attrib_string {"format":"part_{piece:03}"} → part_000 … (or connectivity {name_prefix:"part_"})
  copies            attrib_string {"format":"crate_{copynum}"} after copy_xform / copy_to_points
  engine suffixes   attrib_string {"format":"hull_{piece:03}-convcolonly"} names 146 collision hulls at once
  clean up          attrib_string {"find":"_LOD","replace":"_lod"} · {"find":"\\\\.\\\\d+$","regex":true} · {"case":"lower"}
  prefix            attrib_string {"format":"gun_{value}"} keeps each name behind a prefix
  Then material {group:"@name=hull_*"} and export split_by_name write one mesh per name.
CONDITIONAL BINDING (variants that may lack a part): a bare group name that a variant does not have fails the material
  node ("unknown group"); write "?trim" to bind trim where it exists and nothing elsewhere. Chain the optional ones
  after the base material:
    {"wall": {"type":"material","in":["building"],"params":{"name":"brick"}},
     "trim": {"type":"material","in":["wall"],"params":{"name":"metal","metallic":1,"group":"?trim"}},
     "glass":{"type":"material","in":["trim"],"params":{"name":"glass","alpha":0.3,"group":"?windows @name=Glass*"}}}
  A material whose group is empty only adds its table entry: glb writes the materials prims use, so a variant without
  trim exports no "metal". Keep plain names (no ?) for parts every variant must have, so a missing one stays an error.
  By a prim attribute instead of a group: "@part=trim" (a string test that matches nothing selects nothing; the
  attribute itself must exist).
EXPORT: glTF writes one material per table entry; a named material decides the colour of its prims (their Cd is
  dropped unless vertex_colors:true). Merging pieces whose materials or images share a name but differ (two package
  outputs that both call their map "basecolor") renames the later one ("paint_2", "<material>_basecolor"), so every
  piece keeps its own look. Inspect the table: inspect lists materials; render {shading:"pbr", textures:true}.
MATERIAL OUTPUTS (a material as a package output, kind "material": materials and their maps, no geometry):
  make    texture nodes → texture_to_material with NOTHING in input 0, the images in input 1 ("in": {"images": "maps"}
          or [null, "maps"]), {material:"steel", base_color, normal, orm} → the output; or material {name, base_color,
          roughness} with no input for a plain one.
          Each map keeps its texture node's resolution (a 4k normal beside a 512 mask); expose one as a param (a var
          such as "normal_resolution" read by that node) to let a use change it.
  alpha   texture_to_material sets no alpha mode, so on its own the material is opaque. Blended (glass, stains) or
          cut-out (grates) takes two nodes: material {name:"glass", alpha_mode:"blend"} with no input (the values:
          roughness, metallic, alpha), then texture_to_material {material:"glass", base_color:"glass_color"} with that
          node in input 0 and the images in input 1 ("in": ["glass_mat", "maps"]) → the output. It adds the maps and
          keeps the mode; the base colour image's alpha is the transparency. Cut-outs: alpha_mode "mask", alpha_cutoff.
  use     {"type":"owner/materials/steel", "params":{...}} → input 1 of material {group:"@name=body*"} on the mesh: the
          material and its maps are copied in and assigned (from names one when the source holds several; name
          renames it). The material node's own colour and map params are not used then.
  see     renders, the viewer and the web app show it on spheres (one per material) with its base colour maps;
          publishing records each map's size (packages lists "maps baseColor 2048, normal 4096").
  export  format "textures": one PNG per map + materials.json (each material's values, with the factors glb writes: white
          base colour under a base colour map, roughness 1 under a roughness map; and the files of its maps), for
          engines to rebuild it; glb and usda need a mesh: export the mesh that uses it.`,

  attributes: `ATTRIBUTES (Houdini conventions)
Classes: point (P and per-point data), vertex (per polygon corner: uv seams, hard normals), prim (per face/curve), detail (global).
Lookup precedence when reading: vertex > point > prim > detail.
Common names:
  P vec3 position · N vec3 normal · Cd vec3 colour (0-1) · Alpha · uv vec3 (u,v,0) · v velocity
  pscale float uniform scale · scale vec3 · orient vec4 quaternion (x,y,z,w) · up vec3 · rot · trans · pivot   (copy_to_points)
  width float curve diameter (polywire, USD curves) · curveu 0..1 along curves (resample)
  name string piece name (export splits meshes by it) · class int piece id (connectivity) · copynum int (copy nodes)
  material string prim: material name (material node); detail "materials" = JSON table name → {baseColor, metallic,
    roughness, emissive, alpha, doubleSided, unlit, textures: {baseColor, normal, roughness} file paths} that exporters
    write as glTF / USD materials (Houdini shop_materialpath is read too)
  id int · piece · variant int (copy_to_points variants) · height (terrain 0-1)
Instancing transform: P + trans, rotation from orient, else N (+Z axis) and up (+Y axis), then rot; scale = pscale * scale.
Types: float/int with tuple size 1-4 (up to 16), or string. Merging unions attributes; missing values take defaults
(Cd/pscale/scale default 1, orient identity).
ARRAY ATTRIBUTES: float[] int[] string[] hold a variable-length list per element (neighbour lists, piece membership,
  per-point samples). A TUPLE has a fixed size for every element (P, Cd, uv); an ARRAY's length differs per element.
  Default = empty array. Inspect/summaries show "nbrs int[] (len 2–6, avg 4.1)".
  Make them: attrib_array (from_neighbours: point int[] nbrs; from_group_points: prim int[] pts; from_attributes packs
  attributes), attrib_create {"type":"float[]","value":[1,2,3]} (with type auto [1,2,3] is a float TUPLE of size 3),
  wrangle i[]@nbrs = nearpoints(0, @P, 0.5).  Read them: attrib_array to_attributes (name_0, name_1 …) or length.
  Rules: new elements copy their source's array (a blended element takes the heaviest source's, never an average);
  merge gives inputs without the array empty arrays; attrib_promote copies (many → one needs method first/last);
  attrib_transfer copies the nearest point's array; render color_by an array colours by its length; group patterns
  do not test arrays (unpack with attrib_array first); exporters (glb obj usda ply stl) skip them; json keeps them.
  Arrays of point/prim numbers (nbrs, pts) are not renumbered when topology changes: rebuild them after fuse, sort,
  delete, booleans, subdivide …
  Wrangle: i[]@a f[]@a s[]@a declare/bind arrays; plain @a binds an existing array. @a is a JS array copy that is
  written back after the element, so @a.push(x) persists. Helpers: len append concat slice find sort argsort reverse
  unique uniquevals isvalidindex sum avg, min/max of ONE array = its smallest/largest entry. Vector arrays (v[]@) are
  not supported: use f[]@ with flattened components. Script: geo.points.add("a", "int[]"), a.get(i) → array, a.set(i, [..]).`,

  sdf: `SDF / IMPLICIT MODELLING
Volumes are signed distance functions (negative inside) carried in geometry; nodes compose them lazily.
  sdf_shape (sphere box round_box torus capsule cylinder cone ellipsoid octahedron) → sdf_combine (union/subtract/intersect,
  smooth_* with blend k) → sdf_modify (offset shell noise twist bend repeat) → sdf_to_mesh (watertight triangles, smooth N).
  sdf_from_mesh turns closed meshes into volumes (blend meshes, offsets); remesh = voxel remesh (remesh_isotropic keeps
  sharp edges, boundaries and attributes).
sdf_expr: write the distance in JS: p = [x,y,z]; return a number. Inputs via sdf(0, p), sdf(1, p); graph vars by their
  bare name (sdSphere(p, radius)).
  IQ-style helpers: sdSphere(p,r) sdBox(p,[hx,hy,hz]) sdRoundBox(p,b,r) sdTorus(p,R,r) sdCapsule(p,a,b,r) sdCylinder(p,h,r)
  sdCone(p,h,r) sdEllipsoid(p,[rx,ry,rz]) sdPlane(p,n,h) sdOctahedron(p,s) sdHexPrism(p,[r,h]) sdSegment(p,a,b,r)
  opUnion opSubtract(a,b) opIntersect smin/opSmoothUnion(a,b,k) smax opSmoothSubtract(a,b,k) opRound(d,r) opOnion(d,t)
  opRepeat(p,[cx,cy,cz]) opTwist(p,k) opBend(p,k) opTranslate(p,t) opRotateX/Y/Z(p,radians) opMirrorX(p)
  plus all wrangle math (add, sub, mul, noise, fbm …).
Example: {"type":"sdf_expr","params":{"code":"const b = sdBox(p,[0.6,0.3,0.4]); const s = sdSphere(sub(p,[0,0.35,0]),0.35); return smin(b, s, 0.15) + 0.03*noise(mul(p,6));"}}
Then: {"type":"sdf_to_mesh","in":["that"],"params":{"divisions":120}}. Set bounds_min/bounds_max to enclose the shape.
Time limit: sdf_expr code is sandboxed like a wrangle. sdf_to_mesh and sdf_grid sample a field that comes from sdf_expr
  (also through transform/sdf_modify/sdf_combine) under the script timeout (TOPOTOPO_SCRIPT_TIMEOUT_MS, default 30 s)
  for the whole mesh or grid: a loop or a field too slow for the resolution fails them with "SDF code (sdf_expr)
  exceeded N ms". Analytic volumes (sdf_shape, sdf_from_mesh …) have no limit.`,

  heightfield: `HEIGHTFIELDS (terrain; Houdini's HeightField model, exports to Unreal Landscape)
A heightfield is a volume carried in the geometry (like an SDF), not polygons: a regular grid of samples in the XZ
plane, Y up, with named float layers. Samples sit on grid nodes: size 20 at resolution 0.1 = 201 × 201 samples (Unreal
counts landscape vertices the same way). Layers: height (world Y), mask (0..1 selection), flow, sediment, debris, water
(written by heightfield_erode), path (heightfield_path) and any user layer (rock, snow …).
WORKFLOW
  heightfield {size, resolution} → heightfield_noise {fractal: "ridged", amplitude, element_size, range: "positive"}
    (warp_amplitude, warp_element_size: a domain warp in metres bends ridges, escarpments and rivers into meanders;
    terrace a broad warped noise for cliff bands, carve a band of a warped mask_noise around 0.5 for a river)
  → heightfield_erode {iterations: 60} (gullies and sediment fans; writes flow, sediment, debris, water)
  → heightfield_path (road along a curve, writes "path") · heightfield_project (stamp meshes/curves: plateaus, ridges)
  → heightfield_mask_by_feature (slope/height/curvature/direction/flow/occlusion) → heightfield_scatter → copy_to_points
    (heightfield_scatter {align: "upright"} for trees and buildings, {align: "slope"} for rocks that follow the ground;
    without align, copy_to_points aims each copy's +Z along N, which lays Y-up models down;
    {min_distance: 12} for lots that never overlap; heightfield_project {level: "mean"} levels the pads under them)
  → heightfield_to_mesh {color: "terrain"} for polygons (layers become point attributes), or export png16.
  Other sources: heightfield_from_mesh (project polygons along Y), heightfield_from_image (8/16-bit PNG).
  Layer tools: heightfield_layer (expression over layers and graph vars "height * mask + lift", or copy/rename/delete/
  fill; a layer named like a var comes first, with a warning, so name terrain vars apart from layers: relief, not height), remap
  (input_min..input_max → output range), blur, terrace (levels at base + n × step_height), clip, cutout, mask_noise,
  mask_blur, mask_expand, resample (e.g. samples [505, 505]), crop (a tile or world bounds, samples kept exactly),
  transform (translate, scale, 90° turns; the generic transform node works too), to_sdf (solid terrain for
  caves/overhangs with sdf_combine).
TILES: a big map (4 × 4 km at 2 m = 2001² samples) is previewed and processed one tile at a time at full resolution:
  heightfield {size:[4000, 4000], resolution:2} → heightfield_crop {tiles:[8, 8], tile:[3, 5], margin:40} → the chain.
  Everything that works at world positions gives the tile the same samples as the whole map: noise (and its warp),
  terrace levels step/range, remap's input range, layer expressions in x z, masks by height and by object distance,
  mask_noise, clip, from_image (fit world). Cell sizes exact in binary (0.25, 0.5, 1, 2 m) make the positions
  bit-identical. Filters read neighbours: crop with a margin of their reach (a sample for slope and direction masks;
  blur radius, curvature and occlusion radius, mask_expand and footprint distance + falloff, cutout feather, path
  shoulder + smooth, project radius and whole pieces for its level mean) and crop the margin off again
  (heightfield_crop {mode:"bounds"} to the crop_core_min / crop_core_max detail attributes). Not local, so a tile only
  matches statistically: erosion (droplets and water cross tile borders: erode the whole map, or a tile with a margin),
  heightfield_flow / fill_sinks (catchments), heightfield_scatter (points drawn over the field; scatter on the map and
  keep the tile's points). Tied to the field's own extent: the options terrace levels "layer", remap and
  heightfield_to_tex auto_range, heightfield_flow normalise, transform pivot_at_center and from_image fit "field" (all
  off by default), and layer variables i j u v, to_mesh uv and its height / terrain colours, to_sdf's bottom.
  Exports: pass the same height_min / height_max to every tile.
MASKS: every mask node combines with the existing mask (mode replace/add/subtract/multiply/max/min): chain them,
  multiply = and, max = or. Most layer nodes take mask_layer to blend their effect by a mask.
  e.g. rocks on steep slopes off the road: mask_by_feature slope 33° → heightfield_layer {layer:"mask", expression:"mask * (1 - path)"}.
EROSION: droplets in metres, so the same params erode alike at any spacing (an 8 m preview like the 2 m map, finer
  detail aside): rain_density droplets per m² per iteration, max_distance metres a droplet travels, erosion_radius the
  brush radius in metres (about a gully's half-width). erosion_rate, deposition_rate, evaporation, inertia, gravity and
  thermal_rate act per droplet step of erosion_radius / 3 and sediment_capacity is a volume in those steps cubed; the
  node converts them to the field's cells (cells of erosion_radius / 3 take them as given: the defaults at 0.1 m).
  Scale: for a terrain λ times larger multiply erosion_radius and max_distance by λ and divide rain_density by λ², the
  rest unchanged (a 4 km map at 2 m: erosion_radius 6, max_distance 60, rain_density 0.005). Thermal:
  thermal_talus_angle, thermal_rate; hardness_layer (1 = rock), freeze_layer (1 = untouched); boundary closed conserves
  material. Deterministic per seed. Cost ≈ rain_density × area × iterations × max_distance / cell droplet steps
  (512² × 100 iterations at the defaults ≈ 2–3 s). Stronger: more iterations, rain_density or sediment_capacity. Not
  local: a tile erodes like the same area of the map only statistically (see TILES).
  method droplet / backend js is the unchanged default. backend kernel loads WASM; auto uses an already loaded
  kernel or falls back to js. method pipe and stream_power require the kernel. Pipe uses virtual pipes, CFL-limited
  time_step (0 = automatic, shorter on finer cells; a time_step below the limit of every spacing simulates the same
  time per iteration), rain_amount in metres/second, optional rain_layer multiplier, evaporation and thermal
  talus relaxation. stream_power adds stream_power_k * drainage^stream_power_m * slope^stream_power_n incision.
  Kernel erosion also writes wear (cumulative eroded depth); pipe water is remaining water depth in metres.
  heightfield_flow {method:"dinf", log_scale:true} writes drainage and direction without erosion: drainage is
  ln(1 + contributing area in m²) (raw area without log_scale; normalise:true divides by the field's largest value,
  which depends on its extent); direction E/SE/S/SW/W/NW/N/NE = 0..7, sink = 255. D8 routes one receiver,
  D-infinity splits across two downhill receivers; local pits retain flow unless fill_sinks:true routes over a
  virtually filled surface (height stays unchanged). stream_power accepts the same opt-in fill_sinks flag.
  A whole valley eroded, then weathered, with its flow read for fans and a river: help {examples:["eroded_valley"]}.
DRAINAGE: heightfield_fill_sinks uses deterministic priority-flood to raise closed depressions to their spill level.
  epsilon:0 keeps flat spill surfaces; epsilon>0 adds a strict downhill gradient (metres per neighbour step).
  max_depth:0 fills every depression; a positive limit retains each connected depression whose maximum depth exceeds
  it. The entire retained lake bed stays unchanged. fill is added terrain depth, lake is standing water depth, both
  in metres and nonnegative; water surface = height + lake. write_fill/write_lake control those output layers.
  mask_layer names a no-fill layer (values must be 0..1; cells at 1 stay untouched as terminal outlets).
  Protected outlets and retained lakes are exceptions to border drainage. Pipe/stream_power erosion initializes from lake and writes simulated water
  depth back to lake within that original lake footprint. Droplet water remains its legacy normalised resting mask.
RENDER / INSPECT: render draws heightfields as a shaded grid with the mask in red; heightfield_layer:"flow" draws
  another layer in red instead ("none": none; the viewer's layer picker does the same), color_by any layer name maps
  it to colours. It draws at most 256 quads per side, so a 513 × 513 field shows at 257 × 257 (the footer and a note
  say so); heightfield_res: "full" (CLI --heightfield-res full) draws every sample. The live viewer draws at most 512
  quads per side by default (a 2 km field at 2 m every 2nd sample) and its "terrain detail" setting draws finer, up to
  every sample, so instances scattered on the surface sit on it exactly; it is remembered per browser. inspect and
  every cook summary list the grid and each layer's min/max/mean.
UNREAL LANDSCAPE: export {format: "png16", path: "exports/terrain.png"} or {path: "exports/terrain.r16"} writes the heightmap plus terrain.json with
  height_min / height_max and the import settings. Pixel column = X, row = Z (row 0 at min Z); Unreal X = X,
  Unreal Y = Z, Unreal Z = Y, centimetres.
  value v → h = height_min + v / 65535 × range.  Unreal: Z_cm = location.z + (v − 32768) × scale.z / 128, so
  scale.z = range_m × 12800 / 65535 (≈ range_m / 512 × 100: Z scale 100 spans 512 m), scale.x = scale.y = cell × 100,
  location = (origin.x × 100, origin.z × 100, 100 × (height_min + range × 32768 / 65535)).
  Prefer resolutions Unreal likes (127, 253, 505, 1009, 2017, 4033 per side): heightfield_resample {samples: [505, 505]}.
  Weight layers: export {format: "mask_png", layers: ["mask", "flow"]} → one 8-bit PNG per layer (name_<layer>.png).
  Tiles: pass the same height_min / height_max to every export.
  Whole scene: export {format: "unreal_landscape", path: "exports/level"} of a merge(heightfield, meshes, instances) →
  heightmap + every layer + landscape.json (the exact Landscape import settings and steps) + objects.glb + the instance
  stream; help topic "export" (UNREAL LANDSCAPE BUNDLE). The unreal_landscape example's level_out node combines the four published parts for this export.`,

  textures: `PROCEDURAL TEXTURES AND BAKES (Substance Designer / Houdini COP style; category "texture")
An image is a volume carried in the geometry (like a heightfield): a 2D grid of float pixels with named layers of 1
(grey) or 4 (RGBA) channels. Layer "C" is the image; nodes add others ("id" per-cell random, "mask" bake coverage,
"convex"/"concave" curvature, "distance" heights). Pixel (i, j): column i, row j from the TOP; uv (0,0) = bottom-left.
Values are written to PNG as value × 255 with no transfer curve: colours hold the numbers colour params give
("#a5462e" → 0.65, 0.27, 0.18), so files match the colours you typed; data maps (heights, masks, roughness, normals)
are linear. Images merge, clone and cache like geometry; materials reference them as "image:<name>".
NAMES: every image is named after the node that made or last filtered it ("rust_mask" for the node rust_mask), unless
  that node's name param says otherwise, so default names in a graph never collide and texture_to_material slots name
  nodes: {base_color:"paint", normal:"detail_normal"}. A node whose input holds several images never picks one: it
  stops and lists them; set image (foreground_image, mask_image, detail_image … for the other inputs) to the one to
  use, or isolate it with tex_output {image, keep_only:true}. To edit one image of a stack in place (an atlas, a
  material's maps), give the filter name = that image's name. merge (and every node that merges) keeps an image or
  material several inputs carry (same name and content, e.g. textured LOD branches) once; when two inputs use a name
  for different images or materials (two package outputs whose maps are all "basecolor"), the later one is renamed
  ("<material>_basecolor", "paint_2") with its material table and prim "material", so each piece keeps its own maps
  in renders, the viewer and every export.
GENERATORS (no input, resolution [w, h], texture_size, name): tex_noise (feature = a cell in metres; perlin/simplex/value/worley
  × fbm/ridged/turbulence, tileable default: whole cells per octave; simplex tiles on a 4D torus) · tex_pattern (bricks, tiles, checker, stripes,
  hex, dots: 1 on the cells, 0 in the gaps; grid is a line mask, 1 on the lines, 0 in the cells: for grooved cells use
  tiles; gap = mortar or line width, bevel, variation; layer "id" = random per cell) · tex_cells (cell = a cell in metres; Voronoi
  distance / edges / id / crackle / crystal: a tilted flat facet per cell) · tex_gradient · tex_constant (one grey value, or an
  RGBA colour with channels:"rgba"; input 0 = an image to take the size from) · tex_shape (disc, square, polygon, star,
  ring; fill = radius as a fraction of half a tile; falloff; tile) · tex_sdf_shape (the signed distance in metres to a
  disc, box, polygon, star, capsule or cross; corner rounding; tile; see SHAPES below) · tex_grunge (dirt / leaks /
  spots with a coverage fraction and edge contrast; feature in metres) · tex_splatter (blobs; blob_radius in metres) ·
  tex_scratches (strokes; stroke_length and stroke_width in metres) · tex_text (text_height in metres; font, weight: 100 thin … 400 regular … 900
  black on the wght axis of a variable font, e.g. a Noto Sans TC variable file; a static font keeps its own weight).
FILES: image_file {path:"inputs/brick.png", texture_size: 2} loads a PNG (8/16-bit, grey or colour) as an image named after the node
  (name sets another; the file node reads .png the same way, named after the file); texture_size = the metres its width covers; layers auto/grey/rgba; srgb
  (default on) keeps the stored values, which suits colour and data maps alike (off only for linear-light colour).
  Input 0 = a geometry to add it to, so image_file nodes chain. People drop their own textures and masks into inputs/.
FILTERS (input 0 = an image; image/layer pick what to process, the result replaces that layer and takes the filter's
  name; every other image and the mesh pass through): tex_blend (normal, add, subtract, multiply, screen, overlay, min,
  max, difference, divide; opacity; input 2 = mask) · tex_levels · tex_curves (ramp) · tex_blur (blur = radius in metres;
  gaussian/box, tileable keeps the mean) · tex_directional_blur (motion blur, length in metres: brushed metal from noise; symmetric off = a
  trail) · tex_slope_blur (smear input 0 along the slopes of input 1 for distance metres: blur, min = eroded ragged
  edges, max = grown) · tex_warp (directional/slope/vector by input 1, distance in metres; nonuniform adds an angle map on
  input 2; multi averages several directions) · tex_transform (shift in metres, rotate, scale, tile) · tex_make_tile (blend with
  half-shifted copies so a photo or non-tileable noise tiles; noise = a wandering patch edge) · tex_edge_detect
  (sobel, or outline / inner / outer: a line line_width metres wide along a mask's outline, roundness 1 = a ridge) ·
  tex_invert · tex_threshold · tex_clamp · tex_quantize (levels; round or floor = posterize) · tex_auto_levels (own
  range to 0..1; clip ignores outliers; stats range_min/max) · tex_histogram_range (squeeze around position) ·
  tex_histogram_select (a band position ± range/2, contrast = edge hardness) · tex_histogram_scan (THE mask maker:
  coverage 0.3 = the brightest 30 % turn white, whatever the input's range; or position = a value cut; contrast =
  hardness; stat coverage) ·
  tex_normal_from_height (physical: depth = metres a value of 1 stands; the texel size comes from the image, so the slope
  is real and the same at any resolution; paint grain 0.0003, hammered metal 0.002, bricks 0.015; opengl/directx) ·
  tex_normal_blend (detail normal map over a base, e.g. micro grain over a bake: mode rnm (default, reoriented: both
  reliefs keep their depth) | udn | linear; strength scales the detail; input 2 = mask; never tex_blend overlay on
  normals) · tex_normal_normalize (unit vectors again after blur/resize/blend) · tex_normal_invert (green = OpenGL ↔
  DirectX; red; both) · tex_height_from_normal (integrates a normal map back to a height: the same depth as
  tex_normal_from_height round-trips; FFT when tileable; stat relief in metres) · tex_curvature (from a normal map:
  0.5 flat, radius = the bend radius in metres that reads full white/black; blur metres for broader curvature;
  layers convex/concave, as bake_curvature) · tex_ao (ground-truth AO of a height in metres: depth, radius;
  a plane stays white; same result at any resolution; prefer it to tex_height_to_ao, the older horizon march)
  · tex_colorize (gradient map) · tex_channel (pack inputs 0..3 into RGBA, e.g. ORM; or extract) · tex_tile_sampler
  (stamp input 0 on a grid with jitter/rotation/scale; mask input 1 = keep probability; inputs 2/3/4 = scale,
  rotation (0..1 = 360°) and intensity maps read at each instance; stamps:"random" picks among every image of input
  0; output id / color = a random value / colour per instance with layer mask; tileable off cuts at the borders) ·
  tex_output (rename, or copy a layer out as a new image: brick_ids = tex_output {layer:"id"}; keep_only drops the
  rest).
  To process a layer as its own image, copy it out first (tex_output layer:"id") and filter that.
  Inputs of different sizes are resized to the first input (bilinear up, area average down).
UNITS: every length in the texture nodes is in metres: a generator says how many metres its image covers (texture_size, 1 by default; a
  bake writes its own) and a filter reads that from the image it works on, so one graph gives the same maps at 512 and 4096. On an atlas a bake
  wrote (layers texel and island) a filter converts per texel and stays inside each island, so a blur of 2 mm is 2 mm on every island whatever
  its density. Give every generator of one material the same texture_size (the uv tile's span on the model); filters with tileable (default on)
  read across the borders exactly like anywhere else. Counts (strokes, blobs, pattern cells, tile-sampler instances) are per image: a larger
  texture_size makes them larger, not more of them. Filters that still use the mean texel on an atlas whose texels are not square: warp,
  slope blur, sobel edges, curvature, ao, sdf_op, sdf_to_mask and flood fill; blur, dilate, distance, sdf, bevel, outlines, directional
  blur and normal from height give a circle in metres.
SHAPES AND REGIONS (metres): an SDF image holds the signed distance in metres in C (negative inside). tex_sdf_shape
  makes one; tex_sdf_from_mask measures one from any mask (threshold; sub-pixel accurate) · tex_sdf_op (offset grows,
  round / fillet round convex / concave corners, stroke = a band on the outline, invert, redistance) ·
  tex_sdf_boolean (union, subtract, intersect, xor with smoothness metres; morph) · tex_sdf_to_mask (fill, outline,
  bevel with profile linear/smooth/round/ramp, distance = the 0.5-at-the-edge encoding). From masks directly:
  tex_bevel (distance metres, > 0 inward, < 0 outward; profile) · tex_distance (grow a mask: gradient falloff or a hard
  grown edge; with input 1 its values bleed out from the mask, e.g. per-tile colours into the gaps) ·
  tex_flood_fill (the separate tiles of a mask: random grey, random colour, a gradient across each tile (angle,
  angle_random), bbox_size in metres, position; layer id; stat tiles; random values stay with a tile at any resolution).
  Panels: plates = tex_sdf_shape {shape:"box", extent:[0.46,0.46], corner:0.025, tile:[2,2]} → tex_sdf_to_mask
  {mode:"bevel", width:0.012, profile:"round"} → tex_normal_from_height {depth:0.006}; rivets near the edges =
  tex_sdf_boolean(rivet grid, tex_sdf_op(tex_sdf_op(plates, offset -0.035), stroke 0.07)) {mode:"intersect"}.
BAKES (input 0 = mesh with non-overlapping uv in 0..1: uv_unwrap; input 1 = optional high-res mesh): bake_ao
  (samples, max_distance; white = open), bake_curvature (edges' dihedral angles within radius: 0.5 flat, bright convex,
  dark concave; layers convex/concave; creases where separate parts cut into each other count as concave too),
  bake_thickness, bake_position (bbox/uniform/world), bake_world_normal,
  bake_normal (tangent space from the high mesh along averaged-normal cage rays; cage distance), bake_height (high above
  low; layer distance in metres), bake_island_id (colour per uv island, layer id, stat islands), bake_mask
  (mask_group or a numeric attribute), bake_vertex_color (Cd + Alpha), bake_material (the material table: C = base colour,
  layers roughness and metallic, a 0/1 layer mat_<material> per material and kind_<kind> per kind; stat size = metres
  the image width covers). Shared: resolution (default 1024), supersample
  (1..4), padding (texels of edge dilation, default 4), group (prims to bake), keep_mesh (output the mesh too).
  With a high-res mesh: cage (search distance), cage_attrib (default "cage": a float prim/point attribute of the mesh
  that sets the cage per part, e.g. attrib_create {name:"cage", class:"prim", group:"@name=grip", value:0.03}),
  match_name (each named piece projects only onto the high prims of its name: parts sharing one atlas), and layer
  "missed" (1 where no high surface was found within the cage; stat missed) to see where to raise the cage.
  Rays and curvature run on the worker pool. The output is only the image unless keep_mesh.
MATERIALS: texture_to_material {material, base_color, normal, roughness, metallic, occlusion, orm} on input 0 (mesh
  with uv) + input 1 (merged images): writes "image:<name>" slots into the material table, assigns the material (all
  prims when new, else group) and carries the images. occlusion/metallic images are packed into "<material>_orm".
  The material node's *_map paths accept "image:<name>" as well.
LAYERS: tex_layers puts a layer stack on a bake_material base (input 0; mask images merged into input 1): layers: [{name,
  mask: "smoothstep(0.2, 0.5, edges_convex)", color: "#9a9a96" | [[0,"#5c2a14"],[1,"#9a4a20"]] with color_by: "grain" (a
  noise image), color_mode, opacity, roughness, roughness_offset, metallic, height (metres), signed}]. A mask is an expression
  over the layers of the images in both inputs: an image's main layer is a variable named like the image, the others
  <image>_<layer> (base_kind_painted_metal, edges_concave), a colour layer also <name>_r _g _b _a; the wrangle helpers and
  graph vars are there. An image must not be called like a helper (noise, fit …). signed: true reads the mask as -1..1 for
  roughness_offset and height (bumps and dents, rougher and smoother, from one mask). It writes <name>_base_color,
  <name>_normal, <name>_orm and <name>_height on the covered texels only and pads them last; the normal reads the base's
  texel layer (bake_material writes it: metres per texel along u and v) and stays on one uv island; without that layer give
  size = metres the image width covers (bake_material's stat size), and a layer with a height refuses until one is given.
  texture_to_material {base_color:"<name>_base_color", normal:"<name>_normal", orm:"<name>_orm"} makes the material. The
  material node's kind param (painted_metal, cast_metal, galvanised, bare_steel, stainless, plastic, rubber, concrete,
  painted_wood, decal, keep) is stored in the table; bake_material resolves a kind from its kinds param, then the material's
  kind, then the material's whole name (painted_steel, rubber, label …) and writes kind_<kind> layers. bake_material reads
  base colour, roughness and packed orm maps (image: references the geometry carries) but not a normal map or the occlusion
  of an orm map (a warning names them; give tex_layers an occlusion expression). tex_channel packs to the largest input (warns).
CUTOUTS: tex_crop extracts a top-left pixel rectangle (all layers), optionally resizes. trace_image reads alpha
  or a selected channel into closed XY curves, including holes; fill builds faces. Restore UVs after fill using
  uv_project {method:"planar",axis:"z",scale:[width,width*imageHeight/imageWidth]} BEFORE deforming.
  tex_pack items:[{name:"leaf",maps:{color:"leaf_color",normal:"leaf_normal"}}] creates aligned atlas images and
  placement points: name, rect [x,y,w,h], uv_offset, uv_scale. In a vertex wrangle, read these from input 1:
  atlasUV = localUV * uv_scale + uv_offset. Output points follow items order. No rotation or automatic downscale.
  tex_dilate pads nearest valid pixels; alpha stays unchanged by default. For grey/data maps supply an explicit
  validity mask (same size). Pack padding reserves empty gutters; dilate supplies the edge values.
  material {alpha_mode:"mask",alpha_cutoff:0.5,double_sided:true} BEFORE texture_to_material enables cutouts.
  Omitted/auto alpha mode blends only for scalar alpha < 1; vertex Alpha (COLOR_0.A) is data and never changes it.
  Complete example: help {examples:["image_cutouts"]}; workflow and layout contract: docs/image-cutouts.md.
SEE IT: render of a geometry holding only images shows the "texture" view; render {texture:"<image>"|"image/layer"|
  "<material>"} adds the view (a material shows its maps as a labelled strip); render {textures:true} samples base
  colour maps on the mesh (texture × Cd, like glTF). inspect lists every image with size and per-layer ranges.
EXPORT: glb/gltf embed the image textures as PNG (ORM = occlusionTexture + metallicRoughnessTexture); usda writes
  <name>_textures/<image>.png next to the file (ORM through orm_map r/g/b); format "textures" writes every image as
  <dir>/<image>.png (layers: ["id"] or ["*"] for extra layers; "*" leaves out the bakes' texel layer, and the island layer is a 16-bit grey, island number + 1); json keeps images losslessly; geo/obj/… skip them.
RECIPE (brick wall + worn crate; tileable stone, wood and metal from texture nodes: help {examples:["material_set"]}):
  bricks = tex_pattern {pattern:"bricks", count:[4, 12], bevel:0.15, texture_size:1.6} · ids = tex_output(bricks) {layer:"id"}
  color = tex_blend(tex_colorize(grain mortar greys), tex_colorize(ids, brick reds), bricks as mask)
  normal = tex_normal_from_height(bricks) {depth:0.035} · crate: uv_unwrap → bake_ao + bake_curvature →
  tex_output layer "convex" → tex_blend subtract noise → tex_histogram_scan {coverage} = edge wear →
  tex_blend(wood, paint, wear) → tex_channel(ao, rough) = ORM → texture_to_material {base_color, orm}.
  Detail on a bake: grain = tex_noise {feature:0.0167, texture_size:<the bake's stat size: the metres its width covers>}
  → grain_n = tex_normal_from_height {depth:0.0003} → tex_normal_blend(baked_normal, grain_n) {mode:"rnm"}.
RECIPE (worn painted metal from texture nodes only; the metal of help {examples:["material_set"]}): plates and rivets → height →
  normal, tex_ao · edge wear = tex_curvature(normal) layer convex × tex_grunge chips → tex_slope_blur {mode:"max"}
  (ragged) → tex_histogram_scan {coverage:0.07} · steel = tex_directional_blur(fine noise) under the paint · per-plate
  paint = tex_flood_fill(plate mask) → tex_histogram_range → tex_colorize · rust runs = tex_directional_blur(rivet
  mask) {angle:-90, symmetric:false} × tex_grunge {style:"leaks"} · ORM = tex_channel(ao, roughness, metallic).`,

  loops: `FOREACH LOOPS
{"type": "foreach", "in": ["lots"], "params": {"mode": "prims", "body": {
   "nodes": {
     "lot":  {"type": "input", "params": {"index": 0}},
     "bldg": {"type": "extrude", "in": ["lot"], "params": {"height": "=2 + rand(iteration, 7) * 10"}}
   },
   "output": "bldg"}}}
Modes: pieces (by piece_attrib or connectivity) · prims · points · count (N times; feedback:true chains results).
Body input index 0 = current element/piece (or the previous result with feedback); 1 = whole input; 2 = foreach input 2.
Vars in the body, by their bare name in "=expr" params and code: iteration, numiterations, value, attr (the element's
attributes, e.g. "=attr.height"), parent vars.
Results are merged (or the last one with feedback). Identical iterations are cached.
For feedback over animation frames (growth, accumulation) use solver instead (help topic "time").`,

  instancing: `PACKED PRIMITIVES (instances)
A packed prim is one point (the anchor: P = instance position) + one prim that references a shared source geometry with a
3×3 rotation·scale. A million trees = a million points + one small mesh. world = translate(anchor P) · transform · source.
Make them:
  copy_to_points {pack:true}   one instance per template point (orient | N+up, rot, pscale, scale, pivot, trans as usual);
                               template point attributes go onto the anchors. Variants: variants "name" (split the source
                               by prim name) or "piece" (connectivity), the point attribute variant_attrib picks one
                               (string name or int index), e.g. trees = merge of named tree meshes.
  pack {by: connectivity|name|attrib|all, pivot}   pieces → instances; identical pieces share one source;
                               constant name/Cd/material per piece move onto the instance.
  file *.glb                   EXT_mesh_gpu_instancing comes in packed (instancing:"expand" for real geometry).
  file *.csv / *.json          a placement list (P, yaw, pscale, a piece name per row) as the template points: help
                               topic "recipes", 15 (instance a placement list).
  copy_to_points and pack keep a source's detail "source_name" or set it from the variant or node name (numbered for
  several sources without variants).
Nodes that KEEP instances (work on anchors / packed prims): transform (also rotates/scales each instance), match_size,
  copy_xform, copy_to_points, merge, switch, null, foreach (pieces/prims/points: one iteration per instance), solver,
  graph_ref, file, delete (not edge dissolve), group, group_*, attrib_* (create, randomize, promote, delete, rename,
  copy, transfer, array, noise), color, material, sort, wrangle (points/prims/detail; vertices unpacks), script, pack,
  unpack, bound (box of the instances), rest, and deformers that move points (noise_displace, jitter, twist, bend,
  taper, soft_transform, lattice, path_deform, point_deform): they move the anchors, i.e. whole instances.
Every other node (boolean, subdivide, scatter, normal, measure, uv_*, …) gets the instances UNPACKED automatically,
  with a warning "unpacked N instances for <node>" (cached, so it happens once). Add an unpack node yourself to choose:
  unpack {group, transfer_attributes:"name Cd material piece", limit, piece_attrib, recursive}.
  Anchor attributes are copied onto the unpacked geometry only where the source has none (Cd: in any class), so a
  source's own colours win and an anchor Cd tints colourless sources.
Read them: primintrinsic(0, "bounds", pr) in a wrangle (or primintrinsic('n', pr, 'bounds') in an expression) is the
  instance's world box [xmin, xmax, ymin, ymax, zmin, zmax], computed when read; "packedbounds" is the source's own box;
  "transform" is the 3×3 rotation·scale and "packedfulltransform" the 4×4 with the anchor position as its last row, both
  row-major for row vectors (p' = p · M + t); "typename" is "PackedGeometry". Sit every instance on the ground:
  wrangle {run_over:"prims", code:"const b = primintrinsic(0, 'bounds', @primnum), pt = primpoints(0, @primnum)[0];
  const p = point(0, 'P', pt); p[1] -= b[2]; setpointattrib(0, 'P', pt, p);"}
See them: render draws instances (an evenly spread subset above 600k triangles, with a note "rendering 9.5k of 30k
  instances"); inspect/build summaries say "packed: N instances of K sources (M triangles expanded)".
Export: glb/gltf → EXT_mesh_gpu_instancing (one mesh + node per source,
  TRANSLATION/ROTATION/SCALE per instance, with custom_attribs:true the anchor attributes as _NAME instance accessors
  (Cd → _COLOR); shear is approximated with a warning; the instanced mesh holds the source's polygons, as
  readers instance triangle meshes only: its polylines and loose points are written as copies, its scene empties are left
  out with a warning); usda → one PointInstancer (prototypes = sources, protoIndices,
  positions, orientations, scales, ids, velocities, with custom_attribs:true primvars per instance); geo → Houdini PackedGeometry prims sharing embedded sources;
  csv / points.json → one row per instance (instance stream: Position/Rotation/Scale or P/orient/scale, Mesh column)
  + <name>.meshes.json + one GLB per source; json keeps them losslessly; obj/ply/stl expand them (warned).
  Packed source names come from a single prim "name" value, then detail "source_name", then source_<i>, and are made safe and unique.
  instancing:"expand" (export option) always writes real geometry (instances:"expand" for csv/points.json only).
  Unreal: instances.csv + meshes for PCG / ISM, or glb instances where the importer supports EXT_mesh_gpu_instancing;
  USD PointInstancer → HISM.
IDENTITY THROUGH INSTANCES AND EXPORT (which lot, edge or source layer an instance came from): plain attributes carry it.
  Use ints for ids engines read (a wrangle's "@lot_id = …" makes a float: write "i@lot_id"); strings read as text in
  csv, points.json and usda.
  source layer  tag each layer before the merge: wrangle {run_over:"prims", code:'s@source = "parcels"; i@lot_id = @primnum + 1;'}
                (merge gives "" or 0 to the inputs that lack the attribute)
  lot → points  scatter copies the lot's prim attributes onto its points (with sourceprim); points_along_curve copies
                a curve's onto its points (one polyline per edge with "i@edge_id"); resample and ends keep them
  → instances   copy_to_points {pack:true} puts every template point attribute on the anchors (lot_id, edge_id, source);
                pack carries only its "carry" list (default "name Cd material"): pack {carry:"name Cd material lot_id edge_id source"}
  ← unpack      copies the anchor attributes in its transfer_attributes (default "name Cd material piece") onto the
                unpacked points where the source has no attribute of that name: unpack {transfer_attributes:"name Cd
                material piece lot_id edge_id source"} (or "*"); the others are not on the result
  export        csv / points.json: one column per anchor attribute (the attributes option can pick). glb/gltf with custom_attribs:true: _LOT_ID,
                _EDGE_ID … per-instance accessors of EXT_mesh_gpu_instancing (a string is an index into the node's
                extras.topotopo.instanceAttributes._SOURCE.strings). usda with custom_attribs:true: primvars:lot_id per
                instance (strings as string[]). geo and json keep every attribute. Check: inspect lists the anchors'
                attributes; a csv export shows the values.
Example (forest): terrain → mask → scatter → orient → prune → copy_to_points {pack:true, variants:"name", variant_weights}
  with trees = merge of three meshes named pine/fir/oak (a whole forest: help {examples:["forest_on_terrain"]}; help topic "pcg").`,

  rbd: `RIGID BODIES: SETTLE AND STACK (Houdini RBD drop / settle, Rapier physics; category "sim")
Use it when placed pieces must rest physically: rocks on a terrain, props on a floor, crates in a pile, a container filled.
  rbd_settle {in: [pieces, collision?]}   every piece falls under gravity and comes to rest; the output is the input with
                                each piece moved rigidly (packed input stays packed: only anchors and instance transforms change).
  rbd_stack  {interval, order, lift}       the same, but pieces drop one at a time (every interval steps), each lifted
                                above whatever is already under it: give crates the SAME position and they pile up.
PIECES (input 0): every packed prim is one piece (copy_to_points {pack:true} or pack); its convex hull is computed once per
  source and shared by all instances (fast: 1,000 pieces in about 1–3 s). Polygons are grouped by pieces: auto = prim
  attribute piece, else copynum (unpacked copy_to_points), else name, else connected parts; or connectivity / name /
  attrib + piece_attrib. Points shared by two pieces are split. Pieces must NOT start inside each other or the ground
  (they are pushed apart violently; a warning counts them): lift the template points (transform translate [0, 1, 0]),
  space them (scatter min_distance), or use rbd_stack.
COLLISION (input 1): terrain mesh, heightfield, container, settled pieces from an earlier rbd node (merge them): exact
  triangles, static. Not connected: a ground plane at y = ground (ground_plane on adds it to input 1 too; connected but
  without polygons or heightfields: nothing to land on, with a warning).
ATTRIBUTES IN: active (prim or point int, default 1) = 0 → the piece stays put but others collide with it; v (m/s) and
  w (rad/s) on the points (anchors) = initial velocity. OUT (points; packed: anchors): v, w, settled (0/1), contacts
  (how many colliders touch it), group "fallen" (fell off the collision geometry; delete_fallen removes them).
PARAMS: collision_shape convex_hull | box | sphere | mesh (exact triangles, static pieces only); hull_points (64: hulls
  of smooth pieces are reduced, pieces may sink in by a few % of their radius; 0 = exact); friction 0.7, restitution 0,
  density, gravity; duration (s, upper bound: the simulation ends once every piece has stayed below sleep_threshold
  for 0.5 s), steps_per_second 60; angular_damping 0.5 (stops round pieces rolling forever) and rest_damping (damps
  pieces that are nearly at rest so wobbling ends); seed + jitter (a tiny random start offset/tilt that breaks
  perfectly symmetric stacks, deterministic); max_pieces guard; keep_packed.
DETERMINISTIC: same inputs + params + seed → the same result, bit for bit (Rapier's WASM build; bodies are inserted in
  a spatial order, so the input order does not matter). A different Rapier version may settle differently.
TIME: by default the node ignores the frame and shows the settled result on every frame. animate:true shows the
  simulation at (frame - start_frame) / fps seconds; cooking a later frame resumes the previous frame's world.
STATS: the build/inspect report lists steps, sim_time, pieces, settled, fallen per rbd node; warnings say when pieces
  started overlapping, fell off, or were still moving at the end (raise duration or angular_damping).
Example: rocks on a terrain, then a crate pile on the terrain and the settled rocks:
  "rocks": {"type":"copy_to_points","in":["rock","pts_lifted"],"params":{"pack":true}},
  "settled": {"type":"rbd_settle","in":["rocks","terrain"],"params":{"delete_fallen":true}},
  "ground2": {"type":"merge","in":["terrain","settled"]},
  "crates": {"type":"copy_to_points","in":["crate","same_spot_x16"],"params":{"pack":true}},
  "pile": {"type":"rbd_stack","in":["crates","ground2"],"params":{"interval":30}}   (rbd_stack in a whole scene: help {examples:["fracture_settle"]})`,

  pcg: `PCG: SCATTERING AND INSTANCING (Houdini scatter/copy toolkit, Unreal PCG point filters)
THE CHAIN
  mask (0..1 point attribute from features) → scatter {density_mask:"mask"} → orient (frames, random yaw/tilt/scale)
  → prune (overlaps, density, expression, keep-out geometry) → copy_to_points {pack:true, variants, variant_weights}
  → export glb (EXT_mesh_gpu_instancing) / usda (PointInstancer) / csv {pcg:true} (Unreal PCG point stream, help "export").
  Points carry everything as Houdini attributes: P, N, up, orient, pscale, scale, Cd, name, variant, seed, mask, cluster.
mask {by, min, max, falloff, ramp, invert, combine, name:"mask"}: v = feature; 1 inside [min, max], linear fade over falloff.
  by slope (degrees from up; default 0..30 = gentle) | height (metres along up) | curvature (1/m, + convex, − concave)
  | occlusion (0..1 AO, samples) | distance (metres to input 1: mesh, curve or points) | direction (degrees between N and
  direction) | noise (0..1, frequency, octaves) | attribute (source_attrib) | group (pattern) | inside (input 1 closed mesh;
  falloff = soft edge outside). combine replace | multiply (and) | max (or) | add | subtract | min with the existing mask.
  Chain masks: {by:"slope", max:25, falloff:10} → {by:"distance", min:5, max:1e9, falloff:3, combine:"multiply"} (input 1 = road).
  Point clouds without N take slope/direction/curvature/occlusion from the surface in input 1.
attribute_from_map {path, projection:"uv"|"xz"|"xy"|"yz", size, center, channel, remap, name}: PNG → point attribute
  (density maps, masks, Cd). xz = top view, image spans size × size around center (same layout as heightfield png16).
scatter: generate_by count (exactly count) | density (density × density_scale per m² × weight) | auto (legacy: density > 0 →
  density, else count). weight = density_attrib (point/vertex/prim, ≥ 0) × density_mask (0..1). relax (blue noise, follows
  the weights), relax_iterations (Lloyd-style push-apart on the surface), min_distance (exact), max_per_prim,
  emit_attributes ("*": point/vertex attributes interpolated, prim attributes copied; "^uv" excludes), write_primuv
  (sourceprimuv), write_seed (int seed). Curves: mode curve; volumes: mode volume. The input N is carried; write_normals
  writes the surface normal (curve tangent) when the input has none.
  N on points orients copies (+Z along N), so delete it or set orient/up when instances should stand upright.
  backend auto (default) uses WASM when already loaded, otherwise JS; kernel loads WASM, js forces the reference path.
  Elimination, ordered minimum-distance rejection (including per-prim caps), and surface relaxation have Rust kernels.
  min_distance can reduce the count; blue-noise elimination alone is not a hard separation constraint.
orient {mode, align_axis, upright, random_yaw, tilt, scale_min/max, scale_attrib}: writes orient + N + up (+Z = N, +Y = up,
  as copy_to_points reads them). mode normal_up (point N/up) | surface (normal of input 1; snap) | curve_tangent (nearest
  curve of input 1, rotation-minimising up) | direction | look_at (target) | random (axis, max_angle).
  Trees/rocks on terrain: {mode:"surface", align_axis:"y"} (up follows the slope) or {mode:"direction", random_yaw:[0,360]}
  (upright). Posts along a sloped road: {mode:"normal_up", upright:true} after points_along_curve.
points_along_curve {spacing | count | mode subdivision/at_points, start_offset, end_offset, jitter, side_offset, both_sides}:
  curveu, tangent = N, up (RMF), orient, curve_id, side; Unreal PCG Spline Sampler.
prune {mode}: overlap (spheres radius × pscale, priority largest | smallest | random | order | attribute: none overlap) |
  density (keep with probability attrib × fraction) | expression ("@mask<0.5" removed) | near_geometry (within distance
  of input 1, inside its closed polygons). invert keeps the others.
cluster {method kmeans (count, iterations) | radius, center, color}: int cluster per point; color:true for a debug render.
copy_to_points: variants "name"/"piece" + variant_attrib or variant_weights [3, 1, 1] (seeded weighted pick).
  For name variants, a point string picks the exact piece name and an integer indexes names from zero in text order
  ("barrel" < "crate" < "lamp", so 1 picks "crate").
  scale_attrib (e.g. "mask": bigger where the mask is high), rotate_attrib (float yaw degrees, vec3 Euler, vec4 quaternion).
  pack:true for anything above a few thousand copies.
Houdini ↔ Unreal PCG: mask ≈ Density Filter inputs / Mask by Feature; scatter ≈ Surface/Spline/Volume Sampler; orient ≈
  Transform Points; prune ≈ Self Pruning / Density Filter / Difference; copy_to_points pack ≈ Static Mesh Spawner.
Example: help {examples:["forest_on_terrain"]} (slope and noise masks → heightfield_scatter → packed trees and rocks, off steep ground).`,

  curves: `CURVES (polylines and Bezier / NURBS spline prims)
straight_skeleton {mode skeleton|offset|roof, distance, pitch, pitch_attrib, height_cap, group}
  Closed XZ polygons with contained holes; skeleton outputs lines with prim kind (0 skeleton, 1 contour).
  offset uses positive distance inward and negative outward; roof uses degrees and prim edge provenance.
  WASM loads lazily through the host. topotopo/architecture/roof_skeleton is the roof on a footprint input, with overhang and thickness.
Polylines are open prims of points; closed curves are polygons (faces). Spline prims are Houdini's Bezier/NURBS curves:
  the prim's points are its CONTROL POINTS (CVs) and the curve is evaluated exactly wherever it is needed.
  bezier {points, order, closed, weights}   segments of order CVs sharing their ends: 7 CVs of order 4 = 2 cubic segments
                                            (CVs 0-3, 3-6); closed: segments × (order-1) CVs. order 4 = cubic.
  nurbs {points, order, closed, knots, parameterization, weights, fit}   clamped open curves start/end on their end CVs;
                                            fit:true passes THROUGH the points (CVs computed). knots [] = automatic.
  Attributes: prim spline_order, prim float[] knots (NURBS), point Pw (weights, default 1). Point attributes on CVs
  (Cd, width, pscale) blend along the curve with its basis weights.
Which nodes see the spline itself: transform and every deformer move the CVs (the curve follows, like Houdini);
  attribute/group/delete/merge/copy/wrangle/script/pack nodes work on the CV points; resample samples the TRUE curve
  evenly by arc length (treat_splines "control_polygon" = the CV hull); carve, ends, sweep, polywire, offset_curve_3d,
  project_curve, curve_attribs evaluate it themselves. EVERY OTHER node gets polylines automatically, with a warning
  "converted N spline curves to polylines for <node>" (adaptive: chords within 1/2000 of the curve size). To choose the
  resolution put convert_curve {to:"polyline", tolerance | segments per span} or resample before such nodes.
  render draws the evaluated curves; export writes polylines (json keeps splines).
Nodes:
  convert_curve {to: polyline|bezier|nurbs, order, fit, tolerance, segments}   spline → polyline evaluates; bezier ⇄
      nurbs is exact; polyline → spline uses the points as CVs, or passes through them with fit:true.
  spline_fit {tolerance | cv_count, smoothing, order, output nurbs|polyline}   least-squares NURBS through ordered points:
      denoise GPS-like / jittered polylines, compress dense curves (prim fit_error = largest deviation).
  curve {points, corner_radius, corner_segments}   corner_radius rounds corners as you draw: one radius, or one per point
      (0 = sharp), e.g. [0, 0.004, 0.004, 0]; a point that is not [x, y, z] (NaN, null) is an error naming it.
  fillet_curve {radius, type round|chamfer|bezier, segments, group (corner points), angle_min, clamp}   rounds polyline
      corners in 3D (new points in point group "fillet").
  offset_curve_3d {distance, lift, frame rmf|plane, up, corner mitre|round|bevel, both}   parallel curves in 3D:
      rails, kerbs, lanes (both:true = two rails, prim side ±1; frame "plane" keeps them level). offset_curve is the
      2D (Clipper) grow/shrink of CLOSED flat shapes; on a flat OPEN path it makes a strap outline (width 2 × distance,
      cap butt|round|square): offset_curve → extrude for a flat band; sweep {shape:"rect", size:[w, h]} for one that
      follows a 3D path.
  loft {sections, resample auto|length|none, caps}   skins through the curves in prim order, or through copies of ONE
      profile placed by sections [{offset, scale, rotate}, ...]; sections with the same point count join point to point
      (insets keep their corners), closed sections are turned to the first one's winding; closed results face outward.
  revolve {axis, origin, angle}   lathe about any axis line; draw the profile in a plane that holds the axis.
      angle [a0, a1] turns right-handed about the axis (plan angle of the result = -a); caps only for closed profiles and
      then always outward; an open profile gives an open surface, flip reverses it. extrude plane: xz along +Y, xy along +Z,
      yz along +X. sweep end caps are perpendicular to the path (a tilted last segment tilts the cap). grid_split splits
      quads only: cut first (boolean leaves n-gons), then split.
  shape2d capsule | slot   a stadium (rect with half-circle ends) in size; extrude for a slot cutter.
  project_curve (curves, surface | heightfield) {mode direction|closest, direction, spacing, lift, misses}   drapes a
      curve onto terrain; spacing resamples first so it follows the bumps; writes point hit and N (smooth normals).
  curve_attribs {curveu, arclength, tangent (tangentu), frame (N = tangent, up), curvature, segment, ramp_attrib + ramp}
      e.g. ramp_attrib "width" + ramp [[0,0.3],[1,0.05]] → polywire tapers; frame:true → copy_to_points aligns copies.
Recipes:
  Road on terrain: nurbs {points, fit:true} → project_curve (terrain) {spacing:0.3, lift:0.1} → wrangle "@up = @N;"
    → sweep {shape:"ribbon", radius:1.2}. (On a heightfield: heightfield_path cuts the road into the terrain.)
  Handrails: curve (corners) → fillet_curve {radius:1.5} → offset_curve_3d {distance:0.7, lift:0.9, both:true,
    frame:"plane"} → sweep {radius:0.04}; posts: resample the rails {length:1.5} → copy_to_points a thin box.
  Letter / logo outline: bezier {closed:true, points} (+ inner contours for holes) → convert_curve → extrude.
  Cable with sag: nurbs {points:[a, mid lowered, b]} → resample {length:0.05} → polywire; taper with curve_attribs.
A railing and pipes along a filleted path: help {examples:["rail_along_curve"]}.`,

  particles: `PARTICLES (Houdini POP network in one node; category "sim")
{"type":"particles","in":["emitter","collision","field"],"params":{...}}: inputs 1 and 2 are optional.
EMIT: every point of input 0 emits emit_rate particles per step (0.25 = one every 4 steps; per-point random phase);
  emit_all: one per point at time 0 (emit_rate 0 = a single burst). Start velocity = point v + speed × point N (+Y without N)
  + a random vector up to velocity_var. Point attributes and groups (Cd, pscale, custom) are copied at birth; a point id seeds
  that point's random stream. life (s, 0 = forever) ± life_var; max_particles caps the particles holding a slot (birth to end of life);
  max_births (guard, 1,000,000) caps the births of one step and the births held at once (runs are simulated in batches).
FORCES (per step, dt = 1/(fps × substeps)): gravity; noise (m/s², noise_size m, curl:true = divergence-free swirls, noise_octaves);
  drag pulls the velocity toward the air velocity = wind + air fields (wind does nothing without drag); attract (spring 1/s²)
  to attract_point or, with attract_to:"surface", to the closest point of input 1.
FIELD (input 2): points with v (field_sample nearest | idw over field_neighbours, field_max_distance), a heightfield
  (-gradient of height: flows downhill) or an SDF volume (-gradient of the distance: toward the surface); field_mode force (an
  acceleration, × field_scale) or air (adds to the air velocity, acts through drag).
COLLIDE: floor:true (+ floor_height) and the polygons / heightfields of input 1; collide none | die | slide | bounce (bounce 0..1,
  friction = Coulomb μ). Particles collide as points (a 1e-5 × scene-size skin off the surface) or, use_pscale, as spheres.
OUTPUT: points with P v age life id (birth order) pscale + carried attributes; trails N (>= 2) keeps the last N positions per
  particle as an open polyline (point age at that position, curveu 0 tail → 1 head, prim id); output both | points | trails.
TIME: a cook at start_frame (default 1) runs "steps" steps; frame f runs steps + (f - start_frame) × substeps, each frame's state
  cached (stepping forward runs one frame; jumping back re-simulates from the latest cached earlier frame or the start).
  animate:false = always "steps" steps, time-independent. Same bits with or without the worker pool and however it is stepped.
RECIPES: fountain = one point, speed 6, velocity_var 1.3, life 3, floor:true, collide bounce, trails 6. Runoff on terrain =
  emitters scattered on ridges (heightfield_mask_by_feature curvature convex + heightfield_scatter), the heightfield as input 1
  and 2 (field_scale 3, drag 1.4), noise 4 curl, collide slide, trails 40 output trails, color ramp by age.
  Sparks: emit_all burst, velocity_var 5, life 0.5 ± 0.3, drag 1 (a burst with trails: help {examples:["sparks"]}). Swarm on a mesh: attract_to surface.`,

  assets: `ASSETS (reusable custom nodes, like HDAs)
Any graph with vars can be saved as a node type: assets {action:"save", name:"rock_cluster", from_graph:"main"}.
The graph's vars become parameters (add "params": {"var": {"desc": "...", "min": 0, "max": 1}} for docs/ranges).
Inputs: put {"type":"input","params":{"index":0,"label":"surface"}} nodes in the graph.
Then use it like any node: {"type": "rock_cluster", "in": ["terrain"], "params": {"count": 50}}.
Assets are stored as JSON in the package's assets/ folder and load on startup; list, get and delete work on them.
Ready-made generators are TopoTopo's own packages, used by full name (help topic "packages"): walls, houses, roofs,
stairs, rocks, trees, props and roads such as {"type": "topotopo/architecture/stairs", "params": {"steps": 12}}. To
change one: assets {action:"fork", name:"topotopo/architecture/stairs", to:"my_stairs"} copies the output's graph into
the package's assets as my_stairs (an output whose graph names the package's other outputs adds the built-in package to the package);
assets {action:"get", name:"my_stairs"} shows it, assets {action:"save", name:"my_stairs", graph} writes it back, and
{"type": "my_stairs"} uses it.`,

  packages: `PACKAGES (a package uses another package's published outputs by name; help topic "workspace": the three words)
A published package has a full name and versions. Its author names it once in its manifest, <id>.topo, "name":
"owner/name" (lower-case letters, digits, - and _; the owner "topotopo" is reserved for TopoTopo's own), and publishes:
  workspace {action:"publish", dry_run:true}               CLI: topotopo publish [folder] --dry-run
  workspace {action:"publish", note:"taller pines"}        CLI: topotopo publish [folder] --note "taller pines" [--big]
Publishing is permanent: run the dry run, show it to the person, and publish when they say so.
A graph uses an output of a package as a node type; "owner/name" alone is the package's default output:
  {"type": "studio/trees/pine", "in": ["ground"], "params": {"height": 6}}      {"type": "studio/trees"}
Its params are the vars of the output's graph that its node reads, with their "params" declarations (ranges clamp
with a warning, or fail in a "strict" graph; options are checked), and its inputs that graph's input nodes. help {nodes:["studio/trees/pine"]} gives them with the
version and its note, also for an output search found in a place the package looks in but does not use yet (read there,
nothing copied); catalog {category:"package"} lists the outputs of the packages in use and TopoTopo's own.

FILES USED BY PATH (the person's own files, live, no versions): workspace {action:"use", path:"../houses/houses.topo"}
(CLI: topotopo use ../houses/houses.topo) writes "files": {"houses": "../houses"} into the manifest; the graphs name that
file's assets "file/houses/<asset>" ("file/houses" for its default), each node a placed copy with its own params, the
params it does not set following the other file. A save in that file reaches every cook here (the editor cooks again by
itself). Use it for a map that places the houses and landscape the person made in other files; a package that
publishes versions cannot use files by path. remove {package:"file/houses"} stops once no graph names it.

WHAT A PACKAGE PUBLISHES: every named output ("outputs") of every graph in graphs/ but those marked "publish": false
(viewer-only previews), and the default output: the output node ("output") of the graph the manifest shows ("graph"),
which must be set. Output names follow the same rule as the package name and are unique in the package. A graph that
holds several outputs gives each the vars its node reads: publishing warns about an output that does not read some of
its graph's vars (they are not its params; give it a graph of its own for params of its own).

WHAT AN OUTPUT IS: its kind, its tags and its description, which search, the catalog and help show.
  "outputs": {"pine": {"node": "out", "label": "Pine", "kind": "mesh", "tags": ["conifer", "low-poly"], "description": "…"}}
- kind: mesh, instances (packed), points, curves, terrain (heightfields), textures (images alone), material (materials
  and their maps, no geometry: help topic "materials"), volume, or scene (several of these: a street with its lamp
  posts as instances). A mesh that carries scene_null sockets is a mesh: the
  sockets are part of a mesh asset, and scene means several kinds of geometry together. Publishing cooks every output
  and records the kind it cooks to. "kind" pins it: publishing blocks when the output cooks to another, and build, edit
  and the viewer warn before that. A kind not on the list is an error wherever the graph is read.
- tags: free words search finds the output by: lower-case letters, digits and -, starting with a letter or digit, at
  most 64 characters, at most 16 per output, each once ("low-poly", "street-furniture"); a malformed one is an error. A
  package's own "tags" in its manifest stay the web app's; search matches both.
- description: the output's "description", else its graph's "description" (a built-in package's outputs, one graph each, need no
  more). The default output carries the tags and description of the named output it is, if any.
Every listing says an output's kind and tags the same way: mesh [conifer, low-poly].

OUTPUTS OF THE SAME PACKAGE: a package's graphs and assets name its own outputs by full name, as they name another package's: a built-in package
whose pieces build on each other, a house of the package's walls ({"type": "studio/house/wall"} in the house's graph). They
resolve to the same version, with no entry in "uses"; in the package that publishes versions, to its graphs as they are now
(its working folder), and in a followed working folder to that folder. Outputs that name each other in a loop (a names
b and b names a, or a names itself) do not resolve, and publishing refuses them.

VERSIONS: big.small from 1.0, each a folder versions/<version>/ in the package that is never written over: <id>.topo,
graphs/, assets/, inputs/, the copies the package uses (packages/) and version.json (the note, the time, a hash of every
other file, each output's graph, node, kind, tags, description, params and inputs). The hash reads text files with LF
line ends, so a checkout that turns them into CRLF changes nothing; binary files count as they are. exports/,
attachments/ and other files are not part of a version. The number comes from the version before: big (2.0) when
something a user relies on goes away or means something else (an output removed, renamed or marked "publish": false;
an output of another kind; a param removed, renamed or of another type; a narrower range; a removed option; an input
removed or moved), small (1.4) for everything else (new outputs, params, options and inputs, wider ranges, other
defaults, labels, tags, descriptions, a kind pinned or unpinned that stays the same, any change to the geometry).
big:true (--big) marks a version big when its meaning changed in a way the tools cannot see (a model that now faces
another way).
PUBLISHING goes in steps and stops at the first that blocks, so each problem is said once, at its cause, and a version
number only for what would publish: (1) what the package declares: its name, the note, its outputs (names, kinds,
tags, descriptions, clashes, the default output), loops, files it cannot read, its copies (none missing or edited by
hand), a package this session follows; (2) every output cooked as a package that uses this one cooks it, in the
package's own scope: one that does not cook, cooks to nothing or to another kind than pinned blocks; a warning is said
once, under the output it belongs to (not again under a line-up that cooks it); (3) nothing changed since the last
version blocks; (4) the number, the changes and the warnings: an output without tags or a description, one that does
not read some of its graph's vars, an output of another kind than before, URLs and files outside the package that its
nodes read (a version holds no copy of them) and a version above 50 MB. A DRY RUN, workspace {action:"publish",
dry_run:true, note?, big?} (CLI: topotopo publish --dry-run), goes through every step and writes nothing.

USING PACKAGES: the manifest's "uses" holds the version the package uses of each ({"studio/trees": "1.3"}), and packages/
its own copy of each, and of the packages those use, flat: packages/<owner>/<name>/<version>/, each version once, with
packages/lock.json (each copy's hash, where it came from, its own uses). The copies are committed with the package,
so it cooks anywhere without the libraries, and what it uses never changes by itself; a copy edited by hand is warned
about, and the warning goes once the copy is restored. init writes a .gitattributes that keeps versions/ and packages/
byte for byte, and a new package's .gitignore covers exports/ (files the graph can make again), packages/.cache.json
(the hashes of the copies' files, kept between runs) and packages/.lock (held while package commands write).
IN A WORKSPACE (a folder tree with a .topows file; CLI: topotopo workspace init): its packages share one copy
of each package version, in topotopo-packages/ beside that file, whose "uses" names the version the whole workspace uses.
A first use in any of its packages adds the package there; Update compares every place every package uses it and
changes them all; remove is refused while a package still names it. A package that publishes versions keeps its own "uses"
and copies, which are published with it. workspace init moves the copies of the packages inside that kept their own
(two packages that used different versions get the newer, said).
WHERE A PACKAGE LOOKS: in a workspace, in the workspace itself (every folder with a .topo file), then in the shared
libraries the workspace's file lists ("libraries": ["props", "../shared/materials"]: registered names, or paths written
from the workspace to folders outside it), in order; outside a workspace, in the library the package is in (read from
its own checkout, so its siblings come from the same worktree), then in every other registered library. Then, always,
in TopoTopo's built-in library, "topotopo" (no other library takes that name), which alone holds the packages named
"topotopo/…": TopoTopo's own packages, which a package uses, copies and locks like any other; a newer version a
TopoTopo release brings shows as an update. A name comes from the first place that has it, and the same name in a later
place is not used (said); two folders of one place publishing one name leave it out, naming both. An entry of
"libraries" that does not work (no such folder, a name not registered, a package's folder, a folder inside the
workspace) is reported, and the others still count. The tools never list a library by themselves: workspace
{action:"libraries", add} (CLI: topotopo workspace library add|remove) does it when the person names one. A package
manifest lists no libraries ("libraries" there is refused, saying where each entry goes). Only a package's graphs use packages: in a folder that
is none, naming one fails and says so, and workspace {action:"init"} (CLI: topotopo init) makes it a package, when the
person says so. Run topotopo init --example <name> [folder] to start with an example in graphs/main.json and install
the packages it uses. Add --name owner/name if you plan to publish the package.
- First use: a build or edit whose graph names a package this package does not use yet adds its newest version once the
  graph validates (a graph they reject adds nothing and writes nothing), and the response says so. A dry run (build
  {dry_run:true}) checks the graph against that version, read where its place holds it, copies and writes nothing,
  and a note says what build or edit would add. A graph-file cook (topotopo graph.json) adds it too and says so;
  --locked fails instead, for a build machine. workspace {action:"use", package:"studio/trees", version?} adds one
  explicitly. The CLI can add several in order (topotopo use topotopo/street topotopo/nature [folder]). An existing
  folder can come last. Pass --version to request the same version number for every name. workspace {action:"remove", package} (CLI: topotopo remove) drops
  one no graph of the package names any more, with the copies nothing else uses.
- workspace {action:"packages"} (CLI: topotopo packages) lists what the package uses, one line each (version, outputs, up
  to date or "1.3 is out"), the other packages the places it looks in give (each with its place, and "also in …, not
  used"), the places, and what it could not check; at a workspace's root, the workspace's;
  {action:"packages", package:"studio/trees"} (CLI: topotopo packages studio/trees) shows one package: its versions and
  notes, its outputs with their kinds, tags, params and inputs.
- A package output cooks in its version's own scope: its own assets, graphs (graph_ref) and files (relative paths read
  the version's folder) and the versions it uses. Nothing leaks either way, and two versions of one package (one the
  package uses, one another package uses) cook side by side. Its result names the version's texture files by paths
  relative to the package's folder (absolute only for a followed working folder outside the package), so exports name
  no folder of this machine.
- Opening a package restores missing copies of pinned versions from the same libraries as use. In a workspace that
  shares copies, it restores the shared copies. If a copy cannot be restored, the error names the use command to try.
- Errors never guess: a package not in "uses" says how to add it, an unknown output lists the package's outputs, and in a workspace a package found only in a
  registered library the workspace does not list names that library and the command that lists it.

SEARCH: workspace {action:"search", query?, kind?, tag?} (CLI: topotopo search [words] [folder] --kind k --tag t, the
folder written as a path: ., ./forest, ../forest) looks through the newest version of every package in the places the
package looks in and TopoTopo's built-in library, and in a workspace the registered libraries it does not list. Every word of query
must start a word of an output's full name, label, description or tags, or of its package's title or tags
("tree" finds trees, not topotopo/street); kind and tag match exactly: {query:"conifer"}, {kind:"terrain"},
{query:"brick", tag:"masonry"}. Results come by place, in the order a lookup takes them (TopoTopo's built-in library
after them), each with its full name, kind, tags, label, version and description, and say whether the package can use
it: those of a place it looks in, yes (a graph that names one adds it); in a workspace, a registered library it does not
list only once the workspace lists it, and the result says the command that lists it.

TOPOTOPO'S OWN PACKAGES: four built-in packages in TopoTopo's built-in library, every one a package of the owner "topotopo"; their
outputs are listed by the catalog (category "package") and help even where the package does not use them yet:
  topotopo/architecture  wall_segment window_frame door_frame house stairs spiral_stairs railing pillar arch roof_gable
                         roof_hip roof_skeleton brick_wall tile_floor hex_grid_floor scaffold beam_truss
  topotopo/nature        rock cliff_block tree_lowpoly bush log forest_patch grass_clumps scatter_rocks
  topotopo/props         crate barrel pallet sandbag_wall pipe_run
  topotopo/street        road_strip lamp_post bollard bench sign_post fence cable
  {"type": "topotopo/architecture/stairs", "params": {"steps": 12, "style": "open"}}   {"type": "topotopo/nature/rock"}
  A built-in package's name alone ("topotopo/nature"), or its output "lineup", is its default output: its outputs side by side. Every
  output has a pinned kind (mesh; instances for scatter_rocks, forest_patch and grass_clumps; the nature package's line-up a
  scene) and tags (search {tag:"street-furniture"}, {query:"conifer"}, {tag:"low-poly"}). Pivots sit at the base (y = 0,
  Y up, metres; walls start at x = 0, roofs at the wall top); every piece has prim name and material. Outputs that
  follow a curve (railing, fence, pipe_run, road_strip) take the curve as input 0, those that dress a surface
  (scatter_rocks, forest_patch, grass_clumps) the surface; unconnected they build a default one. Those three output
  packed instances. A built-in package's pieces build on each other (house is its own wall_segment and roof_skeleton).
  A first use copies the built-in package into the package that uses it, as for any other, and a newer version a
  TopoTopo release brings shows as an update. In an installed TopoTopo they have no working folder to follow;
  TopoTopo's repository publishes them.

FOLLOWING, for one session: workspace {action:"follow", package:"studio/trees", on:true} (CLI: --follow studio/trees on a
graph cook or topotopo view) shows that package's working folder (where the package finds it) instead of its copy, until
on:false or the end of the session; nothing about it is saved. Every edit there re-cooks. Following is for looking
(the viewer, renders, inspect): exports and publishing use the published copy, and an export made while following
says which published version it used. A workspace with "follow": true (topotopo workspace init --follow) follows its
own packages this way, those whose working folder is inside it. Other packages' versions keep the copies they hold.
EXPORTING FROM A WORKING FOLDER: an export told to follow a package uses its working folder too: the CLI's --follow
studio/trees on a graph-file cook (its --export and --export-all), MCP export {follow:["studio/trees"]} for a package
this session follows. It is for a package with no published version yet (an unpublished sibling in the workspace) or
for edits not published yet. Such an export is no published version: its source record lists the package under "followed" (and
the folder's hash under packages, "studio/trees@working"), and the export says so. An export not told to follow a
followed package with no published version in use is refused, saying to publish it or to pass --follow / follow.
--locked (a build machine) exports published versions alone: a followed package it does not use fails the run.

OUT OF DATE AND UPDATE: what a package uses changes only by an update, after a before/after.
- CLI topotopo check [folder] cooks the published outputs of the working graphs, including assertions. In a
  workspace it checks each package and the newest published versions in its listed libraries. It also cooks the
  newest published version of each package it checks. A broken output is named with its error and exits 1.
- workspace {action:"outdated"} (CLI: topotopo outdated) lists the packages in use that have newer versions:
  the newer versions with their notes (and their outputs of another kind), one line for those up to date, what it could
  not check, and the update to run for each.
- workspace {action:"update", package:"studio/trees", to?} (CLI: topotopo update studio/trees [--to 2.0]) is the
  before/after: every place the package uses the updated package (each node of its type in graphs/, assets/ and the graph files
  in the package's folder, nested graphs included, with its params and inputs as they are) cooked with the version in
  use and with the new one; what changed in each (counts, size, attributes, the largest move) with an overlay render
  (grey the same, blue only with the new version, orange only with the old); the notes of the versions between. Without
  "to" it goes to the newest version with the same big number (none newer is no failure: it says so). A big version is
  named with "to", and the before/after then lists what the graphs must change, place by place: params they set that it
  no longer has (with did-you-mean), values its narrower range clamps, options it no longer has, outputs they use and
  inputs they wire that are gone. The new version is read where its place holds it: nothing is written. It says how
  far it is, stops when the call is cancelled (CLI: Ctrl+C) and reuses what was cooked before.
- Show the before/after to the person and apply it only when they say so, naming the versions it showed:
  {action:"update", package, from, to, apply:true} (CLI: the command the before/after ends with, --from 1.3 --to 1.4
  --apply) copies the new version in with the versions it uses, sets "uses" and the lock, and deletes the copies
  nothing uses any more. It is refused when the manifest uses another version by then. After a big update the graphs
  report what they must change until they do.

IN THE VIEWER (preview, topotopo edit, topotopo view on a graph in a package): the Packages tab, in every package, has
Find packages (the places the package looks in and TopoTopo's built-in packages) and a box per package used: the version in use with a badge (up to
date, update available, live), the nodes that use it, its outputs with their kinds and tags (those in use marked), and
Update only when a newer version exists. The Scene tree marks the nodes of a package with an update or a live folder.
The card of an output that cooks to another kind than its "kind" says so. Update first compares every place with the
version in use (a) and the new one (b), its progress in the cook line and Stop; a place shows alone in the view as a,
as b or both overlaid, with what changed in a line; it applies only when the person confirms, and a big version whose
graphs must change asks once more and gives the person a line to copy for you. "Source: Published | Live folder" shows
a package's working folder for the viewer's session (never saved; not offered for TopoTopo's built-in packages outside TopoTopo's
repository); results that use it are marked as showing unpublished edits, their exports and downloads write the
published version, and a save in a working folder
the session does not follow is offered in that package's box.

EXPORTS record the package versions their graph used in the source block: "packages": {"studio/trees@1.3": "<hash>"}.

THE CLI COMMANDS (a folder named must exist; without one, the current folder's package):
${PACKAGE_COMMANDS.map((c) => `  topotopo ${c.usage}\n      ${c.what}`).join('\n')}`,
  ci: `BUILD IN CI

Pin topotopo to an exact version in devDependencies, commit package-lock.json, and run npm ci.
Run the TopoTopo commands in an npm script so the local topotopo command is on PATH.
Set TOPOTOPO_HOME, TOPOTOPO_CONFIG, TOPOTOPO_CACHE and TOPOTOPO_NODE_CACHE_DIR to paths
inside the CI workspace. TOPOTOPO_CONFIG takes a file path. The other three take directory paths.

- topotopo check <package> cooks the working graphs' published outputs and the newest published versions
  in scope. Use topotopo check . from the package folder. It exits 1 if a package or output check fails,
  including a failing assertion.
- In the package folder, run topotopo graphs/main.json --locked --export-all for each graph you ship,
  substituting its path. It writes each published output into exports/ using its export target or the first
  fitting format. It exits 1 on a graph, cook or export error, including missing or changed locked dependencies.
  Add --force to rewrite unchanged outputs.

For a build that also runs Unreal, see [Without a window (CI) in the Unreal plugin README](https://github.com/topotopo-dev/topotopo/blob/main/integrations/unreal/TopoTopo/README.md#without-a-window-ci).`,

  generators: `EDITABLE GENERATORS (meta.generator, version 1)
Give each placement of a .topo its own inputs in Godot 4.7. The graph owns all geometry logic. The add-on
creates Inspector controls and connects the path and assets. The same graph cooks from vars outside Godot.

EXAMPLE
For a package with "graph":"main" in its .topo, this is a complete graphs/main.json. It places five posts
along an open path. The default box works without any files. Assigning a GLB replaces the post.
{
  "vars": {"route":[[0,0,0],[8,0,0]], "gap_m":2, "post_mesh":""},
  "meta": {"generator": {"version":1, "inputs": {
    "route": {"type":"curve", "closed":false},
    "gap_m": {"type":"float", "min":0.5, "max":8, "step":0.1, "label":"Spacing (m)"},
    "post_mesh": {"type":"mesh", "desc":"A post with its base at the origin."}
  }}},
  "nodes": {
    "path": {"type":"curve", "params":{"points":"=route"}},
    "sites": {"type":"points_along_curve", "in":["path"], "params":{"spacing":"=gap_m"}},
    "upright": {"type":"orient", "in":["sites"], "params":{"upright":true}},
    "post": {"type":"box", "params":{"size":[0.2,1,0.2], "center":[0,0.5,0]}},
    "custom": {"type":"file", "params":{"path":"=post_mesh", "instancing":"expand"}},
    "pick": {"type":"switch", "in":["post","custom"], "params":{"index":"=post_mesh ? 1 : 0"}},
    "row": {"type":"copy_to_points", "in":["pick","upright"], "params":{"pack":true}}
  },
  "output":"row"
}

AUTHORING
- Check the entry graph name in the .topo (the basename of that file when "graph" is absent). For an existing
  graph read graphs {action:"get",name:"main"} first, substituting its real name. Keep the person's edits.
  Use stable lower-case snake_case input keys starting with a letter, label and desc for display text.
  Put all top-level defaults in vars and read them by bare name in expressions.
  The viewer's params are separate. A path parameter denotes a file location. Use curve for a spline.
- Scalar types are float and int (optional min, max and positive step), bool, string, color (#rrggbb),
  enum (options of distinct strings), mesh (self-contained .glb) and texture (.png, .jpg or .jpeg).
  Declare every external model and image. Use package-relative paths with forward slashes, e.g.
  inputs/post.glb, or "" with a fallback as above. Only the selected branch of switch cooks.
- At most one curve. Set closed explicitly and give finite local [x,y,z] points in metres, Y up.
  Use two or more distinct points for an open path, three or more for a closed one. Omit a repeated end
  on a closed loop. In Godot the nearest Path3D ancestor supplies the path, else the placement owns it.
- A struct is one record, a list is an array of records. Declare scalar fields with a default on each.
  For example, "floors":{"type":"list","min":1,"max":10,"fields":{"height":{"type":"float","default":3}}}
  pairs with "floors":[{"height":4},{"height":3}] in vars. Supply every field in every row. The list
  length is the count. Default limits are 0 to 128 rows, hard maximum 1024. No nested lists or structs.

CHECK AND DELIVER
Use one self-contained entry graph with a single mesh or packed instance result in output. Validate with
build {name:"main",graph:<graph>,dry_run:true}, then build and inspect the result. From the package folder,
topotopo graphs/main.json --var gap_m=4 should give three posts without changing the saved example.
With Live Cook enabled, drag the .topo into a 3D scene, edit a point and wait for Up to date. Save every
affected scene after changing shared inputs. Godot exports the saved models as ordinary nodes. A package
cook alone does not refresh saved placements. See help topic "godot" for setup and package outputs.`,
  godot: `GODOT (packages inside a Godot project, imported by the TopoTopo plugin)
Run topotopo godot setup <godot project folder> to install the add-on in addons/topotopo/. If already installed, its panel's
Set up project button runs the rest of the setup (godot setup --no-addon). For ordinary packages place the
cooked GLBs in levels. The add-on keeps them current as the graphs change.
For per-placement inputs on a generator, drag the .topo itself into the scene. See help topic "generators"
for meta.generator, curve and asset inputs, a complete example and the steps before exporting a level.

WHAT IS COOKED: the package's published outputs, the rule publishing uses: every named output of every graph without
"publish": false, plus the default output (named after the package id when it is no named output), minus the skip
list; each at frame 1 with its graph's var defaults, from the working folder, the packages it uses from their pinned
copies (working folders are never followed). Missing pinned copies are restored when their versions are available.
A graph naming a package it does not use, an unavailable copy or an edited copy fails that output.
  mesh, scene, instances, curves, points   <folder>/<id>/<id>.glb (per-output folders) or <folder>/<id>.glb (--flat)
  textures                                  one PNG per image in that folder
  terrain, material, volume                 not imported yet: listed as skipped, with why (a warning)
The GLB: TopoTopo's glTF defaults (y up, metres, materials with embedded images, no compression or quantization),
node names as authored (sockets from scene_null, _lod0/_lod1 pieces, Godot's -col/-colonly suffixes), packed instances
as EXT_mesh_gpu_instancing (MultiMeshInstance3D in Godot; the instances' Cd as _COLOR), every required extension one
Godot 4.7 reads, the source block as an object in asset.extras.source with "package". No .source.json beside it.
GLBs cooked for Unreal store that field as a canonical JSON string for Interchange.
The source block tracks the output's nodes and vars, so unrelated graph edits and export targets leave its files
unchanged. An output pinned as instances or points with nothing scattered cooks as an empty GLB with a warning.
An empty output pinned or previously cooked as a mesh also writes an empty GLB and warns that it has no mesh.

OPTIONS come from <id>.topo.import [params] (the Import dock), and the flags override them:
  outputs/folder "outputs" (relative to the package, or res://…)        --into <folder>
  outputs/per_output_folders true                                        --flat
  outputs/skip "" (comma-separated output ids)                           --skip a,b
  instances/mode 0 MultiMesh (packed) | 1 Expand (real copies)           --instancing packed|expand

WRITING: one cook per package at a time (<package>/.topotopo/cook.lock); only files whose bytes changed are written
(through <file>.topotopo-part), so Godot reimports only those; a failed output keeps its last good files and the others
still update; a file at an output path is replaced only when the record lists it or it was cooked for this package
(--adopt takes one over once, keeping its .import); an output no longer published leaves its files as orphans.
THE RECORD <package>/.topotopo/godot.json (commit it with the outputs and their .import files): canonical JSON, no
times, no machine paths; per output its deps (every file it read), files with their SHA-256, state and errors.
A package is current when its record matches: the options, every source's hash (text read with LF line ends), the
listings of graphs/, assets/, inputs/ and the folders outputs listed, every output file, and a TopoTopo no newer than
the one that cooked it. Only outputs whose own deps changed cook again; results are shared through the cook cache
(~/.topotopo/cache/cook, or $TOPOTOPO_CACHE/cook) by every checkout and worktree.

EXIT CODES: 0 every output ok; 1 an output or package failed or timed out (records and reports still written);
2 usage, setup or protocol error, a published copy, a package outside a Godot project (nothing written).
CI: godot --headless --path game --import, then topotopo godot status game --strict (where TopoTopo is not installed:
godot --headless --path game --script res://addons/topotopo/tools/check.gd, which exits 1 the same way).
IN THE EDITOR: the TopoTopo panel (bottom) shows each package's state, outputs, errors and orphans; right-click a .topo
or an output: Open in TopoTopo (the live viewer), Recook, Show Cook Report. A failed output keeps its last good GLB and
marks the .topo with Godot's ImportFail icon. integrations/godot/demo is a project to try it on.
The plugin's contract (jobs file, progress lines, record schema, freshness): integrations/godot/PROTOCOL.md.

THE CLI COMMANDS:
${GODOT_COMMANDS.map((c) => `  topotopo ${c.usage}\n      ${c.what}`).join('\n')}`,
  unreal: `UNREAL (packages inside an Unreal project's Content/, imported by the TopoTopo plugin)
A package in a folder of its own under the project's Content/ (not a plugin's, for now) imports as <id>.topo, a source asset: the plugin (topotopo unreal setup puts it in
Plugins/TopoTopo/; Unreal 5.8; C++ source, which Unreal builds on opening) cooks each published output and brings it in as
Unreal assets, kept current by Auto Reimport. Levels use those assets, never the package asset, which stays in the editor.

WHAT IS COOKED: the package's published outputs, by the rule of the cook for Godot (help topic "godot"), at frame 1 with var defaults,
from the working folder. The cooked files are the plugin's intermediate files: Saved/TopoTopo/<the folder's content path>/<id>/, out of
Auto Reimport's sight.
WHAT EACH KIND BECOMES (a report's outputs carry the steps as "import"):
  mesh        a Static Mesh <folder>/<id>/<id> with materials and textures in Materials/ and Textures/, _lod<n> pieces as its LODs,
              scene_null points as sockets tagged TopoTopo
  instances   one Static Mesh per packed source in Meshes/; <id>_Instances, a TopoTopo Instances asset: drag it into a level for
              hierarchical instanced static meshes; <id>_Points, a PCG Data Asset whose attribute MeshPath names each mesh
  points      <id>_Points, a PCG Data Asset; every extra column an attribute
  textures    one Texture per image
  terrain     the unreal_landscape bundle on disk. Choose Place Terrain in Level on the package asset to place or update it.
  scene       with a heightfield as terrain, else as mesh and instances
  curves, material, volume   not imported yet: listed as skipped, with why
Axes: Unreal X = x, Y = z, Z = y, in centimetres, for meshes (Interchange converts the GLB), rows and sockets.
GLBs cooked for Unreal store the source block in asset.extras.source as a canonical JSON string for Interchange.
An output pinned as instances or points with nothing scattered writes an empty stream, so reimport clears its rows.
An empty output pinned or previously cooked as a mesh writes no file and reports "empty": true. Unreal keeps the asset,
clears the mesh from actors tagged for the output, and restores the mesh when geometry returns.

OPTIONS come from <id>.topo.import [params] (the package asset's Import Options), and the flags override them:
  outputs/folder "outputs" (relative to the package, or /Game/...)      --into </Game/folder>
  outputs/per_output_folders true                                        --flat
  outputs/skip "" (comma-separated output ids)                           --skip a,b
  instances/mode 0 Instanced (packed) | 1 Expand (real copies)           --instancing packed|expand

REIMPORT: the .topo changing reimports through Auto Reimport (Editor Preferences > Loading & Saving). A change under graphs/, assets/,
inputs/ or topotopo-packages/ (the viewer, an agent over MCP, by hand), and whatever changed while the editor was closed, cooks in the
background and imports when the editor is free (Editor Preferences > Plugins > TopoTopo > Live Cook). Import, Reimport, Recook and
import-option changes also cook in the background in the interactive editor. The notification shows progress and has a Cancel button.
Recook ignores the record and cache. Only outputs whose deps changed cook, and only steps whose files' hashes changed import unless
forced; an unrelated slider or a viewer export target leaves an output's files unchanged. Assets, materials and embedded textures update in place. Changed terrain bundles refresh their placed Landscapes in the open map,
and instance actors rebuild from their imported rows; no rows clears the instance actor. A failed output keeps its last good assets,
with the error on the package asset and in Message Log > TopoTopo. Unpublished outputs leave assets listed as orphans. The package's
right-click menu also opens the live viewer, the cook report, or places terrain in the level.
TopoTopo.CookAll [force] imports missing package assets and finishes every cook and import before the next command runs. Unchanged
packages show when and why they were last imported in this editor session, if available.
TopoTopo.PlaceTerrain [package] [save] places or updates terrain in the current level by asset name or path. Omit the package for all packages with terrain.
Open a level and run Place Terrain again to catch up on cooks it missed. Changing the terrain resolution or sample spacing replaces its Landscape.
Convert to Plain Instanced Meshes on a selected TopoTopo Instances actor uses engine classes. TopoTopo.BakeInstances [save] converts all such actors in the open map.
Converted actors keep their transforms and stop following cooks.
TopoTopo.ImportScene accepts material=/Game/<path> for an existing Landscape material, layer_infos=/Game/<folder> to reuse LI_<Layer> assets,
and prefix=<Name> for imported actor labels. The importer creates a holder only when there are objects to place.
The unreal_landscape example publishes the landscape, road, trees and rocks separately (topotopo init --example unreal_landscape <folder>
makes it a package). Its level_out node makes the combined bundle: topotopo graphs/main.json --node level_out --format unreal_landscape --export out/level

THE RECORD <package>/.topotopo/unreal.json (commit it with the .uasset files) is the same record as Godot's; a checkout without
Saved/TopoTopo/ is still current.
EXIT CODES: 0 every output ok; 1 an output or package failed or timed out (records and reports still written);
2 usage, setup or protocol error, a published copy, a package outside Content/, directly in it or in a plugin's (nothing written).
SHARED FOLDERS: each package needs output folders of its own; a file another package placed is refused, naming both packages. A flat
folder whose outputs would make two assets of one name fails the second.
AUTO REIMPORT skips folders named graphs, assets, inputs, exports, versions, packages, attachments, .topotopo or topotopo-packages
anywhere under Content/ (the exclusions setup writes): a folder of yours with such a name is imported by hand.
Setup also adds a project .gitignore rule for exports/ folders at any depth under Content/.
CI: topotopo unreal status <project> --strict exits 1 when a package is stale, failed or never cooked or Auto Reimport still sees its folders.
OFFSCREEN: Build the Editor target first, then use UnrealEditor-Cmd.exe <project>.uproject <map> -unattended -nosplash -RenderOffscreen -ExecCmds="TopoTopo.CookAll,TopoTopo.PlaceTerrain <package> save,QUIT_EDITOR"
Use QUIT_EDITOR to exit and -ExecCmds="py <file>" for Python. Edit the graph's vars block to change the result before the next launch.
The plugin's contract (import steps, what differs from the cook for Godot): integrations/unreal/PROTOCOL.md.

THE CLI COMMANDS:
${UNREAL_COMMANDS.map((c) => `  topotopo ${c.usage}\n      ${c.what}`).join('\n')}`,
  trim_sheets: `TRIM SHEETS (one description, then map, bake, check)
Search words: trim sheet, trim band, hotspot, texture a railing, uvs along a path.
A trim sheet is one texture whose horizontal bands each repeat along u: stone courses, a coping, a step, a metal
edge. Describe it once with trim_sheet (pixel size, texels per metre, bands from the top of the image, and hotspot
rectangles). The description travels on the geometry (detail trim_sheets). Wire that node into the sheet input.

MAPPING (the same convention on every node): u = distance along the path / the band's period, starting at 0 at the
start of the path; a closed path stretches the period so a whole number of repeats fits; a band that does not tile
fits its length once. v fills the band across the profile, the first point of the profile at the band's bottom, and
a face is never mirrored. On a wall, v climbs.
  sweep, polywire, tube, extrude   trim_band (one name, or a comma list with one band per profile segment),
      trim_around wrap (one band round the profile) or faces (each segment fills the band), trim_cap, trim_offset.
      The sheet is the last input.
  trim_map   any faces onto a band. u runs on round corners. fit: stretch (the strip fills the band), scale (real
      size from the bottom), courses (cut into rows one band high; the cuts are shared, so no T-junctions).
  hotspot   each island of coplanar faces to the rectangle or band closest to its real size. A rectangle may turn
      90°; a tiling band only has to match across. max_stretch limits the fit; the rest land in hotspot_unmatched.

BAKING: trim_layout lays the sheet out at real size (relief adds the 45° border bevels and rounds edge bands), so
bake_normal / bake_ao / bake_curvature from the layout to the relief bake the sheet. bake_ao, bake_thickness and
bake_curvature copy a tiling band one period past each open end (tile, on by default), so the bake does not fade
there. bake_mask is the union of the group's prims where they overlap.

CHECKING: --inspect uv adds a trim section per band (faces, area, v coverage, texel density, stretch) and counts
faces outside every band or straddling two. Render with --views sheet for the labelled sheet, and --color-by
trim_band for the model in the same colours.`,
  weathering: `WEATHERING (weather and weather_masks: wear, dirt, rust and age by the material kind)
Search words: weathering, wear and tear, grunge, dirt, rust, edge wear, leaks, smart material, mask pack.
Two nodes, one way of measuring. Each part ages by its material's kind (the material node's kind param, or kinds
{"material": "kind"} on the node; never guessed from names; "keep" leaves a part as it is). What the object stands on
is stated with mount (ground, wall, free), the parts hands touch with handled (a group). Dirt runs start where the
shape sheds water (tops meeting steep faces at a convex edge: sills, copings, ledges), rust runs below bare steel.
Sliders wear, dirt, rust, age and the seed; exposure outdoor, sheltered or indoor. Worn edges come from
bake_edge_wear (chip, bare and core, capped per face); in weather_masks, edges is its chip layer and coating its
bare layer.

MAPS (weather): unique maps for one prop. The material's own maps are read in metres (its tile) on the uv it comes
with, and kept: at zero weathering the maps are the material's. Out: material "weathered" with base colour, normal
and a packed map (packing orm by default, or hro, rma, …; normal_format opengl or directx) and <material>_masks, an
image with every mask as a layer.
  {"nodes": {
    "body": {"type": "box", "params": {"size": [0.5, 0.8, 0.3], "center": [0, 0.4, 0]}},
    "paint": {"type": "material", "in": ["body"], "params": {"name": "paint", "base_color": "#4f6b48", "kind": "painted_metal"}},
    "uv": {"type": "uv_unwrap", "in": ["paint"]},
    "weather": {"type": "weather", "in": ["uv"], "params": {"mount": "wall", "wall_side": "-z", "wear": 0.6, "dirt": 0.5}}},
   "output": "weather"}
A layer can take a photograph: connect image_file nodes to input 3 and set overrides {"grime": {"image": "oil",
"size": 0.6}} (metres one repeat covers); it is projected in world metres from three axes, so no uv seam shows.
Route B (the prop already has unique maps): layout keep, reference {"color": "#6b665c", "roughness": 0.85} and
match 0.6 pull the base toward the reference before the weathering.

MASKS (weather_masks): for an engine material that blends its own tiling textures (buildings, kits). The masks go
on a second uv set without overlaps (uv_unwrap uv_attrib "uv2"); materials stay as they are. One RGBA image per
variant (weather, weather_2, …): channels "dirt leaks edges coating" by default, each also a layer by its name.
Borders are stated: above source (water arrives along the top edge), joints "sides bottom", mount ground. piece names
a prim attribute: each piece of a kit is weathered as if alone. preview adds a blended material to look at.
  {"nodes": {
    "panel": {"type": "box", "params": {"size": [3, 2.8, 0.2], "center": [0, 1.4, 0]}},
    "concrete": {"type": "material", "in": ["panel"], "params": {"name": "precast", "kind": "concrete", "tile": 3}},
    "uv2": {"type": "uv_unwrap", "in": ["concrete"], "params": {"uv_attrib": "uv2"}},
    "masks": {"type": "weather_masks", "in": ["uv2"], "params": {"mount": "ground", "above": "source", "joints": "sides bottom", "variants": 3}}},
   "output": "masks"}

TAKING A STEP OVER: both nodes cook a nested graph (bakes, then one tex_layers stack); their help shows it for the
defaults. A slider re-cooks only the stack (wear also the edge wear threshold), the seed also the noise, the edge
wear and the runs. Input 2 replaces masks by name (an
image named "dust", or a layer "dust"). Check with --inspect, render with --shading pbr --textures.`,
  uv: `UV TOOLKIT (uv = vertex attribute (u, v, 0); seams are edges where the corner uv differs)
Which node:
  uv_project   planar/box/cylindrical/spherical projection. Fast, no packing (uv = position / scale, over many tiles):
               tiling textures, boxes. box: each polygon along the axis its normal is closest to (X faces u = z, v = y;
               Y faces u = x, v = z; Z faces u = x, v = y); both sides of an axis share it, so faces looking along +X,
               +Y and -Z are MIRRORED (text reads backwards; inspect uv counts them) and -X, -Y, +Z read right.
               cylindrical scale[0] = tile count around the axis (a count per turn, so nested radii get different tile
               sizes: a 0.4 m post and a 3.6 m drum at the same count; give each radius about 2π · r / tile width);
               seam = the angle where u wraps (0 = -Z for axis y, 90 = -X, 180 = +Z, 270 = +X), and a face the seam
               runs through keeps its own short uv (the seam lies on edges); its top and bottom annuli collapse, so
               give them a prim group and project them again with method box / planar and group.
  uv_unwrap    automatic (xatlas): cuts charts by angle/cost, flattens and packs into 0..1. Default for props and
               hard-surface. Keeps polygons; writes prim chart. Each connected piece is charted on its own; polygons
               xatlas cuts across charts become triangles (exact uv); faces with no area collapse onto a neighbour's
               chart (never to uv 0,0); folded charts are charted again or cut; thin charts (bevel strips) join a
               neighbour (merge_thin); charts longer than the tile, rings and arcs are cut when that packs denser
               (cut_long). The result is checked and warnings name the part. use_seams:true keeps existing seams.
               Big smooth meshes chart slowly: max_chart_area -1 (auto) caps chart size above ~1000 triangles; a higher
               max_cost makes fewer, larger charts (less space lost to padding).
               Noisy surfaces (scans, decimated or AI-generated rocks, cliffs, trunks) shatter into hundreds of ragged
               charts whatever the weights: chart_smoothing 60 cuts and flattens the charts on a smoothed copy and puts
               the uv on the real shape (packed by its real areas), e.g. a 6k-triangle rock: ~220 charts → ~20. More
               passes = fewer, rounder charts with a little more stretch. Several rocks in one mesh: each piece is
               charted on its own, so one uv_unwrap does them all (foreach by name only to give each its own 0..1).
  uv_flatten   LSCM (conformal) per chart, charts bounded by YOUR seams: uv discontinuities (use_seams), the
               "seams" edge group, point pairs ({"seams": [[a,b],[b,c]]}), a prim chart attribute, the group border.
               Closed charts / handles are cut open automatically (cut_closed). pins: [a,b] fixes orientation.
  uv_autoseam  experimental: proposes charts (xatlas or normal clustering) → prim chart + point seam; then uv_flatten.
  uv_layout    (re)pack islands without overlaps: island_attrib "chart" packs by chart; writes prim island. Islands that
               do not fit at any scale leave the uv unchanged, with a warning (never a silent overlap).
  uv_transform translate/scale/rotate existing uv.
Packing (uv_unwrap and uv_layout): islands on the texel grid of resolution, padding texels apart (half of it to the tile
  border), uniform texel density (uv area ∝ 3D area), every gap filled (inside rings, between arms).
  orient: min_rect (densest; 90° turns allowed) | world (world up +Y → +v, horizontal islands +X → +u; no turns) |
    keep (as it is; no turns). Rotations never mirror.
  texel_weight: a prim float attribute scaling density per island (2 = twice the texels per metre; <= 0 counts as 1):
    attrib_create {name:"texel_weight", class:"prim", value:2, group:"@name=sight"} gives the sight more texels.
  visibility_weight (0..1; uv_layout and uv_unwrap; optional input 1 = what stands around: a wall, the ground): scales the
    density of each polygon by how much of its hemisphere is open (rays from points spread over it, against the mesh and
    input 1; a wall flush with a face blocks it; a quarter of the hemisphere counts as fully open, so it is openness and a face
    deep in a recess gets less): a face against the wall or inside a closed part gets 0.05, an open one 1, and the rest of the atlas grows
    (a cabinet on a wall: about 1.5x the texels on the faces that show). Islands average their polygons. Writes prim
    visibility (occlusion {class:"prim"} measures the same, ao per polygon).
  texels_per_unit (0 = largest that fits) with fit: atlas (default: everything in 0..1, the density lowered if needed,
    with a warning) | udim (keep the density, spill into tiles 1001, 1002 …; uv_layout up to udims) | stack (uv_unwrap:
    more atlases, all in 0..1, prim atlas).
Rails, ladders, pipes (long thin parts): orient min_rect lays each strip along the tile and the packer stacks the strips
  side by side, filling the gaps with small charts; leave cut_long on (a chart longer than the tile is cut into parts)
  and merge_thin on (bevel strips join the face beside them). Every chart loses a padding border, so fewer, wider charts
  fill more: unwrap with a higher max_cost, or give a part your own seams (use_seams). inspect uv names the lowest and
  highest density charts: compare them to spot a part that came out too coarse.
Typical: geo → uv_unwrap → render {views:"quad_uv", checker:true}.  Manual: delete uv → uv_flatten {seams:[...]} → uv_layout.
LODs: decimate / lod after uv_unwrap keep the uv free of folds (keep_uv, default on: where a collapse would fold the uv
  they reduce in steps around it, so a level can stop above its target; the warning names the parts). The full
  reduction: reduce first, then uv_unwrap each level.
SEE IT: render views "uv" (or "quad_uv" = persp + uv): the 0..1 square with a 0.1 grid and UDIM labels, polygons filled
by chart/island colour, island borders yellow, overlapping uv in RED (footer/notes give the overlap %); overlap that is
expected is amber: charts of a repeating texture (they run across tile borders: the label says TILING) and LODs that
share the uv space (prim names ending _lod0, _lod1 …).
render checker:true shades 3D views with an 8×8 uv checker: squares should look square and equal-sized
(stretch = rectangles, density = cell size, mirrored charts flip the red/green gradient).
MEASURE IT: inspect {detail:"uv", resolution:1024, json:true}: exact overlaps (triangle pairs with the part and world
position of each, and their areas; folds inside one chart included; shared edges are not overlaps), split into
overlap.inTile (between atlas charts, each inside one tile: what a bake suffers), overlap.tiling (a chart runs across
tile borders, as uv_project over many tiles does: a repeating texture, flagged tiling:true; expected) and
overlap.acrossLods (prims named _lod0 / _lod1 … share the uv space on purpose); collapsed / non-finite / out-of-tile
triangles (the first one named with its position), UDIM tiles, charts, mirrored triangles, wrapSeam (faces a wrap seam
runs through: uv from an angle, cylindrical or spherical, with corners at both ends of the turn, so one face takes the
whole turn's tiles mirrored; named with their position and kept out of mirrored and overlap; uv_project keeps its seam
on edges, and its seam param turns where), utilization (exact for a
clean atlas in 0..1, else a labelled raster ESTIMATE; tileUtilization per UDIM tile), texel density (density: overall,
per chart 5 % / median / 95 %, the lowest and highest chart and where; texels/m with a resolution) and per-piece
(prim "name") surface, uv area and texel density. An analysis that hits its bounds says INCOMPLETE.
per_piece:true when every prim "name" has its own 0..1 layout (the objects of a multi-object OBJ, each with its own
texture): overlaps are tested within each piece only, each piece lists its overlapping pairs and covered share
(utilization is the mean over the pieces), and a whole file is checked in one call.
CLI: --inspect uv --uv-resolution 1024 [--uv-attrib uv2] [--uv-per-piece] [--json] (--uv-attrib reports another uv set).
Export: uv → glTF TEXCOORD_0 (v flipped), OBJ vt, USD primvars:st.`,

  render: `RENDER (pick the overlay that answers your question; everything is off by default)
render {node?, views, …} returns a PNG. Build and edit take the same options in render:{…}. Use save_to for an
absolute or package-relative path. Replies that save a render end with its absolute path. The footer names the active
overlays and notes pieces, open edges and back-facing % (also returned as text notes).
VIEWS: "quad" (persp/front/right/top, default) · "turntable" (persp at azimuth 0/90/180/270) · "quad_uv" · a list of
  persp, front (looking from +Z, at an asset's front), back (from −Z), left (−X), right (+X), top (+Y), bottom (−Y),
  uv, section, texture, persp@<azimuth>, and the three-quarter views
  front_left, front_right, back_left, back_right (persp at azimuth -45, 45, -135, 135).
  Setting azimuth or elevation without views gives one persp view.
  "texture" draws images flat (texture:"<image>" | "image/layer" | "<material>" picks; a geometry holding only images
  renders as it by default); textures:true shows base colour maps on the mesh. Help topic "textures".
FRAMING: by default, 3D views fit the bounds with a small margin.
  azimuth: degrees around +Y; 0 = the camera on +Z looking at the front, 90 = on +X (the right side), 180 = the back,
    -90 = the left; default 35. elevation: degrees above the horizon (default 25; 90 looks straight down).
    e.g. render {azimuth:-90, elevation:10} gives one persp view looking at the left side from just above.
  zoom: relative to the fit (1 = fit, 0.5 = half size). Above 1 it magnifies around look_at and crops, so it only
    applies with look_at (or ortho_scale); without them it is held at 1 and a note says so.
  look_at: [x, y, z] in world metres (x right, y up, z towards the front; Y-up like everything else); the view centres
    on it and still fits the bounds around it. e.g. render {views:"persp", look_at:[0.6, 0.15, 0], zoom:4} (a muzzle).
  ortho_scale: the world width in metres across an ortho or section view (default: fit the bounds).
    At zoom 1, the visible height is ortho_scale × tile height / tile width. When the bounds are taller than
    that, a note names the cropped view, the dimensions shown and how to fit the height with size or ortho_scale.
    e.g. render {views:"front", ortho_scale:0.5} shows 50 cm across the front view.
  size: pixels per view, n or "WxH": size:"1600x600" gives wide views a long prop fills (the fit follows the aspect);
    scale 2 makes a 2× image. CLI --size sets the whole PNG before --render-scale, including the footer and all views.
CAMERA BY POSITION (match a concept or game camera; the fit can hide a piece that is 15 % too narrow):
  camera: {from: [x, y, z], to: [x, y, z], fov: 40}: the persp view's eye at from, looking at to, world +Y up, fov in
    degrees across the view's WIDTH (horizontal, as Unreal and Houdini give it; default 40, about a 50 mm lens). A
    vertical fov v at a W×H view is 2·atan(tan(v/2)·W/H). Nothing is fitted: what the lens sees is drawn, cut at the
    view's edges. Give size the concept's aspect ("1920x1080") and the concept as underlay: with a camera the underlay
    fills the view (underlay_fit "view"). azimuth, elevation, look_at, zoom and bounds do not move it (a note says
    so). Without views the render is the one camera view; ortho views in views still fit. A camera standing among the
    geometry loses the triangles that reach behind it (a note counts them).
    e.g. render {camera:{from:[6, 1.7, 9], to:[0, 2, 0], fov:60}, size:"1600x900", underlay:"inputs/concept.png"}
    CLI: --from 6,1.7,9 --to 0,2,0 --fov 60 --size 1600x900 --underlay concept.png
    CLI --from, --to, --look-at and --bounds accept commas, spaces or both between coordinates.
BACKGROUND: transparent:true gives a PNG with alpha (background pixels 0; no ground grid or axis gizmo; the footer
  stays). grid:false drops the persp ground grid. underlay:"inputs/side.png" draws a reference image (PNG, relative to
  the package) behind the 3D views at underlay_opacity (default 0.5); underlay_fit "bounds" (default: fitted into the
  rectangle the bounds cover in that view, keeping its aspect, so a reference cropped to the object lines up with it),
  "width" / "height" (its width or height spans the bounds'), "view" (the whole view). Pick the view that matches the
  picture: render {views:"front", underlay:"inputs/side.png", size:"1600x500"}.
ENVIRONMENT sets up a presentation render with a backdrop, floor, cast shadows and reflections.
  "plain" (default) gives the usual inspection render.
  "studio" uses a light warm-neutral sweep and a soft key shadow.
  "studio_dark" uses a charcoal sweep, a pool of light on the floor and a stronger rim.
  "daylight" uses a warm sun, blue sky above the world horizon and warm-neutral ground below it. Both meet in soft haze.
  The three presentation presets apply to perspective views and need shading:"pbr". Omit shading to use PBR in those views.
  The floor sits at the lowest Y of the geometry's box or the supplied bounds. The grid defaults to off. Set grid:true
  to draw it over the floor. Use transparent:true for lighting, reflections and shadows on the subject with alpha.
  Studio keys follow the camera, so the shadow keeps its screen direction as the subject turns. Daylight's sun stays
  fixed in world space, so the shadow stays on the ground as the camera orbits.
  MCP example: render {views:"persp", environment:"studio_dark", size:"1280x720", view_labels:false, footer:false}
  CLI example: topotopo g.json --render out.png --views persp --environment studio --size 1280x720 --no-view-labels --no-footer
SOCKETS: sockets:true draws scene empties (scene_null: attachment points) as dots with their name and orient axes
  (X red, Y green, Z blue), through the surface. pbr renders hide empties unless sockets is set.
QUESTION → OPTION
  How dense / clean is the topology? Where are the triangles, poles, slivers?  wireframe:"all" (every edge, 1 px)
  Which edges are creases?                         wireframe:"hard" (dihedral > hard_angle, default 30) + crease/hard/sharp edge groups
  Is it watertight? Where are holes, non-manifold edges, winding flips?  wireframe:"boundary" (pink open, yellow non-manifold, violet flipped)
  What do my edge groups contain?                  wireframe:"groups" (one colour per edge group, legend)
  What is inside? How thick are the walls? Do parts overlap?  views:["persp","section"] + section_axis x|y|z, section_offset
                   (bbox fraction, default 0.5; section_absolute:true = coordinate). The cut is filled RED; BLUE = an inside-out
                   (flipped) solid; open sheets show as yellow lines; the far half is ghosted. Cavities stay empty.
                   clip:{axis, offset} cuts persp views and the ortho views along its axis (x: right/left, y: top/bottom,
                   z: front/back). It removes the camera's side and caps the cut. Use cap:false to leave it open.
                   A note says when the render has no views the clip can cut.
  Which way do normals / up / velocities / instances point?  glyphs:"N" | "up" | "v" | "orient" | "custom" (glyph_attrib),
                   glyph_scale (default 5% of the bbox diagonal), max_glyphs (default 400, evenly subsampled). Lines start on
                   the surface with a bright tip; parts behind the surface are dimmed. orient: X red, Y green, Z blue.
                   N missing → computed face normals. Flipped normals: glyphs point into the surface (dimmed) + blue faces.
  Where does a curve's curvature change?  glyphs:"comb" on Bezier curves, NURBS curves and polylines.
                   Orange teeth point away from the centre of curvature, and a darker orange line joins their tips.
                   glyph_scale sets the longest tooth across the render (default 15% of the bbox diagonal).
                   max_glyphs limits the total comb samples (default 2000).
  Which group is which? What is where?             label_groups:true (names on the group, prim-group borders and group points in
                   the label colour, legend with counts) · label_pieces:true (#0, #1 … connected pieces) · label_attrib:"name"
                   draws the text of a string or int attribute, one label per distinct value at the centre of its elements.
                   point_numbers / prim_numbers label visible elements up to max_labels.
  What do the colours mean?                        color_by + legend:true (gradient bar with min/max, or categorical swatches)
  What shape is it?                                shading:"matcap" (clay, reads form) · "ao" (ambient occlusion: creases and
                   cavities darken; ao_radius px) · "flat" (facets, ignores N)
                   shading:"zebra" reflects black and white stripes to show how smoothly surfaces flow.
  How do the materials read? Roughness, metal, maps?  shading:"pbr": the metallic-roughness material glTF export writes
                   (base colour factor or map, tangent-space normal map in the exported MikkTSpace frame, orm or
                   roughness map, metallic, emissive, unlit). PBR uses key, fill, rim and sky/ground light, with GGX
                   specular and ACES tone mapping. The plain rig follows the camera. Exposure is in stops (default 0). The same graph
                   gives the same PNG. Texture files are read from disk; missing or non-PNG maps are not evaluated
                   (named in the notes). Transparency follows the exported alpha mode: alpha_mode "mask" cuts out
                   pixels below alpha_cutoff (alpha × base colour map alpha), "blend" (or alpha below 1 under "auto")
                   is composited over what is behind, prim by prim from back to front; the inspection shadings
                   (default, flat, matcap, zebra, ao) keep drawing blend materials as surfaces. color_by and highlight tint
                   the shaded material (the attribute colour lit by the material's brightness); checker is not shown.
                   Vertex colour, as in glTF export: a named material wins (its base colour factor or map; the prims'
                   Cd is not shown, a note says so), Cd colours prims without a material. cd:"multiply" also tints a
                   named material with Cd (vertex paint), cd:"ignore" never shows Cd; cd:"auto" is the default.
  Are the values right (light and dark, without colour)?  grey:true works with "pbr" and "matcap" and defaults to "pbr".
                   PBR uses neutral 18% grey with the rig and environment at their luminance. Roughness, metallic, normal and
                   ORM maps, alpha and emissive still apply in pbr. Matcap uses uniform clay in place of material
                   colours, vertex colours and base colour maps.
POLYGON EDGES: wireframe "auto" (the default) draws polygon edges on meshes under 6,000 polygons, never under shading
  "pbr" or textures:true (they would read as marks in the material); the footer says EDGES AUTO when it draws them.
  wireframe:false hides them, true draws them always.
Labels never overlap: ones without room are skipped (note says how many; raise size or lower max_labels).
view_labels:false drops each view's name label and the persp axis gizmo (clean thumbnails, e.g. those of TopoTopo's own packages).
Heightfields draw at most heightfield_res quads per side (default 256; "full" = every sample): a larger field is
  drawn decimated (a 513 × 513 field at 257 × 257) and the footer and a note say so. They show the mask in red;
  heightfield_layer:"flow" shows another layer (0..1 layers as they are, others from their min to their max, named
  in the legend) and "none" none.
Examples: render {views:["persp","section"], section_axis:"z", wireframe:"hard", label_groups:true}
          render {views:"turntable", shading:"matcap"} · render {glyphs:"N", clip:{axis:"x", offset:0.5}}
CLI: several renders per cook: the options after a --render apply to that render, up to the next --render; options before the
  first --render apply to every render. Example: both renders 1200x600; side.png the front view over the reference,
  beauty.png a pbr three-quarter view:
    topotopo g.json --size 1200x600 --render side.png --views front --underlay ref.png --render beauty.png --views front_left --shading pbr
CLI: --wireframe all --section y:0.5 --clip x:0.5 --glyphs N --labels groups,pieces --shading matcap --legend --size 1600 --render-scale 2
     --views front --glyphs comb
  --shading pbr --exposure 0.5 --views front_left --size 1600x600 --transparent --no-grid --sockets
  --azimuth -90 --elevation 10 --look-at 0.6,0.15,0 --zoom 4 --ortho-scale 0.5
  --from 6,1.7,9 --to 0,2,0 --fov 60 (a camera by position)
  --underlay ref.png --underlay-opacity 0.6 --underlay-fit width (CLI paths are relative to the current folder)
  --no-view-labels --heightfield-res full --heightfield-layer flow`,

  export: `EXPORT
export {output:"crate"} / export {} (the default output) / export {all:true}: the graph's export targets (help topic
  "graph": "export" on the graph or an output), written inside exports/, the same files the viewer's Export buttons write.
  An export refuses to replace files changed after TopoTopo wrote them or files TopoTopo did not write.
  To replace them, pass overwrite: true to export, pass --overwrite on the CLI, or choose Replace in the editor.
PATHS: one rule for the CLI, the MCP server and the viewer: relative paths inside a graph (file nodes, material maps,
  image files) read from its package folder, the nearest folder with a .topo file at or above the graph file, else
  the graph file's folder (MCP: the server's folder); exports/ is that package's (a graph in <package>/graphs/ exports into
  <package>/exports/, never beside itself), and exports/.outputs.json records the files by their package paths. The
  CLI's own --render / --export / --underlay paths are relative to the current folder.
export {path:"exports/thing.glb"} — format from the extension:
  glb / gltf    glTF 2.0 via gltf-transform (recommended for Unreal, Blender, web)
  geo           Houdini JSON geometry: every attribute (all classes), group and polyline, lossless (precision 64 or 32)
  csv           point stream, one row per point: P.x,P.y,P.z,N.x,…,pscale,name (strings quoted); prims are ignored
  points.json   {format:"topotopo-points", count, attributes:{P:{type,size,data}}} (same schema on import)
  obj           vertex colours; prims with a "material" get usemtl and <name>.mtl beside it (Kd / Ke linear, as Blender
                reads them; d, Pr / Pm and Ns; map_Kd / norm / map_Pr, "image:<name>" maps as PNGs in <name>_textures/)
  usda ply stl json (lossless topotopo)
  textures      format:"textures", path = a folder: every image volume as <image>.png (help topic "textures")
Options: up_axis "y" (default) | "z", scale (100 = m → cm), split_by_name (one mesh per prim "name", default true),
  custom_attribs (extra numeric attributes: default off for glb / gltf / usda and the GLBs of instance rows and bundles,
  on for ply; below), materials (default true), vertex_colors (glTF, default false: prims with a named material are
  written in that material, their Cd dropped; true keeps Cd as COLOR_0 there too, below), compress "none" | "meshopt" (EXT_meshopt_compression + KHR_mesh_quantization,
  ~3× smaller; for web engines such as three.js/Babylon.js) | "draco" (only with the optional draco3dgltf package),
  quantize (KHR_mesh_quantization alone), tangents "auto" | "preserve" | "none" (glTF TANGENT, below), attributes ["P","pscale",…] (csv / points.json), pcg / pcg_struct (csv),
  precision 64 | 32 (geo), instancing "packed" | "expand", instances "rows" | "expand" (csv / points.json of packed
  prims), meshes (instance rows: also write one GLB per source, default true), maps "embed" | "external" | "none"
  (glb / gltf texture maps, MAPS below). For Unreal and Blender keep the default uncompressed GLB.
  Packed source names come from a single prim "name" value, then detail "source_name", then source_<i>, and are made safe and unique.
MAPS (glb / gltf; CLI --maps, export targets and the export tool "maps"): where the images of the materials go.
  embed (default): inside the file. Self-contained, but every module carries full copies of the maps it uses.
  external: each distinct image is written once as <image>-<hash>.png (or .jpg) in a shared maps/ folder and the glTF
    references it by relative URI: maps/ beside the export file, and exports/maps/ for export targets (--export-all,
    the viewer's Export, export {all:true}), so every output of a package reuses the same files and a run writes each
    map once. The name carries the image's content hash, so two images never overwrite each other and an unchanged map
    is not written again; a changed map gets a new file (clear maps/ and export again to drop the old ones).
  none: no images and no texture slots: material names and factors only (each material as if it had no maps: its own
    base colour, roughness and metallic; the material extras still name its maps). For an engine that supplies the maps
    by material name; the glTF stays small and nothing is read or encoded.
SOURCE: every export (export tool, export targets and the viewer's Export and Download buttons, the CLI's --export and
  --export-all) records how it was made, so it can be made again: a "source" block {graph, graph_sha256 (SHA-256 of the graph JSON as
  cooked: vars after overrides, keys sorted, no whitespace), nodes_sha256 (SHA-256 of the nodes the node's cook reads:
  it, its inputs and the nodes its params name, theirs in turn, without their ui and note; an edit to another output's
  nodes leaves it), files_sha256 (only for a graph in a package: SHA-256 of the package files its cook may read
  besides the graph file: its other graphs, assets/ and inputs/), output (a named output, else null), node, frame, fps, vars
  (all of them, after overrides), seeds (the seed params the graph sets, by node: "loop/pts" inside a body, as written),
  packages (only when the graph uses packages: "owner/name@version" → the version's hash, every version it uses, and
  "owner/name@working" → the hash of a working folder the export followed), followed (only when it followed one: those
  packages, no published version; the export is made again only from those folders as they were, and replay passes
  --follow for each; help topic "packages", EXPORTING FROM A WORKING FOLDER),
  export: {format, options: every option the format reads, the given ones and the defaults of the rest}, topotopo (the
  version), engine_sha256 (SHA-256 of the engine's own code: its src/ or dist/ tree, kernels, fonts and package.json)}. png16 / r16 carry it in their .json sidecar, csv / points.json
  instance rows in <name>.meshes.json, unreal_landscape in landscape.json; every other export writes <file>.source.json
  next to the file ({format:"topotopo-export-source", version, files, source}; a textures folder: source.json inside
  it), and glb / gltf also carry it as an object in asset.extras.source. GLBs cooked for Unreal store that field as a
  canonical JSON string for Interchange. Nothing in it depends on the time or the machine: the same
  graph, values and options give the same bytes, and a later version changing a default does not change what the
  record replays. Replay on the command line: topotopo <graph>.json --output <output> (or --node <node>) --frame <frame>
  --fps <fps>, one --follow <package> per followed package, one --var <name>=<value as JSON> per var, --format <format>, every option as its flag (up_axis "z" →
  --up-axis z, custom_attribs false → --no-custom-attribs, layers ["a","b"] → --layers a,b) and --export <path>. e.g.
    topotopo graphs/crate.json --node h --frame 1 --fps 24 --format glb --compress none --custom-attribs
      --instancing packed --materials --no-quantize --scale 100 --split-by-name --tangents auto --up-axis z --export crate.glb
  These sidecars and manifests are metadata of the file beside them: inputs list and the viewer show
  them with it (kind "metadata"), and a file node reading one says what to read instead.
EXPORT-ALL (CLI --export-all): cooks and exports each published output. A viewer-only output ("publish":false) is
  cooked only if a published one needs it. An output without a target uses the editor's first fitting format when
  available. Otherwise its line asks for an export target. Each line says written, unchanged or FAILED with the
  reason. Successful outputs can be written even when another output fails. The last line counts each status, and
  any failed output exits 1. In a package, an export is kept when its last export would be made
  the same: its receipt in exports/.outputs.json, every file it wrote still there, and the record's source block equal
  to the one an export would write now but for graph_sha256 and seeds (so its nodes, vars, frame, fps, packages, files
  of the package, export options and the engine's code: any edit to it, as in a source checkout under one version,
  exports again). Its line says "unchanged" and the path kept. Use --force to write those exports again too.
  A graph in no package writes its exports on every run.
glTF layout: one node+mesh per "name", one primitive per material. Polygons → TRIANGLES, polylines → one LINE_STRIP each
  (LINES above 256 curves), loose points → POINTS with pscale as _PSCALE. Scene empties (scene_null: isolated points with
  scene_empty 1, name, parent, orient, scale) → meshless nodes (sockets) under their parent: the scene, another empty or
  a uniquely named mesh, with the local TRS that keeps their geometry-space placement; set point attributes → node extras;
  missing, ambiguous or cyclic parents and GPU-instanced parents are errors; import brings them back. N → NORMAL (else computed, 60° cusp),
  uv/uv2 → TEXCOORD_0/1 (V flipped), Cd (+Alpha) → COLOR_0 (not on prims with a named material unless vertex_colors,
  MATERIALS below). TANGENT (tangents "auto", the default): MikkTSpace
  tangents (xyz + handedness w) for every primitive whose material has a normal map, computed per corner before
  vertices are welded (uv seams, hard normals and mirrored islands keep their own frames), the same frame bake_normal
  bakes in. Other primitives use the point/vertex "tangent" attribute. A float[3] tangent gets its w from MikkTSpace.
  Zero-length or non-finite directions use the generated tangent. A float[3] without UVs is skipped with a warning.
  "preserve" uses the supplied attribute even on normal-mapped primitives (invalid float[4] values are an error). "none" omits
  TANGENT. Collapsed uvs on normal-mapped primitives are reported. Import reads TANGENT as point "tangent"
  (transforms keep it: xyz rotated, w flipped by mirrors).
  Custom attributes (custom_attribs true): every other numeric point/vertex attribute of size 1-4 → _NAME (upper-cased,
  float or the smallest int type), mesh extras keep the original names and types, and packed instances carry their
  anchor attributes as per-instance accessors (carrying lot / edge / source ids there: help topic "instancing",
  IDENTITY). The attributes only scene empties use (scene_empty, parent, orient, scale,
  their extras) never become mesh channels.
MATERIALS: the material node writes prim "material" + the detail table. A named material wins: its prims export in that
  material as it is and their Cd / Alpha are dropped (Cd left from colouring parts does not become COLOR_0 or a second,
  white or tinted copy of the material). Prims without a material, and every prim with vertex_colors:true, keep their
  Cd: not all white → baseColor white × COLOR_0 with the material's metallic/roughness/emissive (one constant Cd is
  folded into the factor). a material's own alpha < 1 (or alpha_mode blend) → alphaMode BLEND; vertex Alpha is data: it stays COLOR_0.A and never changes the mode; unlit → KHR_materials_unlit; emissive above 1 → KHR_materials_emissive_strength.
TEXTURES: material {base_color_map, normal_map, roughness_map} (PNG/JPEG paths relative to the package folder; the mesh
  needs uv). glb/gltf embed the images (baseColorTexture, normalTexture, metallicRoughnessTexture = roughness in green; a
  map replaces its factor; beside a metallic above 0 a separate roughness map is written repacked, blue 1, so the
  metallic stays the material's value). usda: UsdUVTexture shaders reading primvars:st, asset paths relative to the .usda. geo/json
  keep the paths in the material table. glTF import records texture paths (or "embedded:<name>") without decoding.
  "image:<name>" textures (texture_to_material, texture nodes) are image volumes of the geometry: glb/gltf encode them
  to PNG in memory, usda writes <name>_textures/<image>.png next to the .usda, format "textures" writes every image as
  PNG into a folder (layers: extra layers); an orm map becomes glTF's occlusion + metallicRoughness texture. Topic "textures".
  USD materials: UsdPreviewSurface per table entry under /root/materials, bound per mesh or per GeomSubset.
UNREAL: import the GLB (Interchange): meshes, materials and vertex colours. PCG points: export csv with pcg:true
  (Name, Position.X/Y/Z, Rotation.Roll/Pitch/Yaw, Scale.X/Y/Z, Density, Color.R/G/B/A, Seed, then other attributes).
  Unreal space: X = x, Y = z, Z = y (Y/Z swap, like Unreal's glTF importer and Houdini Engine), centimetres (scale
  default 100). Rotation from orient, else N (+Z) and up (+Y), then rot; Scale = scale × pscale; Seed = seed or a hash.
  For a DataTable use pcg_struct:true: Position "(X=…,Y=…,Z=…)", Rotation "(Pitch=…,Yaw=…,Roll=…)", Scale, Density,
  Color "(X=r,Y=g,Z=b,W=a)", Seed. Create a row struct {Vector Position; Rotator Rotation; Vector Scale; float Density;
  Vector4 Color; int Seed} (+ any extra columns), import the CSV as a DataTable with it, then in a PCG graph use
  "Load Data Table" (or Get Data Table Row) and map Position/Rotation/Scale/Density/Color/Seed onto the point
  properties ($Position …) with Attribute Rename/Copy if your version keeps them as attributes; spawn with Static Mesh Spawner.
INSTANCE STREAM (csv / points.json of packed prims, instances "rows"): one row per instance in prim order. P = anchor
  position, orient + scale = the instance 3×3 decomposed (mirror = negative scale x), Mesh = the source name (its single
  prim "name", else source_<i>; the same names as the glTF nodes and USD prototypes), then every other anchor point /
  packed prim attribute (id, variant, tint, height…). The transform inputs (N, up, orient, rot, scale, pscale, trans,
  pivot) are not repeated: copy_to_points folded them into the transform. pcg:true writes Position/Rotation/Scale
  (Unreal cm, degrees) + Mesh right after Seed. Next to it: <name>.meshes.json (Mesh → <name>_meshes/<Mesh>.glb,
  instance counts, bounds, materials) and the GLBs (one source each, metres, Y-up, at the origin; meshes:false skips them).
UNREAL LANDSCAPE BUNDLE: export {format:"unreal_landscape", path:"exports/level"} (a directory; a path ending in .json
  names the manifest) of a geometry with a heightfield, plus the meshes/instances to place on it (merge them):
  landscape.json (manifest), heightmap.png + heightmap.json (png16 + sidecar), layers/<layer>.png (every other layer, 8-bit;
  layers outside 0..1 normalised, the range in the manifest), objects.glb (meshes + EXT_mesh_gpu_instancing instances),
  objects_expanded.glb (the same with real copies, for importers without the extension),
  instances.csv + instances.meshes.json + meshes/<Mesh>.glb (the instance stream). landscape.* in the manifest gives
  Unreal's import layout for the heightmap (section size, sections per component, components, overall resolution: exact
  for 127/253/505/1009/2017/4033 samples), scale, new_landscape_location_cm (the centre: the New Landscape panel centres
  on it) and actor_location_cm (the corner, where the actor ends up).
  Tiled terrain: export {format:"unreal_landscape", path:"exports/level", tile_size:1008}. tile_size is QUADS per
  tile (0, the default, keeps the existing single-landscape files byte-identical); 1008 gives 1009 samples per tile.
  The tile size must fit Unreal components exactly. Typical samples: 253 = 63 quads/section, 2×2 sections/component,
  2×2 components; 1009 = 63, 2×2, 8×8; 2017 = 63, 2×2, 16×16. Sections of 127 quads instead give 2033 samples for
  2×2 sections and 8×8 components (127 does not divide 1008 or 2016).
  Version-2 landscape.json adds tile_grid (tile_size_quads, grid, source_resolution, padded_resolution, padding) and
  tiles[]. Each tile records grid_position, inclusive sample_min/sample_max, relative world_offset_cm, heightmap,
  layers and instances. Shared landscape.section_size_quads / sections_per_component and tile_grid.tile_components
  describe each tile's component layout. tiles/<x>_<y>/heightmap.png + heightmap.json and layers/*.png
  share their last/first row or column exactly; all heights and weight layers use one shared encoding range.
  Non-fitting source edges are padded by repeating the last column/row; padding.right/bottom records the added
  samples. Padding extends the terrain at the same cell size, without moving the source or its instances.
  tiles/<x>_<y>/instances.csv partitions the global instances.csv by anchor X/Z: a seam belongs to the tile on its
  positive side, the outer boundary and outside anchors clamp to the outer tile. Every row is kept exactly once,
  with its original world transform; instances.meshes.json and meshes/*.glb are shared across all tiles.
  TopoTopo.ImportScene reads tiled manifests directly: partitioned levels use Landscape streaming proxies; plain
  levels use one Landscape with the tile components. Each tile gets its own HISM actor, with shared meshes,
  LandscapeLayerInfo assets and generated landscape material. npm run export:demo -- --tiles 2 writes a 2×2 demo
  of the unreal_landscape example to out/unreal_landscape_tiled/ (126 quads / 127 samples per tile, no padding).
  In PowerShell, use npm.cmd to pass --tiles.
  Export keeps the dense source and root/tile file bytes in memory; standard heightfield nodes retain their existing
  4097×4097 total-sample cap. Unreal imports a full assembled grid before proxy splitting; large-grid memory is not bounded by tile_size.
  Manual single-landscape import (Unreal 5.8, tile_size:0): 1. Landscape mode (Shift+2) > Manage > New > Import from File, heightmap.png. 2. Section
  Size, Sections Per Component, Number of Components from landscape.json; Overall Resolution must match. 3. Location =
  new_landscape_location_cm, Rotation 0, Scale = landscape.scale. 4. One landscape material layer per layers[] entry;
  assign layers/<name>.png in the import panel (or Paint > Target Layers > Import). 5. Import. 6. objects.glb through the
  Interchange glTF import at the origin (X = x, Y = z, Z = y, cm), or meshes/*.glb + instances.csv for PCG / ISM by Mesh.
HOUDINI: Use a File SOP to load .geo (or glb/obj/usd). Houdini 22 loads packed .geo instances as Packed Geometry with their point attributes intact.
  The .geo export writes /mat/<material name> to shop_materialpath on each prim with a material, including inside packed sources, and keeps material and the materials detail table.
  Run integrations/houdini/topotopo_materials.py to build the shaders under /mat from the exported table.
  For CSV points, use a Table Import SOP and map P.x/P.y/P.z → P (and other columns).
BLENDER: File > Import > glTF 2.0 (custom attributes, exported with custom_attribs:true, arrive as mesh attributes
  named _NAME).
PACKED INSTANCES (help topic "instancing"): glb/gltf write EXT_mesh_gpu_instancing (per-instance attributes with
  custom_attribs:true), usda a PointInstancer (per-instance primvars with custom_attribs:true), geo PackedGeometry prims, csv/points.json the instance stream, json keeps
  them; obj/ply/stl expand them. Option instancing "expand" writes real geometry everywhere.
SPLINES (Bezier/NURBS prims, help topic "curves"): every format but json writes the evaluated polylines (closed curves as
  polygons), with a note; json keeps the spline prims. convert_curve first to choose the resolution.
Heightfields: png16 (.png) / r16 (.r16, .raw) heightmaps with a .json sidecar (range + Unreal Landscape scale/location),
mask_png (8-bit weight layers; layers: [...]; with two or more layers one file each, named <name>_<layer>.png); height_min/height_max fix the range. See help topic "heightfield".
IMPORT (file node): obj, stl, ply, glb/gltf (meshopt; Draco with draco3dgltf; external .bin; node transforms;
  EXT_mesh_gpu_instancing as packed prims with their _NAME instance attributes on the anchors, instancing:"expand" for
  geometry; names → "name", materials → "material" + table with texture paths), geo and uncompressed bgeo
  (Houdini; embedded packed geometry → packed prims; not .bgeo.sc; volumes and packed disk prims skipped), csv (P.x | x,y,z | P[x] | Unreal Position.X or struct cells), points.json,
  json (topotopo, points stream or Houdini geo, detected). up_axis "z" converts Z-up sources.`,

  verify: `VERIFY YOUR WORK (cheap checks before reaching for a render)
1. ASSERT IN THE GRAPH: an assert node passes geometry through and fails the build/edit when an invariant breaks,
   with one message listing every failed check and its measured value.
   {"type":"assert","in":["out"],"params":{"watertight":true,"no_flipped":true,"max_prims":20000,
     "bbox_min":[-5,0,-5],"bbox_max":[5,10,5],"expr":"pieces == 1 && volume > 2"}}
   Checks (all off by default): watertight, manifold, no_flipped (winding + closed pieces facing outward; cavity walls
   of hollow solids are fine), min_points/max_points, min_prims/max_prims (-1 = off), bbox_min/bbox_max ([x,y,z] or
   null), min_edge_length, no_degenerate (zero-area faces, coincident points within tolerance), no_self_intersections
   (BVH, stops after max_tests candidate pairs and says so), attrib (must exist; attrib_min/attrib_max bound its first
   component; attrib_class), group (exists and is non-empty), expr (JS over npoints nprims nvertices npolys nlines
   bbox.min/.max/.size/.center (.x .y .z) volume area pieces open_pieces genus closed boundary_edges, and the graph
   vars by their bare name: "npoints == count * 8"). As in every expression a var comes first: with a slider "pieces",
   pieces is the slider and geo.pieces the measurement (geo holds every measurement), so "geo.pieces == pieces" reads
   both; an expr that reads such a name bare, without geo, gets a warning naming the clash.
   Heightfields and images have no points, so they have checks of their own: heightfields / images (names that must
   exist; * wildcards), then for the ones named (every one when empty) samples ([x, z] or one number), height_min /
   height_max (every height sample), match ("edges" | "all": the heightfield against the reference heightfield wired
   to input 1, at the same world X and Z, within match_tolerance: a tile cooked on its own against its map),
   image_size ([w, h] or one number) and image_min / image_max (every channel of every layer; NaN fails):
   {"type":"assert","in":["tile","map"],"params":{"label":"seamless","match":"edges","height_min":0,"height_max":"=relief"}}
   {"type":"assert","in":["maps"],"params":{"label":"maps","images":"stone_*","image_size":"=resolution","image_min":0,"image_max":1}}
   on_fail: error (default) | warn | mark → detail assert_failed (count) + assert_report, groups assert_fail;
   then render {highlight:"assert_fail"} shows where. Each assert records stats checks/failed in the cook report.
   Every failed check names its first offender: the part (prim "name", groups) and its world position.
   inspect {detail:"topology"} says whether the mesh is a closed solid and, when not, why: open edges (counted after
   welding the vertex splits of uv/normal seams, which a re-imported GLB has), non-manifold edges, flipped faces, pieces
   facing inward, degenerate faces, each with a count, where the first one is and the fix. Solid ops (boolean …) give
   the same causes when they refuse a mesh.
2. EXPLAIN AFTER A BUILD/EDIT: explain {graph, node?} describes the result in words, e.g.
   "reads as: one closed piece, box-like, 2 × 1 × 1 m, 3 cm thin walls, mirror-symmetric in x, z", then pieces,
   watertight/genus/boundary loops, flipped normals, symmetry planes, principal axis + aspect, sampled thickness,
   degenerate faces, polygon mix, attributes, groups. Compare it with what you meant to build.
3. DIFF TO SEE WHAT A CHANGE DID: graphs {action:"duplicate", name:"main", to:"before"} → edit → diff {a:"before", b:"main"}:
   counts, bbox delta, topology/volume, attribute and group changes, heightfields, images and SDF grids (sample by
   sample), Hausdorff + mean distance, per-point displacement (same point count), verdict. a/b: "graph", "graph/node" or {graph, node, frame} (two nodes or two frames work too).
   render:true overlays them: grey = unchanged, blue = only in b, orange = only in a.
4. RENDER for what text cannot tell (proportions, style); inspect for one attribute's numbers.
5. INSPECT {detail} (CLI --inspect <detail>):
   summary (default)  one screen: counts and triangles, bbox in metres to the millimetre, parts (prim "name"),
                      materials and their maps, images, uv state (charts, in-tile overlap, tiling, utilization), closed
                      or open edges (after welding seam splits). It says when the UV overlap check exceeds the summary
                      budget or the mesh exceeds 200,000 triangles. Use detail "uv" for the detailed check.
   budget             triangles per part (prim "name": each exports as its own mesh), split per LOD when the names
                      end in _lod0, _lod1 …, and per node (the triangles each node adds over its inputs), sorted, with
                      totals; packed instances count expanded. json:true (CLI --json) appends it as JSON
   scene              the glb export read back from its bytes: the node tree (meshes, sockets and their parents, world
                      and local positions), triangles per mesh, materials with factors and maps, images with size;
                      export_options (CLI: the export flags) as the export takes them
   topology / uv / attributes / elements / all   (see above and help topic "uv")
MEASURE NODES (category measure) turn shape into attributes for masks and colour:
  curvature   type mean|gaussian|principal_min|principal_max|convexity (1/m; normalize → 0..1) — wear on convex edges
  occlusion   mode occlusion → ao 0..1 | cavity → cavity 0..1 | thickness → metres (rays inward; closed meshes);
              optional occluder input — dirt in crevices, scatter masks under overhangs, thin-wall checks
  distance    to a mesh surface, curves or points (second input); signed (inside < 0), max_distance, extra → nearest_prim/uv/P
  e.g. {"type":"occlusion","in":["rock"]} → {"type":"color","params":{"mode":"ramp","attrib":"ao","range":[0,1]}}`,

  cloth: `CLOTH AND PRESSURE (category "sim": drape, inflate; XPBD, Vellum-lite)
drape simulates input 0 as cloth for "steps" steps of 1/fps s and outputs the last state: the same points, prims and
attributes with P moved plus v, rest_P (the input positions), N and pinned. Not time-dependent: every cook simulates from
the input ("steps": "=frame" re-simulates per frame; use solver for frame-to-frame feedback).
INPUTS: 0 cloth (any polygon mesh; quads stay quads; polylines become strings), 1 collider (static mesh, optional),
 2 pins (points: the nearest cloth point to each is pinned; pin_snap:true moves it onto the pin first).
PINS: pin_group "@P.y>1.99" (a top edge), a point attribute pin != 0, or input 2. Tethers keep pinned cloth from sagging.
RECIPES
 tablecloth: grid {size:[2,2], divisions:[40,40], center:[0,1.2,0]} + box table → drape(grid, table) {steps:100}
 tarp over props: merge the props (crates, rocks) into input 1; thickness 0.02-0.03; bend_stiffness 0.003 for a stiff tarp
 banner: grid {plane:"xy"} → drape {pin_group:"@P.y>1.99", wind:[0,0,2]} (wind 5+ m/s flies light cloth flat)
 hang from hooks: drape(cloth, null, hooks) {pin_snap:true}
 cushion: box {size:[0.8,0.2,0.8], divisions:[16,4,16]} → inflate {pressure:1.6} (gravity [0,-9.81,0] + floor:true rests it)
 balloon: sphere → inflate {pressure:2.5, stretch_stiffness:300} (a soft skin stretches)
PARAMS are physical and independent of the step size: stretch_stiffness N/m (1e4+ ≈ inextensible), shear_stiffness N/m,
 bend_stiffness N·m (1e-5 silk … 1e-2 leather), density kg/m², damping 1/s, drag ½ρCd. steps = settle time (steps/fps s);
 raise substeps (not iterations) for stiffer cloth and cleaner contacts. thickness keeps points off colliders and the
 floor; self_collision (off by default) works with thickness ≈ half the edge length; max_points guards the cost.
CHECK: inspect stats (substeps, contacts; inflate: volume_ratio); render views "persp" for the folds.
LIMITS: collision is per point plus sharp corners (a sharp collider edge can pass between the points of a coarse cloth: refine it),
 colliders are static, contacts are found once per step, no tearing, plasticity or cloth-on-cloth friction.`,

  recipes: recipesText(),
};

/** The help topics: "examples" (generated from the example cards, src/mcp/examples.ts) and the written ones. */
export function topicList() {
  return ['examples', ...Object.keys(TOPICS)];
}

/** A help topic's text ("overview" or "instructions": the operating guide), or null for a name that is not a topic. */
export function topicText(name: string): string | null {
  if (name === 'overview' || name === 'instructions') return INSTRUCTIONS;
  if (name === 'examples') return `${examplesIndexText()}\n\nFor techniques smaller than a full example, see help topic "recipes" for Island with a sea, Objects placed on terrain and Prop with variants and LODs.`;
  return Object.hasOwn(TOPICS, name) ? TOPICS[name] : null;
}

function paramLine(name: string, pd: ParamDef): string {
  let d = pd.default;
  if (pd.type === 'graph') d = '{nodes, output}';
  const def = d === undefined ? '' : ` = ${typeof d === 'string' ? JSON.stringify(d.length > 60 ? d.slice(0, 57) + '...' : d) : JSON.stringify(d)}`;
  const range = pd.min !== undefined || pd.max !== undefined ? ` [${pd.min ?? ''}..${pd.max ?? ''}]` : '';
  const opts = pd.options ? ` {${pd.options.join('|')}}` : '';
  const al = pd.aliases?.length ? ` (aka ${pd.aliases.join(', ')})` : '';
  return `  ${name} ${pd.type}${opts}${def}${range} — ${pd.desc}${al}`;
}

/**
 * A package output's kind and tags (NodeDef.package) as every listing says them, "mesh [conifer, low-poly]" (a working
 * folder's output that pins no kind: "kind not pinned [...]"); '' for other node types.
 */
export function kindTags(def: NodeDef): string {
  const p = def.package;
  return p ? `${p.kind ?? 'kind not pinned'}${p.tags?.length ? ` [${p.tags.join(', ')}]` : ''}` : '';
}

export function nodeDoc(def: NodeDef): string {
  const out = [`## ${def.type} (${def.category})${def.aliases?.length ? ` aka ${def.aliases.join(', ')}` : ''}`];
  if (def.deprecated) out.push(`DEPRECATED: ${def.deprecated}`);
  out.push(def.summary);
  if (kindTags(def)) out.push(`what it is: ${kindTags(def)}`);
  if (def.description) out.push(def.description);
  if (def.usesTime) out.push('time-dependent: re-cooks when the frame changes (see help topic "time").');
  out.push(def.inputs.length ? 'inputs:' : 'inputs: none (generator)');
  def.inputs.forEach((i, k) => out.push(`  ${k} ${i.name}${i.optional ? ' (optional)' : ''}${i.multi ? ' (any number)' : ''} — ${i.desc}`));
  const ps = Object.entries(def.params);
  out.push(ps.length ? 'params:' : 'params: none');
  for (const [k, pd] of ps) out.push(paramLine(k, pd));
  if (def.outputs) out.push(`writes: ${def.outputs}`);
  if (def.example) out.push(`example: ${JSON.stringify(def.example)}`);
  return out.join('\n');
}

const CATALOG_STOP_WORDS = new Set('a an the of to for with in on and or by from into'.split(' '));
const CATALOG_EQUIVALENTS = [
  ['path', 'curve', 'spline', 'polyline', 'line'],
  ['bar', 'rod', 'pipe', 'tube', 'rail', 'cable', 'wire'],
  ['round', 'rounded', 'fillet', 'bevel', 'chamfer'],
  ['railing', 'handrail', 'balustrade', 'fence'],
  ['stair', 'step'],
  ['hole', 'cut', 'boolean', 'subtract'],
];

function catalogStem(word: string) {
  if (word.length <= 3) return word;
  // Preserve the stem's e in plurals such as curves and tubes.
  return /(?:[sxz]|ch|sh)es$/.test(word) ? word.slice(0, -2) : word.replace(/s$/, '');
}
const catalogWords = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(catalogStem);

/** The catalog by category, or ranked by matching search words. */
export function catalogText(defs: NodeDef[], filter?: { category?: string; search?: string; deprecated?: boolean; cli?: boolean }): string {
  let list = defs;
  const hidden = filter?.deprecated ? 0 : list.filter((d) => d.deprecated).length;
  if (!filter?.deprecated) list = list.filter((d) => !d.deprecated);
  if (filter?.category) list = list.filter((d) => d.category === filter.category);
  const cats = [...new Set([...CATEGORY_ORDER, 'asset', 'package', ...list.map((d) => d.category)])];
  const out: string[] = [];
  const entry = (d: NodeDef) => {
    const tags = kindTags(d);
    return `${d.type}${d.inputs.length ? '' : ' ◦'}${d.deprecated ? ' (deprecated)' : ''} — ${d.summary}${tags ? `  (${tags})` : ''}`;
  };
  if (filter?.search) {
    const query = catalogWords(filter.search).filter((word) => !CATALOG_STOP_WORDS.has(word))
      .map((word) => ({ word, equivalents: CATALOG_EQUIVALENTS.find((group) => group.includes(word)) ?? [word] }));
    const ranked = list.map((d) => {
      const names = [d.type, ...(d.aliases ?? [])];
      const wholeNames = new Set(names.map((name) => catalogStem(name.toLowerCase())));
      const nameWords = new Set(names.flatMap(catalogWords));
      const summary = new Set(catalogWords(d.summary));
      const details = new Set(catalogWords([d.description ?? '', kindTags(d), ...Object.keys(d.params)].join(' ')));
      let score = 0;
      for (const { word, equivalents } of query) {
        if (wholeNames.has(word)) score += 5;
        else if (equivalents.some((w) => nameWords.has(w))) score += 3;
        else if (equivalents.some((w) => summary.has(w))) score += 2;
        else if (equivalents.some((w) => details.has(w))) score += 1;
      }
      return { d, score };
    }).filter(({ score }) => score > 0);
    ranked.sort((a, b) => b.score - a.score || cats.indexOf(a.d.category) - cats.indexOf(b.d.category) || a.d.type.localeCompare(b.d.type, 'en'));
    for (const { d } of ranked.slice(0, 20)) out.push(`  [${d.category}] ${entry(d)}`);
    if (ranked.length > 20) out.push(`… ${ranked.length - 20} more`);
  } else {
    for (const c of cats) {
      const items = list.filter((d) => d.category === c);
      if (!items.length) continue;
      out.push(`[${c}]`);
      for (const d of items) out.push(`  ${entry(d)}`);
    }
  }
  out.push(filter?.cli
    ? '(◦ = generator, no inputs). --help-node <type or alias> for a node\'s params; --help-topic <name> for a topic: overview, ' + topicList().join(', ') + '; --help-example <name> for an example\'s card and graph'
    : '(◦ = generator, no inputs). Use help {nodes:[...]} for params. Help topics: ' + topicList().join(', '));
  if (hidden) out.push(`${hidden} deprecated node type(s) hidden (include_deprecated: true lists them).`);
  return out.join('\n');
}
