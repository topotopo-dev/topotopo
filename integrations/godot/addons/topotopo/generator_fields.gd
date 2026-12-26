@tool
extends Node3D
## Inspector fields for a generator instance. Only explicit changes belong to the scene.
## The source still owns defaults. Shrinking a list hides, but never discards, edited rows.

signal inputs_changed

const FIELD_KINDS := {
	"int": TYPE_INT, "float": TYPE_FLOAT, "bool": TYPE_BOOL, "string": TYPE_STRING,
	"enum": TYPE_STRING, "color": TYPE_COLOR, "mesh": TYPE_OBJECT, "texture": TYPE_OBJECT,
}

var _field_inputs := {}
var _field_defaults := {}
var _field_package := ""
var _field_specs := {}
var _field_props: Array[Dictionary] = []
var _field_edits := {}

## Flat JSON-safe paths. Return snapshots, so duplicate nodes and undo entries cannot share mutable edits.
@export_storage var overrides: Dictionary:
	get:
		return _field_edits.duplicate(true)
	set(value):
		replace_overrides(value)


func set_schema(inputs: Dictionary, defaults: Dictionary, package_dir: String) -> void:
	if inputs == _field_inputs and defaults == _field_defaults and package_dir == _field_package:
		return
	_field_inputs = inputs.duplicate(true)
	_field_defaults = defaults.duplicate(true)
	_field_package = package_dir
	_build_fields()


## Presets, scene load and undo can replace the whole snapshot in one operation.
func replace_overrides(data: Dictionary) -> void:
	if data == _field_edits:
		return
	_field_edits = data.duplicate(true)
	_build_fields()
	inputs_changed.emit()


## Resolve against the latest defaults. The generator supplies the curve separately.
func resolved_values() -> Dictionary:
	var values := {}
	for key in _field_inputs:
		var spec: Dictionary = _field_inputs[key]
		var path := "inputs/" + str(key)
		match spec.type:
			"list":
				var rows := []
				for index in _field_value(path + "/count"):
					rows.append(_resolved_row(path + "/" + str(index), spec.fields))
				values[key] = rows
			"struct":
				values[key] = _resolved_row(path, spec.fields)
			"curve":
				pass
			_:
				values[key] = _field_value(path)
	return values


func _resolved_row(path: String, fields: Dictionary) -> Dictionary:
	var row := {}
	for member in fields:
		row[member] = _field_value(path + "/" + str(member))
	return row


func _build_fields() -> void:
	_field_specs.clear()
	_field_props.clear()
	# Keep the ordinary controls together and each list or struct in its own collapsible section.
	for key in _field_inputs:
		var spec: Dictionary = _field_inputs[key]
		if FIELD_KINDS.has(spec.type):
			if _field_props.is_empty():
				_group_fields("Inputs", "inputs/")
			_add_field("inputs/" + str(key), spec, _field_defaults[key])
	for key in _field_inputs:
		var spec: Dictionary = _field_inputs[key]
		var path := "inputs/" + str(key) + "/"
		if spec.type == "struct":
			_group_fields(spec.get("label", str(key).capitalize()), path)
			_add_row(path, spec.fields, _field_defaults[key])
		elif spec.type == "list":
			var rows: Array = _field_defaults[key]
			var label: String = spec.get("label", str(key).capitalize())
			_group_fields(label, path)
			var high := clampi(int(spec.get("max", 128)), 0, 1024)
			var low := clampi(int(spec.get("min", 0)), 0, high)
			_add_field(path + "count", {"type": "int", "min": low, "max": high,
				"desc": "Number of entries. Reducing this keeps hidden settings."}, rows.size(), true)
			for index in _field_value(path + "count"):
				var row_path := path + str(index) + "/"
				_group_fields("Entry %d" % (index + 1), row_path, true)
				_add_row(row_path, spec.fields, rows[index] if index < rows.size() else {})
	notify_property_list_changed()


func _group_fields(label: String, prefix: String, subgroup := false) -> void:
	_field_props.append({"name": label.replace("/", " "), "type": TYPE_NIL, "hint_string": prefix,
		"usage": PROPERTY_USAGE_SUBGROUP if subgroup else PROPERTY_USAGE_GROUP})


