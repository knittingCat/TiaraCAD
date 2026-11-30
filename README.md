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
Click one or more profiles, **or any flat face of any body** (the top of text, the top and sides of a screw's hex head, the faces of a box). The face under the cursor highlights, and clicking it again deselects it. Set a distance and a direction (one side or symmetric). A face extrudes along its outward normal, so a positive distance builds a new body standing on the face and a negative distance cuts into the bodies behind it. Curved surfaces (a screw's thread, a cylinder wall) can't be picked. The picked face is copied into the feature, so it does not follow later changes to the body. A positive distance makes a new body. **A negative distance cuts**: it erases material from every body the shape passes through. The preview turns red and the operation reads "Cut".

### Rotate (`R`)
Tinkercad style. Click the bodies to turn (Shift-click adds more); three rings (red X, green Y, blue Z) appear around them. **Drag a ring** to turn the bodies about that axis, snapping to 22.5 degrees (hold Shift for free turning), or type the angles. The bodies turn about the centre of their combined bounding box. Rotate is a timeline feature: double-click to edit, delete to undo it.

### Revolve (older sketch revolve)
The toolbar button now runs Rotate, but designs that already contain Revolve features still build and can be edited by double-clicking. Click a sketch profile **or any flat face of a body** (like Extrude), pick an axis, and set the angle. Axes: the world **X, Y or Z** axis, a line **through the middle of the profile** along its width or height, or the **axis of any screw** in the design. The axis must be parallel to the profile, but it can sit off to the side of it, so you can revolve a face around an axis that isn't in its plane. The profile must stay on one side of the axis: if the axis runs through the middle of it (for example a screw's hex flat around the screw's own axis) the sweep would cover the same ring twice, and you'll get a message instead. The dialog picks a valid axis for you.

### Fill Difference (`L`)
A loft between two profiles. Click two profiles from two sketches (on different planes). **Fill** makes a new body between them; **Difference** cuts that shape out of existing bodies. Profiles with the same number of points are matched point to point (circle to circle, rectangle to rectangle); otherwise both are resampled, so a rectangle lofted to a circle comes out with rounded corners. Profiles with holes are not supported yet.

### Hole (`O`) and Screw
Click a flat face, pick an ISO metric size (M2 to M12), and adjust depth or position. **Hole** cuts a hole, optionally **threaded** (a real modelled helical thread) and optionally through all. **Screw** adds a hex-head screw, threaded or plain, standing on the face with the shank going into the part. You can set the **head width** (across the flats) and **head height** yourself; choosing a size fills in the standard ISO head, and you can then change it. The head must be wider than the screw. Both can be edited by double-clicking them.

### Text (`T`)
Click a flat face or an origin plane, type the text, pick a **font** (nine bundled ones: Helvetiker, Optimer and Droid in sans, serif, bold and mono), set the letter height, and set the **distance** like in Extrude. A positive distance raises the text as a new body; a **negative distance engraves** it into the bodies below. The position is the centre of the text. System fonts aren't available, only the bundled ones.

### Import SVG
Click Import SVG, choose an `.svg` file, then click a flat face or an origin plane and set the width (the height follows the drawing's proportions). The shapes arrive as lines only (the path itself, curves split into short segments) and the middle is **not** filled. They come in as construction lines, so they show dashed and are not shaded as profiles; select them and press `X` to make them solid, and closed shapes then shade and can be extruded. Files over 4000 segments are refused: simplify them first.

### Project (`P`)
Copies a sketch onto a face as a **new sketch**. By default it goes on the top face of the object. Choose the source sketch in the list (or click it) and click another flat face to project there instead. The copy is independent of the original.

### Units
The **Units** menu in the top bar switches between mm, cm, m and in. It changes what you see and type: sketch readouts, typed dimensions, the grid (steps of 0.1 in, 1 cm and so on), and every length in the dialogs. Designs are always stored in millimetres, so switching never changes a model. STEP exports are millimetres. Thread sizes stay metric (M6 is 6 mm). The choice is remembered in the browser.

### Move (`M`)
Moves bodies. Select them first (click, or drag a box), then press `M` or click Move; or start Move and click the bodies (Shift-click adds more). Type how far to move along X (right), Y (up) and Z (toward you), in the current units. The moved bodies preview in blue. Move is a timeline feature: double-click it to change the offset, delete it to put the bodies back. Sketches stay where they are; only bodies move.

### Hide (`H`)
Hides or shows the selected body or sketch. The eye icons in the browser do the same.

### ViewCube and selecting
The cube in the top right mirrors the camera. **Drag it to orbit**, or click a face, edge or corner to look from there. Home frames everything. In the viewport, **dragging draws a selection box** (bodies, or curves when using the sketch Select tool; hold Shift to add). Hide (`H`) works on the whole selection.

### Files
- **Save / Open** use `.tiara` files (the whole design, including imported bodies).
- **Export STEP** downloads the visible bodies as a `.step` file (solid B-reps; flat faces are merged, curved surfaces stay faceted).
- **Open** also reads `.step` / `.stp`. Each solid becomes an imported body you can sketch on, project onto, and cut. Imported bodies are meshes (the original curved surfaces are not kept) and cannot be edited as features. They are not kept by browser autosave; reopen the STEP file or save a `.tiara` file.
- **Export STL** writes the visible bodies for printing.
- The design also autosaves in the browser, with undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`).

### Navigating
Orbit with the ViewCube, middle or right-drag pans, scroll zooms. Double-click a sketch or feature in the browser or timeline to edit it.

## Layout

```
server.js            static server, no dependencies
public/index.html    UI
public/js/geometry.js  profiles, extrude, revolve, projection, mesh repair
public/js/fasteners.js threaded holes and screws
public/js/step.js      STEP writer
public/js/app.js       scene, modes, UI
public/vendor/       three.js, three-bvh-csg (cuts), occt-import-js (STEP reader)
info.xml, bin/       tlib packaging
```

## Known limits

- Cut (negative extrude, hole, Fill Difference set to Difference) is the only boolean: no Join or Intersect, and revolve always makes a new body.
- Threaded holes and screws have many small facets, so they make files and STEP exports large.
- No dimensions or constraints, no arcs, no trim.
- STEP export of curved surfaces is faceted, not true cylinders or spheres.
