@tool
extends Node
## A single background queue for scene placements. Identical recipes share one cook.
## The source package and its normal outputs are never written by an instance.
const Generator := preload("generator.gd")
const Definition := preload("generator_definition.gd")
const Runner := preload("runner.gd")
const WORK := "res://.godot/topotopo/placements/"
const RESULT := "outputs/model/model.glb"

var host: EditorPlugin
var runner: Runner
var cooking := {}
var waiting := {}
var _next_check := 0
var _next_tick := 0
var _processed := {}
var _sources := {}
var _asset_shas := {}


func _ready() -> void:
	runner = Runner.new(host.project, host.editor_settings())


func reset() -> void:
	runner.settings = host.runner.settings
	runner.reset()
	for n in get_tree().get_nodes_in_group(Generator.GROUP):
		if n is Generator:
			n.request_update()


func stop() -> void:
	set_process(false)
	runner.kill_all()


func _process(_delta: float) -> void:
	var now := Time.get_ticks_msec()
	if host.headless or not host.first_scan_done or now < _next_tick:
		return
	_next_tick = now + 50
	if not cooking.is_empty():
		runner.poll(cooking.run)
		if cooking.run.exited:
			_complete()
	var root := EditorInterface.get_edited_scene_root()
	var check := now >= _next_check
	if check:
		_next_check = now + 1000
		_sources.clear()
		_asset_shas.clear()
		_sync_importers()
	if not root:
		waiting.clear()
		return
	var current := {}
	for n in get_tree().get_nodes_in_group(Generator.GROUP):
		if n is Generator and (n == root or (root.is_ancestor_of(n) and n.owner == root)):
			_tick(n, root, check, now)
			if n.wanted and n.wanted != n.built_key:
				current[n.wanted] = true
	for key in waiting.keys():
		if not current.has(key):
			waiting.erase(key)
	if not waiting.is_empty() and cooking.is_empty():
		var key: String = waiting.keys()[0]
		var item: Dictionary = waiting[key]
		waiting.erase(key)
		_start(key, item)


func _sync_importers() -> void:
	var fs := EditorInterface.get_resource_filesystem()
	if fs.is_scanning() or fs.is_importing():
		return
	var changed := PackedStringArray()
	for topo in host.packages:
		var st: Dictionary = host.packages[topo]
		if st.copy or st.root or st.cooking:
			continue
		var signature: String = host.record.file_content_sha(st.abs)
		if st.record is Dictionary:
			signature += str(st.record.get("sources", {}))
		if _processed.get(topo) == signature:
			continue
		_processed[topo] = signature
		if Definition.select_importer(topo):
			changed.append(topo)
	if not changed.is_empty():
		fs.reimport_files(changed)


func _files_changed(versions: Dictionary) -> bool:
	for path in versions:
		if not _asset_shas.has(path):
			_asset_shas[path] = host.record.file_raw_sha(ProjectSettings.globalize_path(path))
		if _asset_shas[path] != versions[path]:
			return true
	return false


func _tick(n: Generator, root: Node, check: bool, now: int) -> void:
	# Placed scenes are independent nodes, linked by source instead of
	# inheriting the importer's properties on every resource reimport.
	if n.scene_file_path == n.source and n != root:
		n.scene_file_path = ""
	if n.revision == "" or check:
		var topo := n.source
		if not _sources.has(topo):
			var graph_file := Definition.graph_path(topo)
			var sha: String = host.record.file_content_sha(ProjectSettings.globalize_path(graph_file)) if graph_file else ""
			_sources[topo] = sha if sha else "missing"
		if _sources[topo] != n.revision:
			n.configure(Definition.read_graph(topo), _sources[topo])
	if n.graph.is_empty():
		return
	n.sync_path(root)
	# An unchanged scene must not be tessellated, serialized and hashed every tick.
	if n.dirty_at == 0 and (not check or not _files_changed(n.file_versions)):
		return
	if n.dirty_at > now or Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT):
		return
	n.dirty_at = 0
	n.file_versions.clear()
	var values := n.values()
	if values.is_empty():
		n.wanted = ""
		return
	var files := {}
	var error := _files(n.graph.meta.generator.inputs, values, n.source.get_base_dir(), files)
	if error:
		n.set_issue(error)
		n.wanted = ""
		return
	var deps := {}
	for path in files:
		var digest: String = host.record.file_raw_sha(ProjectSettings.globalize_path(files[path]))
		n.file_versions[files[path]] = digest
		if digest == "":
			n.set_issue("Missing generator input: " + str(files[path]))
			n.wanted = ""
			return
		deps[path] = digest
	var key := recipe_key(n.revision, values, deps)
	if n.wanted == key:
		return
	n.wanted = key
	n.status_changed.emit()
	if n.built and n.built_key == key:
		if n.outdated:
			n.outdated = false
			EditorInterface.mark_scene_as_unsaved()
		n.set_issue("")
		return
	n.set_issue("")
	if not runner.settings.get("live_cook", true):
		n.set_issue("Enable Live Cook in the TopoTopo editor settings to refresh this placement.")
		return
	if cooking.get("key") != key and not waiting.has(key):
		waiting[key] = {"graph": n.graph, "values": values, "files": files, "deps": deps}