func _add_row(prefix: String, fields: Dictionary, row: Dictionary) -> void:
	for member in fields:
		var field: Dictionary = fields[member]
		_add_field(prefix + str(member), field, row.get(member, field.default))


func _add_field(path: String, spec: Dictionary, initial: Variant, resizes := false) -> void:
	var shape := {"name": path, "type": FIELD_KINDS[spec.type], "usage": PROPERTY_USAGE_EDITOR}
	match spec.type:
		"int", "float":
			if spec.has("min") and spec.has("max"):
				shape.hint = PROPERTY_HINT_RANGE
				shape.hint_string = "%s,%s,%s" % [spec.min, spec.max, spec.get("step", 1 if spec.type == "int" else 0.01)]
		"color":
			shape.hint = PROPERTY_HINT_COLOR_NO_ALPHA
		"mesh", "texture":
			shape.hint = PROPERTY_HINT_RESOURCE_TYPE
			shape.hint_string = "PackedScene" if spec.type == "mesh" else "Texture2D"
		"enum":
			# Godot separates choices with commas. Retain the text editor for other legal TopoTopo choices.
			if not spec.options.any(func(v): return "," in v or ":" in v):
				shape.hint = PROPERTY_HINT_ENUM
				shape.hint_string = ",".join(spec.options)
	_field_props.append(shape)
	_field_specs[path] = {"spec": spec, "initial": _clean_field(spec, initial), "resizes": resizes}


func _get_property_list() -> Array[Dictionary]:
	return _field_props


func _property_can_revert(property: StringName) -> bool:
	return _field_specs.has(property)


func _property_get_revert(property: StringName) -> Variant:
	if not _field_specs.has(property):
		return null
	var entry: Dictionary = _field_specs[property]
	return _native_field(entry.spec, entry.initial)


func _get(property: StringName) -> Variant:
	if not _field_specs.has(property):
		return null
	return _native_field(_field_specs[property].spec, _field_value(property))


func _set(property: StringName, value: Variant) -> bool:
	if not _field_specs.has(property):
		return false
	var path := String(property)
	var entry: Dictionary = _field_specs[path]
	var spec: Dictionary = entry.spec
	if spec.type == "mesh" or spec.type == "texture":
		if value == null:
			value = ""
		elif value is Resource and _valid_input_resource(spec.type, value.resource_path):
			value = value.resource_path
			if value == _resource_path(entry.initial):
				value = entry.initial
		else:
			push_warning(input_help(property))
			return true
	elif spec.type == "color" and value is Color:
		value = "#" + value.to_html(false)
	var clean: Variant = _clean_field(spec, value)
	if clean == null:
		push_warning(input_help(property))
		return true
	if clean == entry.initial:
		if not _field_edits.has(path):
			return true
		_field_edits.erase(path)
	else:
		if _field_edits.has(path) and _clean_field(spec, _field_edits[path]) == clean:
			return true
		_field_edits[path] = clean
	if entry.resizes:
		_build_fields()
	inputs_changed.emit()
	return true


func input_help(property: StringName) -> String:
	if not _field_specs.has(property):
		return ""
	var spec: Dictionary = _field_specs[property].spec
	var lines := PackedStringArray([spec.get("label", String(property).get_file().capitalize())])
	if spec.get("desc", "") != "":
		lines.append(spec.desc)
	match spec.type:
		"mesh":
			lines.append("Drag an imported .glb model from the FileSystem dock.")
		"texture":
			lines.append("Drag a .png, .jpg or .jpeg texture from the FileSystem dock.")
		"enum":
			lines.append("Choices: " + ", ".join(spec.options))
	return "\n".join(lines)


func _field_value(path: String) -> Variant:
	var entry: Dictionary = _field_specs[path]
	if _field_edits.has(path):
		var value: Variant = _clean_field(entry.spec, _field_edits[path])
		if value != null:
			return value
	return entry.initial


## Graph defaults use package-relative paths. Only user overrides may point elsewhere inside res://.
func _resource_path(value: String) -> String:
	if value == "" or value.begins_with("res://"):
		return value
	return _field_package.path_join(value)


