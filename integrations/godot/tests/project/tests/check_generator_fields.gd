extends SceneTree
## Run in a test project containing the addon:
## godot --headless --path <project> --script res://tests/check_generator_fields.gd

const Fields := preload("res://addons/topotopo/generator_fields.gd")

var failures := 0
var changes := 0


func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
	print("%s %s" % ["PASS" if ok else "FAIL", what])


func _init() -> void:
	var inputs := {
		"path": {"type": "curve", "closed": true},
		"finish": {"type": "enum", "options": ["paint", "brick"]},
		"roof": {"type": "struct", "fields": {
			"color": {"type": "color", "default": "#abcdef"},
			"tile": {"type": "texture", "default": ""},
		}},
		"floors": {"type": "list", "max": 8, "fields": {
			"height": {"type": "float", "min": 2, "max": 6, "step": 0.1, "default": 3.2},
			"wall": {"type": "mesh", "label": "Wall module", "default": ""},
		}},
	}
	var defaults := {
		"finish": "paint", "roof": {"color": "#ee8844", "tile": ""},
		"floors": [{"height": 4.0, "wall": "facade.glb"}],
	}
	check(Fields.valid_field(inputs.floors, defaults.floors), "valid list declaration")
	check(not Fields.valid_field(inputs.floors, [{"height": 7, "wall": ""}]), "reject invalid row defaults")
	check(not Fields.valid_field(inputs.roof, {"color": "#abcdef", "tile": "../a.png"}), "reject escaping path")
	var node := Fields.new()
	node.inputs_changed.connect(func(): changes += 1)
	node.set_schema(inputs, defaults, "res://example")
	check(node.overrides.is_empty() and changes == 0, "initializing does not author overrides")
	check(node.resolved_values() == defaults, "original values, with path supplied separately")
	check(node.input_help("inputs/floors/0/wall").begins_with("Wall module"), "nested label")
	node.set("inputs/floors/count", 3)
	check(changes == 1 and node.get("inputs/floors/2/height") == 3.2, "new row uses field defaults")
	node.set("inputs/floors/2/height", 5.5)
	node.set("inputs/roof/color", Color("#aa4411"))
	node.set("inputs/finish", "brick")
	var saved := node.overrides
	var undo := UndoRedo.new()
	undo.create_action("Reduce list")
	undo.add_do_property(node, "inputs/floors/count", 0)
	undo.add_undo_property(node, "inputs/floors/count", 3)
	undo.commit_action()
	check(node.resolved_values().floors.is_empty() and saved["inputs/floors/count"] == 3, "independent snapshots")
	undo.undo()
	check(node.get("inputs/floors/2/height") == 5.5, "undo recovers hidden edits")
	undo.free()
	var packed := PackedScene.new()
	check(packed.pack(node) == OK, "scene can be packed")
	var copy := packed.instantiate() as Fields
	copy.set_schema(inputs, defaults, "res://example")
	check(copy.resolved_values() == node.resolved_values(), "persist edits through instancing")
	copy.set("inputs/floors/count", 50)
	check(copy.get("inputs/floors/count") == 8 and node.get("inputs/floors/count") == 3, "per-instance bounds")
	copy.replace_overrides(JSON.parse_string(JSON.stringify(saved)))
	copy.set("inputs/roof/color", copy.property_get_revert("inputs/roof/color"))
	check(not copy.overrides.has("inputs/roof/color") and node.overrides.has("inputs/roof/color"), "independent revert")
	defaults.roof.color = "#ffee00"
	inputs.floors.fields.height.default = 2.5
	copy.set_schema(inputs, defaults, "res://example")
	var result := copy.resolved_values()
	check(result.roof.color == "#ffee00" and result.finish == "brick", "only inherited fields adopt source changes")
	check(result.floors[1].height == 2.5 and result.floors[2].height == 5.5, "new defaults after preset round trip")
	copy.replace_overrides({"inputs/finish": false, "inputs/roof/tile": "res://bad.tscn"})
	check(copy.resolved_values() == defaults, "ignore incompatible older overrides")
	copy.free()
	node.free()
	_export_placement()
	quit(1 if failures else 0)


func _export_placement() -> void:
	var generator := preload("res://addons/topotopo/generator.gd")
	var exporter := preload("res://addons/topotopo/export_filter.gd")
	var level := Path3D.new()
	var house := generator.new()
	house.name = "House"
	level.add_child(house)
	house.owner = level
	var outline := Path3D.new()
	outline.set_meta(generator.OWN, true)
	house.add_child(outline)
	outline.owner = level
	var model := MeshInstance3D.new()
	model.name = "Model"
	model.mesh = BoxMesh.new()
	house.built = PackedScene.new()
	check(house.built.pack(model) == OK, "store a generated mesh")
	model.free()
	var missing := PackedStringArray()
	check(exporter.finish_placements(level, level, missing) and missing.is_empty(), "convert placements on export")
	var packed := PackedScene.new()
	check(packed.pack(level) == OK, "pack converted scene")
	var game := packed.instantiate()
	check(game is Path3D and game.get_node("House").get_script() == null, "retain shared path, remove generator script")
	check(game.get_node("House").get_child_count() == 1 and game.get_node("House/Model") is MeshInstance3D,
		"store final mesh without local outline")
	game.free()
	level.free()