## Resolve only explicitly declared file inputs. Pass private package-relative
## copies to the portable graph, never absolute machine paths or Godot objects.
static func _files(fields: Dictionary, values: Dictionary, base: String, files: Dictionary) -> String:
	for name in fields:
		var field: Dictionary = fields[name]
		if field.type == "list" or field.type == "struct":
			for row in (values[name] if field.type == "list" else [values[name]]):
				var error := _files(field.fields, row, base, files)
				if error:
					return error
		elif field.type in ["mesh", "texture"] and values[name] != "":
			var path: String = values[name]
			if not path.begins_with("res://"):
				path = base.path_join(path)
			if not path.begins_with("res://") or path.simplify_path() != path or ":" in path.substr(6) or "\\" in path:
				return "Use an input file inside this project."
			var ext := path.get_extension().to_lower()
			if (field.type == "mesh" and ext != "glb") or (field.type == "texture" and ext not in ["png", "jpg", "jpeg"]):
				return "Unsupported %s file: %s" % [field.type, path]
			var key := "inputs/" + path.sha256_text().left(20) + "." + ext
			files[key] = path
			values[name] = key
	return ""


static func _write(path: String, json: Dictionary) -> bool:
	var file := FileAccess.open(path, FileAccess.WRITE)
	return file != null and file.store_string(JSON.stringify(json, "", false, true) + "\n")


func _start(key: String, item: Dictionary) -> void:
	var dir := WORK + key.left(32)
	var result := dir.path_join(RESULT)
	var seal := dir.path_join("complete.json")
	if FileAccess.file_exists(result) and Definition.read_object(seal).get("sha") == FileAccess.get_sha256(result):
		_publish(key, result)
		return
	if not runner.found():
		_fail(key, "Locate TopoTopo in the bottom panel to edit this generator.")
		return
	var abs_dir := ProjectSettings.globalize_path(dir)
	for child in ["graphs", "inputs"]:
		if DirAccess.make_dir_recursive_absolute(abs_dir.path_join(child)) != OK:
			_fail(key, "Cannot create the generator work folder.")
			return
	for path in item.files:
		var to := abs_dir.path_join(path)
		if DirAccess.copy_absolute(ProjectSettings.globalize_path(item.files[path]), to) != OK or FileAccess.get_sha256(to) != item.deps[path]:
			_fail(key, "Input changed or could not be copied. Check " + str(item.files[path]))
			return
	var graph: Dictionary = item.graph.duplicate(true)
	graph.vars.merge(item.values, true)
	graph.erase("outputs")
	var topo := abs_dir.path_join("model.topo")
	if not _write(topo, {"name":"placements/model", "graph":"model"}) or not _write(abs_dir.path_join("graphs/model.json"), graph):
		_fail(key, "Could not write the generator inputs.")
		return
	var job := {"package":topo, "into":dir.path_join("outputs"), "per_output_folders":true, "instancing":"packed",
		"skip":[], "report":abs_dir.path_join("report.json"), "timeout":runner.settings.cook_timeout}
	var run := runner.start([job])
	if run.has("error"):
		_fail(key, run.error)
		return
	cooking = {"key":key, "run":run, "result":result, "seal":seal}


func _complete() -> void:
	var job := cooking
	cooking = {}
	var run: Dictionary = job.run
	var pk: Dictionary = run.packages[run.order[0]]
	if not pk.ok or run.code != 0 or not FileAccess.file_exists(job.result):
		var message: String = pk.get("crash", "")
		if message == "" and pk.result is Dictionary:
			for output in pk.result.get("outputs", []):
				if output.get("errors", []).size():
					message = str(output.errors[0].get("message", "")).left(320)
					break
		if message == "":
			message = "The generator failed. Check the outline and input files."
		_fail(job.key, message)
		return
	_write(job.seal, {"sha":FileAccess.get_sha256(job.result)})
	_publish(job.key, job.result)


func _fail(key: String, message: String) -> void:
	for n in get_tree().get_nodes_in_group(Generator.GROUP):
		if n is Generator and n.wanted == key:
			n.set_issue(message)
	push_warning("TopoTopo: " + message)


static func recipe_key(revision: String, values: Dictionary, deps: Dictionary) -> String:
	return JSON.stringify([1, revision, values, deps], "", true, true).sha256_text()


func pack_model(path: String) -> PackedScene:
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	state.handle_binary_image = GLTFState.HANDLE_BINARY_EMBED_AS_UNCOMPRESSED
	if doc.append_from_file(ProjectSettings.globalize_path(path), state) != OK:
		return null
	var scene := doc.generate_scene(state)
	if scene == null:
		return null
	# In the editor GLTFDocument can return intermediate importer nodes.
	# Convert them before handling instancing or storing the playable result.
	for child in scene.find_children("*", "ImporterMeshInstance3D", true, false):
		if not child.mesh:
			continue
		var draw := MeshInstance3D.new()
		draw.name = child.name
		draw.transform = child.transform
		draw.mesh = child.mesh.get_mesh()
		for prop in child.get_meta_list():
			draw.set_meta(prop, child.get_meta(prop))
		child.replace_by(draw)
		draw.owner = scene
		child.free()
	host._post_import.convert_instances(scene)
	var output := PackedScene.new()
	var err := output.pack(scene)
	scene.free()
	return output if err == OK else null


func _publish(key: String, path: String) -> void:
	var output := pack_model(path)
	if output == null:
		_fail(key, "Cannot load the generated model in this scene.")
		return
	for n in get_tree().get_nodes_in_group(Generator.GROUP):
		if n is Generator and n.wanted == key:
			n.accept(key, output)
