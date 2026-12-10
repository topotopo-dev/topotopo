extends SceneTree
## The addon's GDScript unit tests (step 0 of npm run test:godot):
## - record.gd's contentSha and freshness against the golden values TopoTopo's own tests write
##   (test/data/cook/freshness.json): the same files give the same hashes and the same verdicts on both sides;
## - the import options as the record compares them, against what TopoTopo reads from the same import files;
## - the runner: the arguments a child process receives for paths with spaces, "&", "é" and backslashes, the cook's
##   arguments, and where it found TopoTopo;
## - the Set up project button: the setup's arguments, what the panel shows for each state, and a real non-blocking run
##   of `godot setup --no-addon` that hides a package's folders and leaves the addon as it is.
##   godot --headless --path <project> --script res://tests/run_unit.gd -- <unit.json>
## unit.json (written by scripts/test-godot.mjs): {golden, scratch, options: [{name, topo, params, expect}],
## node, echo, args: [string], cli}. Prints PASS/FAIL lines and exits 1 on a failure.

const Record := preload("res://addons/topotopo/record.gd")
const Runner := preload("res://addons/topotopo/runner.gd")

var passes := 0
var failures := 0


func check(ok: bool, what: String) -> void:
	if ok:
		passes += 1
	else:
		failures += 1
	print("%s %s" % ["PASS" if ok else "FAIL", what])


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		print("FAIL run_unit.gd needs the unit.json file: -- <unit.json>")
		quit(1)
		return
	var unit = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if typeof(unit) != TYPE_DICTIONARY:
		print("FAIL %s is not readable JSON" % args[0])
		quit(1)
		return
	_golden(unit)
	_options(unit)
	_runner(unit)
	_setup(unit)
	_desktop_app(unit)
	print("unit: %d passed, %d failed" % [passes, failures])
	quit(1 if failures else 0)


func _golden(unit: Dictionary) -> void:
	var golden = JSON.parse_string(FileAccess.get_file_as_string(String(unit.golden)))
	check(typeof(golden) == TYPE_DICTIONARY and golden.has("cases"), "the golden values are readable (%s)" % unit.golden)
	if typeof(golden) != TYPE_DICTIONARY:
		return
	for c in golden.contentSha:
		var bytes := Marshalls.base64_to_raw(String(c.base64))
		var got := Record.content_sha(String(c.name), bytes)
		check(got == String(c.sha), "contentSha %s (%s): %s" % [c.name, c.what, got])
	var scratch := String(unit.scratch)
	var i := 0
	for c in golden.cases:
		i += 1
		var project := scratch.path_join("golden-%02d" % i)
		for rel in c.files:
			var file := project.path_join(rel)
			DirAccess.make_dir_recursive_absolute(file.get_base_dir())
			var f := FileAccess.open(file, FileAccess.WRITE)
			f.store_buffer(Marshalls.base64_to_raw(String(c.files[rel])))
			f.close()
		var dir := project.path_join(String(c.package))
		DirAccess.make_dir_recursive_absolute(dir)
		var installed := String(c.installed) if c.installed != null else ""
		var fr := Record.new().freshness(dir, c.record, c.options, project, installed)
		var got := {"state": fr.state, "why": fr.why, "path": fr.path, "note": fr.note}
		var want: Dictionary = c.expect
		var same: bool = got.state == want.state and got.why == want.why and got.path == want.path and got.note == want.note
		check(same, "freshness: %s: %s%s" % [c.name, JSON.stringify(got), "" if same else " (TopoTopo says %s)" % JSON.stringify(want)])
	# a hash taken again while a file's time and size are unchanged comes from the memo; a changed file is hashed again
	var memo_dir := scratch.path_join("memo")
	DirAccess.make_dir_recursive_absolute(memo_dir)
	var file := memo_dir.path_join("a.json")
	var w := FileAccess.open(file, FileAccess.WRITE)
	w.store_string("{\r\n}\r\n")
	w.close()
	var rec := Record.new()
	var first := rec.file_content_sha(file)
	check(first == Record.sha256("{\n}\n".to_utf8_buffer()), "a CRLF text file hashes as its LF text")
	w = FileAccess.open(file, FileAccess.WRITE)
	w.store_string("{\r\n }\r\n")
	w.close()
	check(rec.file_content_sha(file) == Record.sha256("{\n }\n".to_utf8_buffer()), "a file changed in the same second is hashed again")


