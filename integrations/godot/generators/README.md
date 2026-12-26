# Generator examples for Godot 4.7

If you installed the store ZIP, choose **Add examples** in the TopoTopo panel. The paths below start in
`res://topotopo-examples`. From a source checkout, copy **house**, **pieces** and **promenade** into a Godot
project with the [TopoTopo add-on](../addons/topotopo/README.md) enabled. Include the graphs and their hidden
`.gdignore` files. Start with a saved scene with a Node3D root.

1. Drag [house/house.topo](house/README.md) from FileSystem into the viewport. Select it and choose **Edit Path**.
   Drag one corner. Each edge refits its bays. Select the house again and adjust **Floors → Entry 2 → Repeat**.
2. Drag **pieces/arcade.glb** onto **Floors → Entry 1 → Wall module** and **pieces/lantern.glb** onto
   **Window module**. Try the other two pieces. Use **Save Preset** to keep a combination.
3. Drop a second house or duplicate the first. Edit the new footprint and apply your preset. To use an existing
   closed Path3D instead, place a generator under it in the scene tree.
4. Drag [promenade/promenade.topo](promenade/README.md) alongside the houses. It uses the same controls for an
   open route. Bend the path, adjust the lamp spacing and try a portrait PNG on the banners.

See [Generator inputs](../../../docs/generator-inputs.md) for the portable schema. Both examples are editable
TopoTopo graphs. Neither needs a generator-specific Godot script.
