# TiaraCAD

A small Fusion-style CAD app that runs in the browser. For now it has three features: **Sketch**, **Extrude** and **Revolve**.

```
tlib install knittingCat/TiaraCAD
tiaracad          # starts a local server and opens the browser
tiaracad-stop
```

Or from a checkout: `node server.js` (no dependencies; three.js is vendored in `public/vendor`).

## Using it

- **Create Sketch** (`S`): pick an origin plane or a flat face of a body.
- Sketch tools: Line `L`, Rectangle `R`, Circle `C`, Select `V`, Construction `X`, Delete `Del`. `Enter` finishes the sketch. Sizes are free (any value); `G` toggles grid snap. After the first click, type a number and press Enter for exact sizes: length (line), diameter (circle), `width,height` (rectangle, Tab inserts the comma). Points also snap to existing endpoints and the origin. Closed loops (including crossing lines and circles inside shapes) become shaded profiles.
- **Extrude** (`E`): click one or more profiles, set the distance and direction (one side / symmetric).
- **Revolve**: click a profile, then pick the axis (sketch X/Y axis, or click any sketch line, construction lines work well) and set the angle.
- Double-click a sketch or feature in the browser or timeline to edit it. Eye icons show/hide, the x deletes.
- Undo/redo `Ctrl+Z` / `Ctrl+Shift+Z`. The design autosaves in the browser; Save/Open use `.tiara` files, and Export STL writes the visible bodies.
- Orbit: left-drag (right-drag while sketching), pan: middle/right-drag, zoom: scroll.

## Not yet

Join/Cut (every extrude or revolve makes a new body), dimensions and constraints, arcs, trim, and circles that cross lines.
