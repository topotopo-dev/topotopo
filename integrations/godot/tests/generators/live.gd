@tool
extends EditorPlugin
## Only enabled in the disposable editor project prepared by run.mjs.

const HOUSE := "res://topotopo-examples/house/house.topo"
const WALK := "res://topotopo-examples/promenade/promenade.topo"
const WALL := "res://topotopo-examples/pieces/arcade.glb"
const STREET := "res://Street.tscn"

var host: EditorPlugin
var root: Node
var failures := 0


func _enter_tree() -> void:
	if OS.get_environment("TOPOTOPO_GENERATOR_TEST") in ["place", "reopen"]:
		_run.call_deferred()


func check(ok: bool, what: String) -> bool:
	print("PASS " if ok else "FAIL ", what)
	if not ok:
		failures += 1
	return ok


func until(test: Callable, seconds := 45.0) -> bool:
	var start := Time.get_ticks_msec()
	while not test.call():
		if Time.get_ticks_msec() - start > seconds * 1000:
			return false
		await get_tree().process_frame
	return true


func imported() -> bool:
	var fs := EditorInterface.get_resource_filesystem()
	if not host.first_scan_done or not host.runner.runs.is_empty() or fs.is_scanning() or fs.is_importing():
		return false
	for file in [HOUSE, WALK]:
		var cfg := ConfigFile.new()
		if cfg.load(file + ".import") != OK or cfg.get_value("remap", "importer", "") != "topotopo.generator" or not cfg.get_value("remap", "valid", true):
			return false
	return true


func place(model: PackedScene, parent: Node, label: String, x := 0.0):
	var n := model.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	n.name = label
	parent.add_child(n)
	n.owner = root
	n.position.x = x
	return n


## A preview from the importer can exist before a placement has ever cooked.
func current(n) -> bool:
	return n.dirty_at == 0 and n.issue == "" and n.built != null and n.built_key != "" and n.built_key == n.wanted


func meshes(n: Node) -> int:
	if n is MeshInstance3D and n.mesh and n.mesh.get_surface_count():
		return 1
	if n is MultiMeshInstance3D and n.multimesh and n.multimesh.mesh and n.multimesh.mesh.get_surface_count():
		return n.multimesh.instance_count
	var total := 0
	for child in n.get_children(true):
		total += meshes(child)
	return total


func _thumbnail_bounds() -> void:
	var importer = host._post_import
	var preview_root := Node3D.new()
	var piece := MeshInstance3D.new()
	piece.name = "Lamps"
	piece.mesh = BoxMesh.new()
	piece.set_meta("topotopo_instances", PackedFloat32Array([
		1, 0, 0, -5, 0, 1, 0, 0, 0, 0, 1, 0,
		1, 0, 0,  5, 0, 1, 0, 0, 0, 0, 1, 0]))
	preview_root.add_child(piece)
	piece.owner = preview_root
	importer.convert_instances(preview_root, true)
	var shape = preview_root.get_node("Lamps").get_child(0)
	check(shape.mesh.get_aabb().size.x >= 10 and not shape.visible, "thumbnail measures the row of repeated meshes")
	var packed := PackedScene.new()
	check(packed.pack(preview_root) == OK and packed.get_state().get_node_count() == 2, "thumbnail bounds stay out of the saved scene")
	preview_root.free()