func _options(unit: Dictionary) -> void:
	for c in unit.options:
		var params := Record.import_params(String(c.topo))
		var got := Record.options_from_params(params, String(c.res), String(c.project))
		var want: Dictionary = c.expect
		if want.has("error"):
			check(got.has("error"), "options %s: refused like TopoTopo refuses it (%s)" % [c.name, got.get("error", JSON.stringify(got))])
			continue
		var same: bool = not got.has("error") and got.folder == want.folder and got.instancing == want.instancing \
			and got.per_output_folders == want.per_output_folders and Array(got.skip) == Array(want.skip)
		check(same, "options %s: %s%s" % [c.name, JSON.stringify(got), "" if same else " (TopoTopo reads %s)" % JSON.stringify(want)])
		check(Record.same_options(want, got) if same else false, "options %s: the record's options compare equal" % c.name)


func _runner(unit: Dictionary) -> void:
	# what a child process receives: forward slashes, no trailing slash, spaces, "&" and "é" intact
	var node := String(unit.node)
	var sent := PackedStringArray([Runner.arg_path(String(unit.echo))])
	var want := []
	for a in unit.args:
		sent.append(Runner.arg_path(String(a)))
		want.append(Runner.arg_path(String(a)))
	var r := Runner.run_quiet(node, sent, 60000)
	var got = JSON.parse_string(String(r.out).strip_edges())
	check(r.code == 0 and typeof(got) == TYPE_ARRAY and got == want, "a child process receives %s as %s" % [JSON.stringify(want), String(r.out).strip_edges() if r.code == 0 else "exit %d: %s" % [r.code, r.err]])
	check(Runner.arg_path("C:\\a b\\c\\") == "C:/a b/c" and Runner.arg_path("C:/") == "C:/" and Runner.arg_path("/x/y/") == "/x/y", "arg_path: forward slashes, no trailing slash, a drive root kept")
	var args := Runner.cook_args("C:\\t t\\src\\cli.ts", "C:/p é/.godot/topotopo/jobs-1-1.json", false)
	check(args == PackedStringArray(["C:/t t/src/cli.ts", "cook", "--jobs", "C:/p é/.godot/topotopo/jobs-1-1.json", "--progress", "json"]), "the cook's arguments: %s" % ", ".join(args))
	check(Runner.cook_args("c", "j", true).slice(-2) == PackedStringArray(["--force", "--no-cache"]), "a recook adds --force --no-cache")
	# finding TopoTopo: TOPOTOPO_CLI and TOPOTOPO_NODE first; a folder means its src/cli.ts
	var runner := Runner.new(String(unit.project), {})
	check(runner.found() and runner.cli_from == "TOPOTOPO_CLI" and runner.node_from == "TOPOTOPO_NODE", "found TopoTopo: %s" % runner.describe())
	check(runner.version == String(unit.version), "its version from its package.json: %s" % runner.version)
	var cli := String(unit.cli)
	check(Runner.resolve_cli(cli.get_base_dir().get_base_dir()) == cli, "a TopoTopo folder means its src/cli.ts")
	check(Runner.resolve_cli(String(unit.scratch).path_join("nothing")) == "", "a folder without a CLI means none")


