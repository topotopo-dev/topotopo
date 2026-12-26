# Generator inputs

A generator is an ordinary graph with a versioned input declaration in `meta.generator`.
The graph owns its defaults in `vars`. A host can show an editor for a selection of those
vars and cook several independent instances from the same graph. Geometry and layout logic
stay in the graph. The file contains no host-specific editor code.

## A stack of floors

This graph starts with a four-metre lobby and a three-metre upper floor. The height of each
box comes from a row in `floors`. The sum of the preceding rows sets its elevation.

```json
{
  "vars": {
    "floors": [{ "height": 4 }, { "height": 3 }]
  },
  "meta": {
    "generator": {
      "version": 1,
      "inputs": {
        "floors": {
          "type": "list", "label": "Floors", "min": 1, "max": 10,
          "fields": {
            "height": {
              "type": "float", "default": 3, "min": 2, "max": 6, "step": 0.1,
              "desc": "Height of this floor in metres."
            }
          }
        }
      }
    }
  },
  "nodes": {
    "levels": {
      "type": "foreach",
      "params": {
        "mode": "count",
        "count": "=floors.length",
        "body": {
          "nodes": {
            "wall": {
              "type": "box",
              "params": {
                "size": [4, "=floors[iteration].height", 3],
                "center": [0, "=floors.slice(0,iteration).reduce((sum,f)=>sum+f.height,0)+floors[iteration].height/2", 0]
              }
            }
          },
          "output": "wall"
        }
      }
    }
  },
  "output": "levels"
}
```

The list length is the row count. Changing the count in an editor adds or hides whole rows.
An author can also add a `repeat` field and give it meaning in the graph, for example to
place several identical storeys using one row.

## Version 1

Each key in `inputs` names a var. Use stable lower-case `snake_case` keys starting with a
letter and the usual [graph var rules](nodes.md). The names `constructor` and `prototype`
are reserved. Each input and member can provide a human-readable `label` and a short `desc`.
Rename labels freely. Changing the key can disconnect saved overrides.

| Type | Value and declaration |
| --- | --- |
| `int`, `float` | Safe integer or finite number. Optional `min` and `max` are inclusive. A positive `step` guides the control. |
| `bool`, `string` | A JSON boolean or text. |
| `enum` | One string from `options`, an array of distinct non-empty single-line strings. Prefer choices without commas or colons for native menus. |
| `color` | A string like `"#ab5577"` using six hexadecimal digits. |
| `mesh` | Package-relative path to a GLB file. |
| `texture` | Package-relative path to a PNG or JPEG file. |
| `curve` | An array of finite `[x,y,z]` points in local space, Y up, metres. Set `closed` explicitly. Open paths need at least two distinct points, closed paths at least three. |
| `struct` | A record with one scalar value per key in `fields`. |
| `list` | An array of records sharing `fields`. Integer row limits `min` and `max` default to 0 and 128 respectively. The maximum supported count is 1024. |

For a mesh or texture use forward slashes and paths such as `inputs/shutter.glb`.
An empty string allows the graph to choose a built-in fallback. The host resolves or
stages assets before cooking. Input validation checks path syntax and extensions only.
The graph still needs a file node or a material parameter that uses the path.

Declare at most one curve per generator. Omit the repeated closing point and avoid
consecutive duplicates. A graph decides how to sample the curve or restrict the footprint.
For example, a road can accept points with varying heights while a building can project
the points onto a horizontal plane.

Each member of `fields` declares a `default`. Members can use any scalar type above,
including meshes and textures. Curves, lists and structs are top-level inputs only.
The authored values in `vars` include every field of every row so the graph also works
in hosts that only understand ordinary graph variables. The usual `params` controls
remain available independently.

## Resolving edits

The public `resolveGeneratorInputs` helper validates the declaration, the authored defaults
and a set of overrides. It returns fresh values for just the exposed vars. Merge these
into the graph's vars to retain unexposed settings.

```ts
const edits = { floors: [{}, { height: 5 }, {}] };
const values = resolveGeneratorInputs(graph, edits);
const instance = { ...graph, vars: { ...graph.vars, ...values } };
const result = await engine.cook(instance);
```

The lobby inherits its four metres, the second floor gets five and the new third floor
gets the member default of three, for a total of twelve. Unchanged rows inherit from
the source by position. Keep the edits separately to follow later source updates.
A host that supports shrinking and restoring a list keeps hidden row overrides locally
and sends only the active rows to the resolver.

The helper throws an error naming the offending field. `Engine.validate` checks the same
declaration and complete authored values when loading a generator. Ordinary graphs without
this declaration need no changes.
