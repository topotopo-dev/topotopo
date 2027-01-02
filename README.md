# <img src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/brand/mark.svg" alt="" width="44" height="44" align="top"> TopoTopo

<p align="center">
  <a href="https://topotopo.dev/try/#river/4"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/river-still.webp">
    <img width="49%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/river-demo.webp" alt="Try widening a river and watch the trees move back with its banks.">
  </picture></a>
  <a href="https://topotopo.dev/try/#sofa/2"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/sofa-still.webp">
    <img width="49%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/sofa-demo.webp" alt="Try turning an armchair into a five-seat sofa with one slider.">
  </picture></a>
</p>

**TopoTopo is an open-source procedural 3D engine.**<br>
Pick a [free model](https://topotopo.dev/library/) or [ask a coding agent](https://topotopo.dev/docs/#agent) to build one. Edit it offline and export it to your game.

**[Try the controls →](https://topotopo.dev/try/)** · [Windows editor](https://topotopo.dev/get/) · [First steps](https://topotopo.dev/docs/) · [CLI setup](REFERENCE.md#setup) · [Reference](REFERENCE.md)

<p align="center">
  <a href="https://topotopo.dev/get/#porto-sole"><img width="49%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/scripts/site/img/porto-sole.jpg" alt="Open Porto Sole in Godot. Two trains cross a curved viaduct by a lighthouse."></a>
  <a href="https://topotopo.dev/#floor-86"><img width="49%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/scripts/site/img/floor-86.jpg" alt="Watch Floor 86. A rooftop greenhouse overlooks the city at sunset."></a>
</p>

Play [Porto Sole](https://topotopo.dev/get/#porto-sole) in Godot or watch [Floor 86](https://topotopo.dev/#floor-86) and [edit the tower](https://topotopo.dev/library/floor-86/).

## One graph, four outputs

[Market Street](examples/market_street.json) is a JSON graph with **seven inputs and 135 nodes**. It lays out the lots, builds the houses and checks the spacing between streetlights. Export each part separately or take the whole block.

[![The houses, street and park are separate outputs. The block output combines them on a shared base.](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/market-street.webp)](examples/market_street.json)

To build the scene above, run this from a [local checkout](REFERENCE.md#setup).

```sh
node src/cli.ts examples/market_street.json --var floors=3 --export block.glb
```

Add `--var street_length=120` to extend the street from 80 to 120 metres. With the same seed, the layout grows from 6 houses and 12 lamps to 10 houses and 18 lamps. Add `--output houses` to export just the buildings and their gardens.

## Procedural materials

[![Six spheres showing cast brass, green marble, fired brick, indigo linen, oak and brushed steel.](https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/materials.webp)](https://topotopo.dev/materials/)

Browse the [material library](https://topotopo.dev/materials/) for editable projects and texture maps. The [stone, wood and metal example](examples/material_set.json) shows how a graph generates base colour, normals and packed occlusion, roughness and metalness maps.

## More example graphs

<p align="center">
  <a href="examples/worn_machine.json"><img width="32%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/worn_machine.webp" alt="Procedural paint wear on a workshop machine."></a>
  <a href="examples/cloth_drape.json"><img width="32%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/cloth_drape.webp" alt="A simulated linen cloth draped over a table."></a>
  <a href="examples/lsystem_tree.json"><img width="32%" src="https://raw.githubusercontent.com/topotopo-dev/topotopo/main/docs/preview/lsystem_tree.webp" alt="A tree grown from recursive branching rules."></a>
</p>

[Paint wear](examples/worn_machine.json) · [Cloth simulation](examples/cloth_drape.json) · [L-system tree](examples/lsystem_tree.json) · [All examples →](https://topotopo.dev/examples/)

## Engine

The [CLI](REFERENCE.md#setup) and [MCP server](REFERENCE.md#mcp-tools) run the same TypeScript engine on Node.js with WebAssembly kernels. You can generate meshes and textures without a GPU.

[Graph format](REFERENCE.md#graph-format) · [Node reference](https://topotopo.dev/nodes/) · [Build in CI](REFERENCE.md#build-in-ci)

---

[Godot](REFERENCE.md#godot-47) · [Unreal Engine](REFERENCE.md#unreal-engine-58) · [Contributing](https://github.com/topotopo-dev/topotopo/blob/main/CONTRIBUTING.md) · [Discord](https://discord.gg/8vj94PA84Q) · [Support](https://topotopo.dev/support/) · [Apache 2.0](LICENSE)
