@tool
extends EditorExportPlugin
## Keeps TopoTopo's files out of exports, and lists in the export log every package whose outputs are failed, stale or
## never cooked (a plugin cannot fail an export; CI runs topotopo godot status --strict or tools/check.gd).
## The addon's .gd files never reach _export_file (Godot's GDScript exporter takes them first): topotopo godot setup
## adds addons/topotopo/* to every preset's exclude_filter.

const Generator := preload("generator.gd")
const Freshness := preload("generator_freshness.gd")

## A package's TopoTopo folders, never shipped (a safety net for a missing .gdignore), and its concept art.
const PACKAGE_DIRS := ["graphs", "assets", "inputs", "exports", "versions", "packages", "attachments"]
## Files at a package's top level that are notes and manifests, never shipped.
const PACKAGE_TOP := ["json", "md", "txt"]

## plugin.gd: the package checks.
var host: Object
var _package_of := {}
var _freshness: Freshness


func _get_name() -> String:
	return "TopoTopo"


func _export_begin(_features: PackedStringArray, _is_debug: bool, _path: String, _flags: int) -> void:
	_package_of.clear()
	_freshness = Freshness.new()
	if host == null:
		return
	for p in host.export_problems():
		get_export_platform().add_message(EditorExportPlatform.EXPORT_MESSAGE_ERROR, "TopoTopo", p)


func _export_end() -> void:
	_package_of.clear()
	_freshness = null


func _export_file(path: String, _type: String, _features: PackedStringArray) -> void:
	if skipped(path):
		skip()
		return
	# Godot can reuse a customized scene even after an unrelated input file changed.
	# Check the saved recipe on every export, before that cache is consulted.
	for message in _freshness.check_scene(path):
		get_export_platform().add_message(EditorExportPlatform.EXPORT_MESSAGE_ERROR, "TopoTopo", message)


## The editor keeps a packed snapshot per placement. Turn that snapshot into ordinary scene
## nodes in Godot's export copy. Never touch the open editor scene or invoke a cook here.
func _begin_customize_scenes(_platform: EditorExportPlatform, _features: PackedStringArray) -> bool:
	return true


func _get_customization_configuration_hash() -> int:
	# Bump when the placement conversion changes, to invalidate Godot's export cache.
	return 2


func _customize_scene(scene: Node, path: String) -> Node:
	var missing := PackedStringArray()
	var changed := finish_placements(scene, scene, missing)
	for name in missing:
		var message := "%s has no current saved output for %s. Open the scene and save it after generation." % [path, name]
		get_export_platform().add_message(EditorExportPlatform.EXPORT_MESSAGE_ERROR, "TopoTopo", message)
	return scene if changed else null


static func finish_placements(node: Node, root: Node, missing: PackedStringArray) -> bool:
	var changed := false
	for child in node.get_children():
		# A linked scene is converted in its own file. Still visit locally owned additions.
		if child.owner == root and finish_placements(child, root, missing):
			changed = true
	if node.get_script() != Generator:
		return changed
	if node != root and node.scene_file_path != "" and node.scene_file_path != node.source:
		return changed
	var result: PackedScene = node.built
	var model := result.instantiate() if result else null
	if node.outdated and model:
		missing.append(str(root.get_path_to(node)))
	if model:
		model.scene_file_path = ""
		node.add_child(model, true)
		_own_model(model, root)
	else:
		missing.append(str(root.get_path_to(node)))
	for child in node.get_children():
		if child is Path3D and child.has_meta(Generator.OWN):
			child.remove_meta(Generator.OWN)
			if child.get_child_count() == 0 and not child.get_script():
				child.free()
	if node.scene_file_path == node.source:
		node.scene_file_path = ""
	node.set_script(null)
	return true


static func _own_model(node: Node, root: Node) -> void:
	node.owner = root
	for child in node.get_children():
		_own_model(child, root)


## Whether an exported file is one of TopoTopo's: a .topo, preset or addon file, an obsolete .topows or
## topotopo-packages/ folder an older project may still hold (a .topo is the unit now), and inside a package folder
## (a folder holding a .topo) its top-level .json/.md/.txt files and everything under its TopoTopo folders.
func skipped(path: String) -> bool:
	if path.get_extension() in ["topo", "topows", "topopreset"]:
		return true
	if path.begins_with("res://addons/topotopo/"):
		return true
	if path.begins_with("res://topotopo-packages/") or path.contains("/topotopo-packages/"):
		return true
	var pkg := _package_dir_of(path.get_base_dir())
	if pkg == "":
		return false
	var rel := path.trim_prefix(pkg + "/")
	if not rel.contains("/"):
		return PACKAGE_TOP.has(rel.get_extension().to_lower())
	return PACKAGE_DIRS.has(rel.get_slice("/", 0))


## The nearest folder at or above `dir` that holds a .topo, or "".
func _package_dir_of(dir: String) -> String:
	var d := dir
	while d != "" and d != "res:" and d != "res://":
		if not _package_of.has(d):
			var found := false
			for f in DirAccess.get_files_at(d):
				if f.length() > 5 and f.ends_with(".topo"):
					found = true
					break
			_package_of[d] = found
		if _package_of[d]:
			return d
		d = d.get_base_dir()
	return ""
