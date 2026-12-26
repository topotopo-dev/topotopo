@tool
extends "generator_fields.gd"
## One placement. The source is shared. The overrides, outline and last good
## output travel with the level. Play only instantiates the finished scene.
const Definition := preload("generator_definition.gd")
const GROUP := &"_topotopo_generators"
const OWN := &"_topotopo_outline"

signal status_changed

@export_storage var source: String
@export_storage var built_key: String
@export_storage var built: PackedScene
@export_storage var outdated := false

var issue := ""
var curve_key := ""
var path_node: Path3D
var graph := {}
var revision := ""
var wanted := ""
var dirty_at := 0
var file_versions := {}
var _preview: Node
var _curve: Curve3D
var _path_transform := Transform3D.IDENTITY
var _preset_dialog: EditorFileDialog


func _enter_tree() -> void:
	if Engine.is_editor_hint():
		add_to_group(GROUP)
		if not inputs_changed.is_connected(request_update):
			inputs_changed.connect(request_update)
		request_update()


func _exit_tree() -> void:
	if Engine.is_editor_hint():
		remove_from_group(GROUP)
		if is_instance_valid(_curve) and _curve.changed.is_connected(request_update):
			_curve.changed.disconnect(request_update)
		_curve = null
		path_node = null


func _ready() -> void:
	if built:
		_show_output()


func _notification(what: int) -> void:
	if what == NOTIFICATION_EDITOR_PRE_SAVE:
		outdated = not issue.is_empty() or dirty_at > 0 or built == null or built_key != wanted


func request_update() -> void:
	var notify := dirty_at == 0
	dirty_at = Time.get_ticks_msec() + 220
	wanted = ""
	if notify:
		status_changed.emit()


func status() -> String:
	if issue:
		return issue
	if dirty_at > 0 or wanted != built_key or not built:
		return "Updating…"
	return "Up to date"


func set_issue(message: String) -> void:
	if issue != message:
		issue = message
		update_configuration_warnings()
		status_changed.emit()


func _get_configuration_warnings() -> PackedStringArray:
	return PackedStringArray([issue]) if issue else PackedStringArray()


func configure(data: Dictionary, stamp: String) -> void:
	graph = data
	revision = stamp
	curve_key = ""
	if data.is_empty():
		set_issue("Cannot read the generator in %s. Keeping the last good model." % source)
		wanted = ""
		dirty_at = 0
		return
	var spec: Dictionary = graph.meta.generator.inputs
	set_schema(spec, graph.vars, source.get_base_dir())
	for key in spec:
		if spec[key].type == "curve":
			curve_key = key
	request_update()


func _local_path() -> Path3D:
	for child in get_children():
		if child is Path3D and child.has_meta(OWN):
			return child
	return null


func _new_path(root: Node) -> Path3D:
	var path := Path3D.new()
	path.name = curve_key.to_pascal_case()
	path.set_meta(OWN, true)
	path.curve = Curve3D.new()
	path.curve.resource_local_to_scene = true
	for p in graph.vars[curve_key]:
		path.curve.add_point(Vector3(p[0], p[1], p[2]))
	path.curve.closed = graph.meta.generator.inputs[curve_key].closed
	add_child(path, true)
	path.owner = root
	return path


func _ancestor_path(root: Node) -> Path3D:
	var parent := get_parent()
	while parent != null and parent != root.get_parent():
		if parent is Path3D:
			return parent
		parent = parent.get_parent()
	return null


# An export checks detached scene copies. Never add them to the live tree just
# to evaluate a transform (that could start user scripts).
static func _saved_transform(node: Node3D) -> Transform3D:
	var result := node.transform
	while not node.top_level and node.get_parent() is Node3D:
		node = node.get_parent() as Node3D
		result = node.transform * result
	return result


func use_saved_path(root: Node) -> void:
	if not curve_key:
		return
	var chosen := _ancestor_path(root)
	if not chosen:
		chosen = _local_path()
	_curve = chosen.curve if chosen else null
	_path_transform = _relative_path(chosen, true)


func _relative_path(chosen: Path3D, detached: bool) -> Transform3D:
	if not chosen:
		return Transform3D.IDENTITY
	if chosen.get_parent() == self and not chosen.top_level:
		return chosen.transform
	var own := _saved_transform(self) if detached else global_transform
	if is_zero_approx(own.basis.determinant()):
		return Transform3D.IDENTITY
	return own.affine_inverse() * (_saved_transform(chosen) if detached else chosen.global_transform)