## The panel's Set up project button: the arguments it builds, what the panel shows, and the setup run for real.
func _setup(unit: Dictionary) -> void:
	var args := Runner.setup_args("C:\\t t\\src\\cli.ts", "C:\\g é\\game\\")
	check(args == PackedStringArray(["C:/t t/src/cli.ts", "godot", "setup", "C:/g é/game", "--no-addon"]), "the setup's arguments: %s" % ", ".join(args))
	check(not "--no-enable" in args and args.find("--no-addon") == args.size() - 1, "the setup leaves the installed addon alone (--no-addon) and runs the rest")
	var idle := Runner.setup_view(true, {"state": "", "text": ""}, false)
	check(not idle.disabled and idle.label == "Set up project" and idle.text == "", "the button is ready and says nothing before it is pressed")
	var exposed := Runner.setup_view(true, {"state": "", "text": ""}, true)
	check(not exposed.disabled and exposed.text.contains("Set up project") and exposed.text.contains(".gdignore"), "folders Godot imports: the panel says to press the button")
	var running := Runner.setup_view(true, {"state": "running", "text": "Setting up the project…"}, true)
	check(running.disabled and running.label == "Setting up…", "while it runs the button is disabled")
	check(Runner.setup_view(true, {"state": "ok", "text": "done"}, false).color == "ok" and Runner.setup_view(true, {"state": "failed", "text": "no"}, false).color == "error", "the result is green or red")
	var lost := Runner.setup_view(false, {"state": "", "text": ""}, true)
	check(lost.disabled and lost.text.contains("TopoTopo app"), "without TopoTopo the button is disabled and the panel says to install the app")
	# an engine from before the flag (the TopoTopo app 0.6.4) prints this and copies nothing: plain words, no usage dump,
	# and how to update the engine it came from
	var rejected := "unknown option --no-addon\nusage: topotopo godot setup <godot project folder> [--no-enable]\nusage: topotopo godot status <godot project folder> [--strict] [--json]\n"
	for from in ["the TopoTopo app (registry)", "the TopoTopo app (default folder)"]:
		var app := Runner.setup_failure(2, "", rejected, from)
		check(Runner.from_app(from) and app.text.contains("update the TopoTopo app") and app.text.contains("topotopo.dev") and app.text.contains("installs them when you close it") and not app.text.contains("usage") and app.detail == "", "the app's engine rejects --no-addon (%s): update the app, no usage dump" % from)
	for from in ["node_modules", "PATH", "TOPOTOPO_CLI", "Editor Settings", "the install record in x"]:
		var pkg := Runner.setup_failure(2, "", rejected, from)
		check(not Runner.from_app(from) and pkg.text.contains("npm install -g topotopo") and pkg.text.contains("Editor Settings > FileSystem > Import > TopoTopo") and not pkg.text.contains("usage") and pkg.detail == "", "an engine from %s rejects --no-addon: update the package or point the setting at a newer one" % from)
	# the presets: the setup says when it changed export_presets.cfg (the open editor must reload to see it)
	var changed := "copied nothing" + "\n" + "added addons/topotopo/* to the exclude_filter of every export preset (export_presets.cfg): Godot would ship the addon's scripts otherwise" + "\n"
	check(Runner.setup_changed_presets(changed), "setup changed the export presets: detected")
	for same in ["every export preset excludes addons/topotopo/* already", "no export_presets.cfg yet: when you add an export preset, run setup again (it adds addons/topotopo/* to its exclude_filter)", ""]:
		check(not Runner.setup_changed_presets(same), "setup left the export presets: %s" % (same if same != "" else "(no output)"))
	var other := Runner.setup_failure(2, "", "godot setup needs the Godot project folder\nusage: x")
	check(other.text == "Set up project failed (exit code 2): godot setup needs the Godot project folder" and other.detail.contains("usage: x"), "another failure keeps its first line, the rest goes to Output: %s" % other.text)
	check(Runner.setup_failure(1, "", "").text == "Set up project failed (exit code 1)", "a failure that printed nothing still has its exit code")
	# a real run in the background: a package whose folders Godot would import, and an addon of its own that must stay
	var proj := String(unit.scratch).path_join("setup-button")
	DirAccess.make_dir_recursive_absolute(proj.path_join("props/graphs"))
	DirAccess.make_dir_recursive_absolute(proj.path_join("addons/topotopo"))
	for f in [["project.godot", "config_version=5\n"], ["props/props.topo", "{}\n"], ["props/graphs/a.json", "{}\n"], ["addons/topotopo/installed-from-the-store.txt", "mine\n"]]:
		var w := FileAccess.open(proj.path_join(f[0]), FileAccess.WRITE)
		w.store_string(f[1])
		w.close()
	check(Record.exposed(proj.path_join("props")).size() == 1, "before: the package's graphs/ is visible to Godot")
	var runner := Runner.new(proj, {})
	check(runner.found() and runner.setup_run.is_empty(), "the runner finds TopoTopo for the setup")
	var started := runner.start_setup()
	check(started.is_empty() and not runner.setup_run.is_empty(), "the setup starts in the background")
	check(runner.start_setup().has("error"), "a second setup is refused while one runs")
	var t0 := Time.get_ticks_msec()
	var done := {}
	var polls := 0
	while done.is_empty() and Time.get_ticks_msec() - t0 < 120000:
		done = runner.poll_setup()
		polls += 1
		if done.is_empty():
			OS.delay_msec(20)
	check(not done.is_empty() and done.code == 0, "the setup ends with exit code 0: %s" % (String(done.get("err", "")).strip_edges() if not done.is_empty() else "timeout"))
	var said := String(done.get("out", ""))
	check(said.contains("--no-addon") and said.contains("hid 1 TopoTopo folder"), "it says each step: %s" % said.replace("\n", " | "))
	check(FileAccess.file_exists(proj.path_join("props/graphs/.gdignore")) and Record.exposed(proj.path_join("props")).is_empty(), "after: graphs/ has its .gdignore, Godot imports nothing of TopoTopo's")
	check(FileAccess.file_exists(proj.path_join("addons/topotopo/installed-from-the-store.txt")) and not FileAccess.file_exists(proj.path_join("addons/topotopo/plugin.cfg")), "the addon folder is left as it was (nothing copied, nothing removed)")
	check(FileAccess.get_file_as_string(proj.path_join(".gitignore")).contains(".topotopo/cook.lock"), "the cook's files are in .gitignore")
	check(runner.setup_run.is_empty() and runner.poll_setup().is_empty(), "the finished setup is forgotten")


