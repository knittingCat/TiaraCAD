# TiaraCAD

A small Fusion-style CAD app that runs in your browser. It does sketching, extruding, revolving and cutting, and reads and writes STEP files.

## Install and run

```
tlib install knittingCat/TiaraCAD
tiaracad          # starts a local server (port 4200 and up) and opens the browser
tiaracad-stop
```

From a checkout: `node server.js` (no npm dependencies; `NO_OPEN=1` skips opening the browser, `PORT=` sets the port).

## Quick start

1. **Create Sketch** (`S`), then click an origin plane or a flat face.
2. Draw a closed shape. It shades in when it forms a profile. Press `Enter` to finish the sketch.
3. **Extrude** (`E`), click the shaded profile, type a distance, press `Enter`.
4. Extrude a profile that sits on a body's face with a **negative** distance to cut a hole in it.

## Features

### Sketch
- Tools: Line `L`, Rectangle `R`, Circle `C`, Select `V`, Construction `X` (toggles construction lines), Delete `Del`. `Enter` finishes the sketch, `Esc` backs out.
- Sizes are free. `G` turns on Grid Snap. A green dot shows when the cursor is on a grid vertex or an existing point, and clicking there snaps to it.
- Exact sizes: after the first click, type a number and press `Enter`: length (line), diameter (circle), or `width,height` (rectangle; `Tab` types the comma).
- Closed loops become profiles, including crossing lines and shapes inside shapes (the inner one becomes a hole). Circles that cross lines are not split yet.

### Extrude (`E`)
Click one or more profiles, set a distance and a direction (one side or symmetric). A positive distance makes a new body. **A negative distance cuts**: it erases material from every body the shape passes through. The preview turns red and the operation reads "Cut".

### Revolve
Click a profile, then pick the axis (the sketch X or Y axis, or click any sketch line; construction lines work well) and set the angle. The profile must stay on one side of the axis.

### Project (`P`)
Copies a sketch onto a face as a **new sketch**. By default it goes on the top face of the object. Choose the source sketch in the list (or click it) and click another flat face to project there instead. The copy is independent of the original.

### Hide (`H`)
Hides or shows the selected body or sketch. The eye icons in the browser do the same.

### ViewCube
The cube in the top right mirrors the camera. Click a face, edge or corner to look from there. Home frames everything.

### Files
- **Save / Open** use `.tiara` files (the whole design, including imported bodies).
- **Export STEP** downloads the visible bodies as a `.step` file (solid B-reps; flat faces are merged, curved surfaces stay faceted).
- **Open** also reads `.step` / `.stp`. Each solid becomes an imported body you can sketch on, project onto, and cut. Imported bodies are meshes (the original curved surfaces are not kept) and cannot be edited as features. They are not kept by browser autosave; reopen the STEP file or save a `.tiara` file.
- **Export STL** writes the visible bodies for printing.
- The design also autosaves in the browser, with undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`).

### Navigating
Left-drag orbits (right-drag while sketching), middle or right-drag pans, scroll zooms. Double-click a sketch or feature in the browser or timeline to edit it.

## Layout

```
server.js            static server, no dependencies
public/index.html    UI
public/js/geometry.js  profiles, extrude, revolve, projection, mesh repair
public/js/step.js      STEP writer
public/js/app.js       scene, modes, UI
public/vendor/       three.js, three-bvh-csg (cuts), occt-import-js (STEP reader)
info.xml, bin/       tlib packaging
```

## Known limits

- Cut is the only boolean (no Join or Intersect), and revolve always makes a new body.
- No dimensions or constraints, no arcs, no trim.
- Outlines near a cut hole can show a few stray lines. The geometry itself is correct.
- STEP export of curved surfaces is faceted, not true cylinders or spheres.
