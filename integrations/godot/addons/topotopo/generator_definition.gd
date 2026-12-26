@tool
extends RefCounted
## Opt-in interface of a generator's entry graph. Ordinary packages keep their original importer.

static func read_object(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {}
	var json := JSON.new()
	if json.parse(FileAccess.get_file_as_string(path).trim_prefix("\ufeff")) != OK or not json.data is Dictionary:
		return {}
	return json.data


static func graph_path(topo: String) -> String:
	if not topo.begins_with("res://") or topo.get_extension() != "topo" or topo.simplify_path() != topo:
		return ""
	var name = read_object(topo).get("graph", topo.get_file().get_basename())
	if not name is String or not name.is_valid_filename() or name.begins_with("."):
		return ""
	return topo.get_base_dir().path_join("graphs/%s.json" % name)


static func read_graph(topo: String) -> Dictionary:
	var path := graph_path(topo)
	if path == "":
		return {}
	var graph := read_object(path)
	if not graph.get("meta") is Dictionary or not graph.get("vars") is Dictionary:
		return {}
	var spec = graph.meta.get("generator")
	if not spec is Dictionary or spec.get("version") != 1 or not spec.get("inputs") is Dictionary:
		return {}
	var curves := 0
	for key in spec.inputs:
		var field = spec.inputs[key]
		if not key.is_valid_identifier() or not field is Dictionary or not field.get("type") is String or not graph.vars.has(key):
			return {}
		var value = graph.vars[key]
		if field.type == "curve":
			curves += 1
			if curves > 1 or not field.get("closed") is bool or not value is Array:
				return {}
			for p in value:
				if not p is Array or p.size() != 3:
					return {}
				for x in p:
					if typeof(x) not in [TYPE_INT, TYPE_FLOAT] or not is_finite(x):
						return {}
		elif not preload("generator_fields.gd").valid_field(field, value):
			return {}
	return graph


## Only select the scene importer for declared generators. Godot normally chooses an
## importer by extension, and stores each file's choice in its import sidecar.
static func select_importer(topo: String) -> bool:
	var path := topo + ".import"
	var config := ConfigFile.new()
	if FileAccess.file_exists(path) and config.load(path) != OK:
		return false
	var current = config.get_value("remap", "importer", "topotopo.package")
	if current not in ["topotopo.package", "topotopo.generator"]:
		return false
	var generator := not read_graph(topo).is_empty()
	if generator == (current == "topotopo.generator"):
		return false
	if not generator:
		# Do not flip the importer while the author is saving an incomplete graph.
		var graph := read_object(graph_path(topo))
		if not graph.has("nodes") or not graph.get("meta", {}) is Dictionary or graph.get("meta", {}).has("generator"):
			return false
	config.set_value("remap", "importer", "topotopo.generator" if generator else "topotopo.package")
	# Before import there is no .scn to load. Advertising PackedScene here
	# makes the editor request a preview at an empty path on first scan.
	if config.has_section_key("remap", "type"):
		config.erase_section_key("remap", "type")
	config.set_value("remap", "valid", false)
	return config.save(path) == OK