func _run() -> void:
	for n in get_parent().get_children():
		if n is EditorPlugin and n.get_script() and n.get_script().resource_path == "res://addons/topotopo/plugin.gd":
			host = n
	if not check(host != null and not host.headless, "TopoTopo editor active"):
		get_tree().quit(1)
		return
	EditorInterface.get_editor_settings().set_setting("interface/editor/behavior/import_resources_when_unfocused", true)
	if OS.get_environment("TOPOTOPO_GENERATOR_TEST") == "place":
		if not check(await until(func(): return host.first_scan_done and not EditorInterface.get_resource_filesystem().is_scanning()), "empty project ready"):
			get_tree().quit(1)
			return
		check(host.packages.is_empty(), "example sources inert until requested")
		check(host.runner.found(), "engine located")
		host._dock.get_node("Box/Top/SetupProject").pressed.emit()
		if not check(await until(func(): return host.setup.state != "running") and host.setup.state == "ok", "panel setup: " + host.setup.text):
			get_tree().quit(1)
			return
		_thumbnail_bounds()
		var button: Button = host._dock.get_node("Box/Actions/Examples")
		check(button.visible, "sample installer available")
		button.pressed.emit()
		if not check(await until(func(): return FileAccess.file_exists(HOUSE) and FileAccess.file_exists(WALK) and FileAccess.file_exists(WALL)), "examples installed into project"):
			get_tree().quit(1)
			return
		check(not preload("res://addons/topotopo/examples.gd").install().is_empty(), "existing project directory protected")
	if not check(await until(imported), "both .topo files use the generator importer"):
		get_tree().quit(1)
		return
	var house_glb := HOUSE.get_base_dir() + "/outputs/house/house.glb"
	var walk_glb := WALK.get_base_dir() + "/outputs/promenade/promenade.glb"
	if not check(await until(func(): return host.topo_import_valid(house_glb) and host.topo_import_valid(walk_glb)), "both example outputs registered in the FileSystem dock"):
		get_tree().quit(1)
		return
	var house = load(HOUSE)
	var walk = load(WALK)
	if not check(house is PackedScene and walk is PackedScene, "both imports are PackedScenes"):
		get_tree().quit(1)
		return
	EditorInterface.open_scene_from_path(STREET)
	if not check(await until(func(): return EditorInterface.get_edited_scene_root() != null, 8.0), "open street"):
		get_tree().quit(1)
		return
	root = EditorInterface.get_edited_scene_root()
	var reopen := OS.get_environment("TOPOTOPO_GENERATOR_TEST") == "reopen"
	if not reopen:
		var path := Path3D.new()
		path.name = "Canal"
		path.curve = Curve3D.new()
		for p in [Vector3(-3, 0, 3), Vector3(3, 0, 3), Vector3(3, 0, -2), Vector3(-3, 0, -2)]:
			path.curve.add_point(p)
		path.curve.closed = true
		root.add_child(path)
		path.owner = root
		var left = place(house, root, "Left", -8.0)
		place(house, root, "Right", 8.0)
		var custom = place(house, path, "Custom")
		var promenade = place(walk, root, "Walk")
		check(meshes(left) > 0 and meshes(promenade) == 11, "imported previews before any placement cook")
		if not check(await until(func(): return custom.path_node == path, 8.0), "uses ancestor Path3D"):
			get_tree().quit(1)
			return
		custom.set("inputs/floors/1/repeat", 3)
		custom.set("inputs/floors/0/wall_mesh", load(WALL))
	var a = root.get_node("Left")
	var b = root.get_node("Canal/Custom")
	var c = root.get_node("Right")
	var lamps = root.get_node("Walk")
	var saved = b.built
	if reopen:
		check(saved != null and b.built_key != "" and meshes(b) > 0, "saved geometry present immediately")
		check(root.get_node("Canal").curve.get_point_position(0) == Vector3(-4, 0, 3), "edited footprint preserved")
	if not check(await until(func(): return [a, b, c, lamps].all(current)), "all four models match settled inputs"):
		for n in [a, b, c, lamps]:
			print(n.name, " ", n.issue, " ", n.built_key, " wanted ", n.wanted)
		get_tree().quit(1)
		return
	check(a.path_node.curve != c.path_node.curve and a.path_node.curve.closed and not lamps.path_node.curve.closed, "independent local curves")
	check(a.built_key == c.built_key and a.built == c.built and a.built_key != b.built_key, "identical recipes share geometry")
	check(b.path_node == root.get_node("Canal") and b.values().floors[0].wall_mesh == WALL and b.values().floors[1].repeat == 3, "custom floor and mesh")
	check(meshes(a) > 0 and meshes(b) > 0 and meshes(c) > 0 and meshes(lamps) == 11, "three houses, six lamps and five bollards")
	if reopen:
		var twin = root.get_node("Twin")
		check(await until(func(): return current(twin)) and meshes(twin) > 0 and twin.path_node.curve != a.path_node.curve, "duplicate restored independently")
		check(b.built == saved and host.generators.cooking.is_empty() and host.generators.waiting.is_empty(), "reopen keeps the saved result")
	else:
		await edit(a, b)
		await duplicate_house(a)
		# Save without requesting an editor thumbnail from the headless renderer.
		var street := PackedScene.new()
		check(street.pack(root) == OK and ResourceSaver.save(street, STREET) == OK, "save street")
	print("GENERATOR RESULT ", failures)
	get_tree().quit(1 if failures else 0)


func edit(a, b) -> void:
	var other = a.built
	var old = b.built_key
	var curve: Curve3D = b.path_node.curve
	curve.set_point_position(0, Vector3(-4, 0, 3))
	check(b.built_key == old and meshes(b) > 0, "keep last good model while dragging")
	check(await until(func(): return current(b) and b.built_key != old) and a.built == other, "only the edited placement updates")
	var saved = b.built
	curve.closed = false
	check(await until(func(): return b.issue != "", 5.0) and b.built == saved and meshes(b) > 0, "invalid open footprint keeps the last model")
	curve.closed = true
	check(await until(func(): return current(b)) and b.built == saved, "restoring the curve reuses the result")


func duplicate_house(original) -> void:
	var twin = original.duplicate()
	twin.name = "Twin"
	root.add_child(twin)
	twin.owner = root
	twin.position.x -= 8.0
	for child in twin.get_children():
		if child is Path3D:
			child.owner = root
	if not check(await until(func(): return current(twin)) and twin.path_node.curve != original.path_node.curve, "duplicate gets its own curve"):
		return
	var saved = original.built
	var p: Vector3 = original.path_node.curve.get_point_position(0)
	twin.path_node.curve.set_point_position(0, p + Vector3.LEFT)
	check(await until(func(): return current(twin) and twin.built_key != original.built_key) and original.built == saved and original.path_node.curve.get_point_position(0) == p, "reshaping the duplicate leaves the original unchanged")
