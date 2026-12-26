@tool
extends EditorInspectorPlugin
## A status header on an imported TopoTopo package (package.gd) in the Inspector, with the panel's actions.

const Package := preload("package.gd")
const Generator := preload("generator.gd")

## plugin.gd
var host: Object


func _can_handle(object: Object) -> bool:
	return object is Generator or (object is Resource and object.get_script() == Package)


func _parse_begin(object: Object) -> void:
	if object is Generator:
		var label := Label.new()
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		var outline := Button.new()
		outline.text = "Edit Path"
		outline.pressed.connect(object.edit_curve)
		var update := func():
			if is_instance_valid(label) and is_instance_valid(object):
				outline.visible = is_instance_valid(object.path_node)
				label.text = "TopoTopo   ·   " + object.status()
		object.status_changed.connect(update)
		label.tree_exiting.connect(func():
			if is_instance_valid(object) and object.status_changed.is_connected(update):
				object.status_changed.disconnect(update))
		add_custom_control(label)
		add_custom_control(outline)
		update.call()
		var presets := HBoxContainer.new()
		for save in [true, false]:
			var button := Button.new()
			button.text = "Save Preset" if save else "Apply Preset"
			button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			button.pressed.connect(object.choose_preset.bind(save))
			presets.add_child(button)
		add_custom_control(presets)
		return
	var res: Resource = object
	var box := VBoxContainer.new()
	var head := Label.new()
	var status := String(res.get("status"))
	head.text = "TopoTopo package %s: %s" % [res.get("package_id"), status.replace("_", " ") if status != "" else "not imported"]
	box.add_child(head)
	var msg := String(res.get("message"))
	if msg != "":
		var l := Label.new()
		l.text = msg
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		box.add_child(l)
	var topo := res.resource_path
	if topo.ends_with(".topo") and host:
		var row := HBoxContainer.new()
		for a in [["Open in TopoTopo", func(): host.open_in_topotopo(topo)], ["Recook", func(): host.cook_now([topo], true)],
				["Show Report", func(): host.show_report(topo)]]:
			var b := Button.new()
			b.text = a[0]
			b.pressed.connect(a[1])
			row.add_child(b)
		box.add_child(row)
	add_custom_control(box)


# Ask Godot for its ordinary property editor, retaining its drag/drop, revert and undo.
# The editor factory consults registered plugins in turn, including this one.
var _getting_editor := false


func _parse_property(object: Object, type: Variant.Type, path: String, hint: PropertyHint,
		hint_text: String, usage: int, wide: bool) -> bool:
	if _getting_editor or not object is Generator or not path.begins_with("inputs/"):
		return false
	_getting_editor = true
	var control := EditorInspector.instantiate_property_editor(object, type, path, hint, hint_text, usage, wide)
	_getting_editor = false
	if not control:
		return false
	var help: String = object.input_help(path)
	# The Inspector installs its default tooltip after parsing.
	control.set_deferred("tooltip_text", help)
	add_property_editor(path, control, false, help.get_slice("\n", 0))
	return true