## Nearest ancestor wins. Keep any local edits if the user later reparents.
func sync_path(root: Node) -> void:
	var chosen: Path3D
	if curve_key:
		chosen = _ancestor_path(root)
		var local := _local_path()
		if local and local.visible != (chosen == null):
			local.visible = chosen == null
		if not chosen:
			chosen = local if local else _new_path(root)
			# Editor duplication may share a Curve3D even with local_to_scene.
			# Only split outlines we own. Ancestor paths are deliberately shared.
			if chosen.curve and chosen.curve != _curve:
				for peer in get_tree().get_nodes_in_group(GROUP):
					if peer != self and peer._curve == chosen.curve:
						chosen.curve = chosen.curve.duplicate()
						break
	var current := chosen.curve if chosen else null
	var relative := _relative_path(chosen, false)
	if chosen != path_node or current != _curve or not relative.is_equal_approx(_path_transform):
		if _curve and _curve.changed.is_connected(request_update):
			_curve.changed.disconnect(request_update)
		path_node = chosen
		status_changed.emit()
		_curve = current
		_path_transform = relative
		if current:
			current.changed.connect(request_update)
		request_update()


func _points() -> Array:
	var result := []
	if _curve == null or _curve.point_count < 2 or _curve.closed != bool(graph.meta.generator.inputs[curve_key].closed):
		return result
	# Keep exact corners on straight segments, adding samples on Bezier arcs only.
	var poly := _curve.tessellate(6, 4.0)
	for point in poly:
		var p := _path_transform * point
		var xyz := [snappedf(p.x, 0.00001), snappedf(p.y, 0.00001), snappedf(p.z, 0.00001)]
		if result.is_empty() or result.back() != xyz:
			result.append(xyz)
	if _curve.closed and result.size() > 1 and result.back() == result.front():
		result.pop_back()
	return result


func values() -> Dictionary:
	var values_now := resolved_values()
	if curve_key:
		var closed: bool = graph.meta.generator.inputs[curve_key].closed
		var points := _points()
		if points.size() < (3 if closed else 2):
			set_issue("This generator needs %s." % ("a closed path with at least three corners" if closed else "an open path with at least two points"))
			return {}
		values_now[curve_key] = points
	return values_now


func accept(key: String, result: PackedScene) -> void:
	if key != wanted:
		return
	built_key = key
	built = result
	outdated = false
	status_changed.emit()
	set_issue("")
	_show_output()
	EditorInterface.mark_scene_as_unsaved()


func _show_output() -> void:
	var next := built.instantiate()
	if not next:
		return
	if is_instance_valid(_preview) and _preview.get_parent() == self:
		remove_child(_preview)
		_preview.queue_free()
	_preview = next
	add_child(next, false, Node.INTERNAL_MODE_BACK)


func preset_data() -> Dictionary:
	return {"version": 1, "generator": source, "overrides": overrides}


func apply_preset(data: Dictionary) -> bool:
	if data.get("generator") != source or data.get("version") != 1 or not data.get("overrides") is Dictionary:
		return false
	var undo := EditorInterface.get_editor_undo_redo()
	undo.create_action("Apply generator preset", UndoRedo.MERGE_DISABLE, self)
	undo.add_do_method(self, "replace_overrides", data.overrides)
	undo.add_undo_method(self, "replace_overrides", overrides)
	undo.commit_action()
	return true


func edit_curve() -> void:
	if is_instance_valid(path_node):
		var selection := EditorInterface.get_selection()
		selection.clear()
		selection.add_node(path_node)
		EditorInterface.edit_node(path_node)


func choose_preset(save: bool) -> void:
	if is_instance_valid(_preset_dialog):
		_preset_dialog.queue_free()
	var dlg := EditorFileDialog.new()
	_preset_dialog = dlg
	dlg.access = EditorFileDialog.ACCESS_RESOURCES
	dlg.file_mode = EditorFileDialog.FILE_MODE_SAVE_FILE if save else EditorFileDialog.FILE_MODE_OPEN_FILE
	dlg.title = "Save Generator Preset" if save else "Apply Generator Preset"
	dlg.add_filter("*.topopreset", "TopoTopo presets")
	if save:
		dlg.current_file = name.to_snake_case() + ".topopreset"
	dlg.file_selected.connect(_preset_file.bind(save))
	add_child(dlg, false, Node.INTERNAL_MODE_BACK)
	dlg.popup_centered_ratio(0.55)


func _preset_file(file: String, save: bool) -> void:
	if not file.begins_with("res://") or file.get_extension() != "topopreset":
		push_warning("Choose a .topopreset file inside this project.")
		return
	if save:
		var out := FileAccess.open(file, FileAccess.WRITE)
		if not out or not out.store_string(JSON.stringify(preset_data(), "  ", true, true) + "\n"):
			push_warning("Cannot save the preset.")
	elif not apply_preset(Definition.read_object(file)):
		push_warning("Choose a preset saved for this generator.")
