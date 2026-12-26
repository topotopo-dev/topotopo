@tool
extends RefCounted
## Store downloads include example sources under an inert extension. Install
## only these known files, never write into an existing user folder.
const DEST := "res://topotopo-examples"
const SOURCE := "res://addons/topotopo/examples/"
const FILES := [
	"house/house.topo",
	"house/graphs/house.json",
	"house/README.md",
	"promenade/promenade.topo",
	"promenade/graphs/promenade.json",
	"promenade/README.md",
	"pieces/arcade.glb",
	"pieces/atelier.glb",
	"pieces/lantern.glb",
	"pieces/oriel.glb",
]


static func bundled() -> bool:
	return FileAccess.file_exists(SOURCE + FILES[0] + ".topotemplate")


static func install() -> String:
	if DirAccess.dir_exists_absolute(DEST) or FileAccess.file_exists(DEST):
		return "The examples folder already exists. Your files are unchanged."
	for path in FILES:
		if not FileAccess.file_exists(SOURCE + path + ".topotemplate"):
			return "Missing example %s. Reinstall the full add-on ZIP." % path
	# Keep incomplete copies outside the project scan, including on disk errors.
	var temp := "res://.godot/topotopo/examples-%s" % Time.get_ticks_usec()
	for path in FILES:
		var target := temp.path_join(path)
		if DirAccess.make_dir_recursive_absolute(target.get_base_dir()) != OK:
			return "Could not create the example folders. Check project permissions."
		if DirAccess.copy_absolute(SOURCE + path + ".topotemplate", target) != OK:
			return "Could not copy %s. Check disk space and project permissions." % path
	for id in ["house", "promenade"]:
		var ignore := FileAccess.open(temp.path_join(id + "/graphs/.gdignore"), FileAccess.WRITE)
		if not ignore:
			return "Could not prepare the example graphs."
		ignore.close()
	if DirAccess.rename_absolute(temp, DEST) != OK:
		return "Could not create %s. Check project permissions." % DEST
	for id in ["house", "promenade"]:
		preload("generator_definition.gd").select_importer(DEST.path_join(id + "/" + id + ".topo"))
	return ""