## The TopoTopo Windows app as the source of node and the CLI: the registry key's values, then the default folder.
func _desktop_app(unit: Dictionary) -> void:
	var sample := "\r\nHKEY_CURRENT_USER\\Software\\TopoTopo\r\n    App    REG_SZ    C:\\Users\\Ana Ž\\AppData\\Local\\Programs\\TopoTopo\\TopoTopo.exe\r\n    Node    REG_SZ    C:\\Users\\a b\\resources\\engine\\node.exe\r\n    Count    REG_DWORD    0x1\r\n    Version    REG_SZ    0.6.3\r\n\r\n"
	var vals := Runner.parse_reg_query(sample)
	check(vals.get("Node") == "C:\\Users\\a b\\resources\\engine\\node.exe" and vals.get("Version") == "0.6.3" and vals.get("App", "").ends_with("TopoTopo.exe") and not vals.has("Count") and vals.size() == 3, "reg query output: string values by name, spaces kept, other types and headers ignored: %s" % JSON.stringify(vals))
	check(Runner.parse_reg_query("ERROR: The system was unable to find the specified registry key or value.\r\n").is_empty(), "reg query output of a missing key has no values")
	if OS.get_name() != "Windows":
		var other := Runner.new(String(unit.project), {})
		check(other._desktop_engine() == ["", "", ""], "the Windows app is looked for on Windows only")
		return
	var scratch := String(unit.scratch).path_join("desktop-app")
	var engine := scratch.path_join("Programs/TopoTopo/resources/engine")
	DirAccess.make_dir_recursive_absolute(engine.path_join("dist"))
	for f in [engine.path_join("node.exe"), engine.path_join("dist/cli.js")]:
		var w := FileAccess.open(f, FileAccess.WRITE)
		w.store_string("x")
		w.close()
	var key := "HKCU\\Software\\TopoTopo_GodotTest_%d" % OS.get_process_id()
	var missing := "HKCU\\Software\\TopoTopo_GodotTest_none_%d" % OS.get_process_id()
	var reg := OS.get_environment("SystemRoot").replace("\\", "/").path_join("System32/reg.exe")
	var node := String(unit.node).replace("\\", "/")
	var cli := String(unit.cli)
	var saved := {}
	for k in ["TOPOTOPO_CLI", "TOPOTOPO_NODE"]:
		saved[k] = OS.get_environment(k)
		OS.unset_environment(k)
	# no key, no default folder: nothing
	var r := Runner.new(String(unit.project), {})
	r.desktop_key = missing
	r.desktop_dir = scratch.path_join("nowhere")
	check(r._desktop_engine() == ["", "", ""], "no registry key and no default folder: the app is not found")
	# the default folder, when the key is missing; both files must exist
	r = Runner.new(String(unit.project), {})
	r.desktop_key = missing
	r.desktop_dir = scratch.path_join("Programs/TopoTopo")
	var d := r._desktop_engine()
	check(d[0] == engine.path_join("node.exe") and d[1] == engine.path_join("dist/cli.js") and d[2] == "the TopoTopo app (default folder)", "no key: the default folder's engine is found: %s" % JSON.stringify(d))
	DirAccess.remove_absolute(engine.path_join("node.exe"))
	r = Runner.new(String(unit.project), {})
	r.desktop_key = missing
	r.desktop_dir = scratch.path_join("Programs/TopoTopo")
	check(r._desktop_engine() == ["", "", ""], "the default folder without node.exe: the app is not found")
	# the registry key: the pair it names, when both files exist
	var added := Runner.run_quiet(reg, PackedStringArray(["add", key, "/v", "Node", "/t", "REG_SZ", "/d", node.replace("/", "\\"), "/f"]), 10000)
	added = Runner.run_quiet(reg, PackedStringArray(["add", key, "/v", "Cli", "/t", "REG_SZ", "/d", cli.replace("/", "\\"), "/f"]), 10000) if added.code == 0 else added
	check(added.code == 0, "the test key %s is written (the real HKCU\\Software\\TopoTopo is never touched)" % key)
	r = Runner.new(String(unit.project), {})
	r.desktop_key = key
	r.desktop_dir = scratch.path_join("nowhere")
	d = r._desktop_engine()
	check(d.size() == 3 and d[0] == node and d[1] == cli and d[2] == "the TopoTopo app (registry)", "the key's Node and Cli are found: %s" % JSON.stringify(d))
	# the whole lookup through it: both found, node's version and TopoTopo's checked
	check(r.found() and r.cli == cli and r.node == node and r.cli_from == "the TopoTopo app (registry)" and r.node_from == "the TopoTopo app (registry)", "the lookup uses the app's engine: %s" % r.describe())
	check(r.version == String(unit.version) and r.node_version.begins_with("v"), "its versions are checked: TopoTopo %s, node %s" % [r.version, r.node_version])
	# a key naming a file that does not exist falls back to the default folder, then to nothing
	Runner.run_quiet(reg, PackedStringArray(["add", key, "/v", "Cli", "/t", "REG_SZ", "/d", "C:\\no\\such\\cli.js", "/f"]), 10000)
	r = Runner.new(String(unit.project), {})
	r.desktop_key = key
	r.desktop_dir = scratch.path_join("nowhere")
	check(r._desktop_engine() == ["", "", ""], "a key naming a missing file is not used")
	# environment variables come first
	Runner.run_quiet(reg, PackedStringArray(["add", key, "/v", "Cli", "/t", "REG_SZ", "/d", cli.replace("/", "\\"), "/f"]), 10000)
	OS.set_environment("TOPOTOPO_CLI", engine.path_join("dist/cli.js"))
	r = Runner.new(String(unit.project), {})
	r.desktop_key = key
	var c := r._find_cli()
	check(c[1] == "TOPOTOPO_CLI" and c[0] == engine.path_join("dist/cli.js") and r._desktop_engine()[2] == "the TopoTopo app (registry)", "TOPOTOPO_CLI beats a valid app key: %s" % c[1])
	OS.unset_environment("TOPOTOPO_CLI")
	Runner.run_quiet(reg, PackedStringArray(["delete", key, "/f"]), 10000)
	check(Runner.run_quiet(reg, PackedStringArray(["query", key]), 10000).code != 0, "the test key is removed again")
	for k in saved:
		if saved[k] != "":
			OS.set_environment(k, saved[k])
