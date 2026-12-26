# Canal House

Edit the outline, repeat a storey, or replace a row of bays with your own modular facade. The default 7 × 5 m townhouse has a 3.65 m entrance level, two 3.15 m upper levels and a copper mansard roof.

## Shape the building

1. Draw a simple closed outline in the XZ plane, in metres. Both winding directions work. Each pair of adjacent corners defines a wall. The generator favours a broad wall facing local +Z for the entrance.
2. In **Floors**, arrange the rows from the ground up. **Height** applies to each storey in a row. To add another matching upper storey, set **Repeat** on the second row to 3. For a different top storey, add a separate row.
3. Set **Bay width** to the approximate width of one module. A 7 m wall with a 2.4 m target gets three equal bays, each 7/3 m wide. Each wall fits independently, leaving no short leftover module.
4. Try **Terrace** for a flat roof with a rail. Change **Seed** to vary the lit windows and planting. **Balconies** enables projecting decks on eligible upper bays.

The footprint follows the main wall surface. Allow about 0.65 m beyond it for canopies, sills and steps. For best results leave enough room for at least one full bay between turns. Very short edges become plain wall. Tight courtyards can reduce the roof inset or switch it to a terrace.

## Try a different facade

Assign one of the sample files from [pieces](../pieces) to the indicated field.

| Field | File | Result |
| --- | --- | --- |
| First row → Wall module | `arcade.glb` | Teal shopfronts with brass fanlights |
| First row → Wall module | `atelier.glb` | Brickwork with indigo doors and paired lamps |
| Window module | `lantern.glb` | Red lacquer frames with amber lattice lights |
| Window module | `oriel.glb` | Faceted glazed bays under copper hoods |

A **Wall module** replaces the entire facade of every bay on that row, including built-in doors, balconies and windows. It retains the building's corner trim and horizontal bands. The **Window module** replaces the built-in sash, shutters and sill on procedural walls. Clear either field to restore its generated details.

Use a self-contained static GLB with **+X** across the opening, **+Y** up and **+Z** facing the street. The generator centres the bounds horizontally and aligns the bottom and back automatically. It scales each axis independently to fit the slot. A wall spans one bay and the full storey height, with a depth of 0.235 m. A window fits the opening at a depth of 0.151 m. Flat panels keep their original depth.

The graph produces one exterior mesh with material groups. The separate architectural details overlap by design. Use it for scenery. Interior rooms, collision and watertight solids are outside this example. The example limits a building to 980 bays and 450,000 imported faces in total.
