@tool
extends RefCounted
## Compare the saved placements to the live editor's recipe without opening a level or running
## its node scripts. One instance per export/check keeps repeated references inexpensive.

const Generator := preload("generator.gd")
const Service := preload("generator_service.gd")
const Definition := preload("generator_definition.gd")
const Record := preload("record.gd")

var _record := Record.new()
var _graphs := {}
var _revisions := {}


func check_scene(path: String) -> PackedStringArray:
	var problems := PackedStringArray()
	if path.get_extension().to_lower() not in ["tscn", "scn"]:
		return problems
	# Linked scenes are checked at their own paths. Ignore scenes with no local placements.
	var found := false
	for dep in ResourceLoader.get_dependencies(path):
		if dep.ends_with("res://addons/topotopo/generator.gd"):
			found = true
			break
	if not found:
		return problems
	var packed := ResourceLoader.load(path, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	if not packed:
		problems.append("Cannot check placements in %s. Repair the scene and save it again." % path)
		return problems
	var state := packed.get_state()
	var nodes := {}
	var root: Node
	for i in state.get_node_count():
		var node := _saved_node(state, i)
		node.name = state.get_node_name(i)
		nodes[state.get_node_path(i)] = node
		if i == 0:
			root = node
		else:
			var parent: Node = nodes.get(state.get_node_path(i, true), root)
			parent.add_child(node)
	for node in nodes.values():
		if node is Generator:
			var reason := _problem(node, root)
			if reason:
				problems.append("%s (%s): %s Open the scene, let TopoTopo update and save it again." % [
					path, root.get_path_to(node), reason])
	if root:
		root.free()
	return problems


## Materialize just the transforms, outlines and our own inputs. PackedScene.instantiate()
## would also construct unrelated scene scripts and could start arbitrary game logic.
static func _saved_node(state: SceneState, index: int) -> Node:
	var props := {}
	for j in state.get_node_property_count(index):
		var key := state.get_node_property_name(index, j)
		props[key] = state.get_node_property_value(index, j)
	var kind := state.get_node_type(index)
	var node: Node
	if props.get("script") == Generator:
		var placement := Generator.new()
		placement.source = props.get("source", "")
		placement.built = props.get("built")
		placement.built_key = props.get("built_key", "")
		placement.outdated = props.get("outdated", false)
		placement.overrides = props.get("overrides", {})
		node = placement
	elif kind == &"Path3D":
		var path := Path3D.new()
		path.curve = props.get("curve")
		if props.has("metadata/" + str(Generator.OWN)):
			path.set_meta(Generator.OWN, true)
		node = path
	elif kind == &"Node3D" or (kind != &"" and ClassDB.is_parent_class(kind, &"Node3D")):
		node = Node3D.new()
	else:
		node = Node.new()
	if node is Node3D:
		node.transform = props.get("transform", Transform3D.IDENTITY)
		node.top_level = props.get("top_level", false)
	return node


func _problem(node: Generator, root: Node) -> String:
	if not node.built or not node.built_key or node.outdated:
		return "Missing or outdated generator output."
	var source := node.source
	if not _graphs.has(source):
		var graph_path := Definition.graph_path(source)
		if graph_path.is_empty() or not FileAccess.file_exists(source):
			return "Missing generator %s." % source
		_graphs[source] = Definition.read_graph(source)
		_revisions[source] = _record.file_content_sha(ProjectSettings.globalize_path(graph_path))
	if _graphs[source].is_empty() or not _revisions[source]:
		return "Cannot read generator %s." % source
	var revision: String = _revisions[source]
	node.configure(_graphs[source], revision)
	node.use_saved_path(root)
	var values := node.values()
	if values.is_empty():
		return node.issue if node.issue else "Generator inputs are missing."
	var files := {}
	var error := Service._files(node.graph.meta.generator.inputs, values, source.get_base_dir(), files)
	if error:
		return error
	var deps := {}
	for key in files:
		var sha := _record.file_raw_sha(ProjectSettings.globalize_path(files[key]))
		if sha == "":
			return "Missing generator input %s." % files[key]
		deps[key] = sha
	if Service.recipe_key(revision, values, deps) != node.built_key:
		return "Stale placement. The graph, settings, path or input files for %s changed." % source
	return ""


func check_project(dir := "res://", depth := 0) -> PackedStringArray:
	var problems := PackedStringArray()
	var files := DirAccess.get_files_at(dir)
	if depth > 64 or (depth > 0 and (files.has(".gdignore") or files.has("project.godot"))):
		return problems
	for file in files:
		if not file.begins_with("."):
			problems.append_array(check_scene(dir.path_join(file)))
	for folder in DirAccess.get_directories_at(dir):
		if not folder.begins_with("."):
			problems.append_array(check_project(dir.path_join(folder), depth + 1))
	return problems
