# Quayside Promenade

Place six lanterns and five mooring posts along a 25.4 m waterfront. The lamps follow the bends and stay vertical on slopes. The glass uses an emissive material. Add lights in the scene if you want to illuminate nearby buildings.

Copy the entire `promenade` folder into your Godot project. With the TopoTopo add-on enabled, drag `promenade.topo` into a 3D scene.

- Bend the path or raise one end. The first point anchors the first lamp. The path stays open.
- Change **Lamp Spacing** from 5 to 8 m. The original path now has four lamps and three mooring posts. Each post sits half a spacing after a lamp, wherever the path continues that far.
- Change **Patina**, **Brass** or **Glow**. Turn off **Banners** for an unobstructed view.
- Drag a portrait PNG or JPEG onto **Banner Texture** to replace the compass design. A 4 by 7 aspect ratio fits best. Clear the texture to restore the pattern.
- Drag a GLB onto **Lamp Mesh** to replace the whole lantern assembly, including the banner. The replacement sits on its base with local +Y upright and +Z along the path. **Lamp Size** scales its longest dimension uniformly. The mooring posts remain independent.

The [graph](graphs/promenade.json) samples the open curve by distance and makes packed copies of each model. It uses standard TopoTopo nodes and runs with the supplied defaults without any external assets.