static func _valid_input_resource(kind: String, path: String) -> bool:
	if not path.begins_with("res://") or path.simplify_path() != path or ":" in path.substr(6):
		return false
	return _package_file(kind, path.substr(6))


static func _package_file(kind: String, path: String) -> bool:
	if path.is_absolute_path() or ":" in path or "\\" in path or "#" in path or "?" in path:
		return false
	for part in path.split("/"):
		if part in ["", ".", ".."]:
			return false
	var ext := path.get_extension().to_lower()
	return ext == "glb" if kind == "mesh" else ext in ["png", "jpg", "jpeg"]


func _native_field(spec: Dictionary, value: Variant) -> Variant:
	if spec.type == "color":
		return Color(value)
	if spec.type == "mesh" or spec.type == "texture":
		var path := _resource_path(value)
		if _valid_input_resource(spec.type, path) and ResourceLoader.exists(path):
			return ResourceLoader.load(path)
		return null
	return value


## JSON numbers read back as floats. Ignore incompatible edits after a schema change, keeping the
## stored version so returning to an older schema can recover the user's settings.
static func _clean_field(spec: Dictionary, value: Variant) -> Variant:
	match spec.type:
		"int", "float":
			if not (value is float or value is int) or not is_finite(value):
				return null
			if spec.has("min"):
				value = maxf(spec.min, value)
			if spec.has("max"):
				value = minf(spec.max, value)
			if spec.type == "int":
				return int(value)
			return float(value)
		"bool":
			if value is bool:
				return value
		"string":
			if value is String:
				return value
		"enum":
			if value is String and spec.options.has(value):
				return value
		"color":
			if value is String and value.length() == 7 and value.begins_with("#") and Color.html_is_valid(value):
				return value.to_lower()
		"mesh", "texture":
			if value is String and (value == "" or _valid_input_resource(spec.type, value) or _package_file(spec.type, value)):
				return value
	return null

## Preflight the supported Inspector shapes before reading an untrusted source in the editor.
## The host-independent engine validates the full generator contract at cook time.
static func valid_field(spec: Dictionary, value: Variant) -> bool:
	if not spec.get("label", "") is String or not spec.get("desc", "") is String:
		return false
	if spec.get("type") not in ["struct", "list"]:
		return _valid_scalar(spec, value)
	if not spec.get("fields") is Dictionary or spec.fields.is_empty():
		return false
	for key in spec.fields:
		var member = spec.fields[key]
		if not key.is_valid_identifier() or not member is Dictionary or not _valid_scalar(member, member.get("default")):
			return false
	if spec.type == "list":
		var low = spec.get("min", 0)
		var high = spec.get("max", 128)
		if not value is Array or not _number(low, true) or not _number(high, true):
			return false
		if low < 0 or value.size() < low or value.size() > high or high > 1024:
			return false
	for row in (value if spec.type == "list" else [value]):
		if not row is Dictionary or row.size() != spec.fields.size():
			return false
		for key in row:
			if not spec.fields.has(key) or not _valid_scalar(spec.fields[key], row[key]):
				return false
	return true


static func _number(value: Variant, integer: bool) -> bool:
	return (value is int or value is float) and is_finite(value) and (not integer or value == floor(value))


static func _valid_scalar(spec: Dictionary, value: Variant) -> bool:
	if not FIELD_KINDS.has(spec.get("type")) or not spec.get("label", "") is String or not spec.get("desc", "") is String:
		return false
	match spec.type:
		"float", "int":
			for key in ["min", "max", "step"]:
				if spec.has(key) and not _number(spec[key], spec.type == "int"):
					return false
			return _number(value, spec.type == "int") and spec.get("step", 1) > 0 \
				and value >= spec.get("min", value) and value <= spec.get("max", value)
		"enum":
			if not spec.get("options") is Array or spec.options.any(func(v): return not v is String or v.is_empty()):
				return false
		"mesh", "texture":
			return value is String and (value == "" or _package_file(spec.type, value))
	return _clean_field(spec, value) != null
