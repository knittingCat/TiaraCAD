# TiaraCAD

A friendly browser-based 3D design studio inspired by Tinkercad. Start with shapes, drag them onto a workplane, and build something. The cat logo is based on Tiara.

## Run

```sh
node server.js
```

No runtime npm dependencies. The server starts on port 4200 or the next free port. `NO_OPEN=1` skips opening the browser; `PORT=4300` selects a starting port.

The existing `tlib install knittingCat/TiaraCAD`, `tiaracad`, and `tiaracad-stop` launchers continue to work.

## Shape editor

- **Shapes:** drag a box, cylinder, sphere, cone, roof, wedge, torus, or pyramid from the right palette. Click a palette shape to add it at the workplane origin.
- **Select:** click a shape, Shift-click to add/remove shapes, or drag a rectangle in empty space. Selection order matters for placement tools.
- **On-shape controls:** drag a shape to move it, footprint/height handles to resize, the lift handle to raise it, or any of three rotation handles. Exact dimensions and color are editable in the shape inspector. Shift snaps rotation to 45°, constrains moves to one axis, and makes scaling uniform. Alt scales about the center or drags a copy.
- **Rotate around pivot:** select shapes, click Pivot rotate, and pick a point on a shape or workplane. Enter exact pivot coordinates, an axis, and an angle, or cancel the dialog and use the rotation handles around that pivot. Use shape center resets the handles. Pivot settings are saved, and rotations support undo/redo.
- **Group:** combine solids and subtract any selected hole shapes. Ungroup restores the original shapes with the group's transforms. Union, bundle, and intersect grouping are available through keyboard shortcuts.
- **Align:** choose an axis and minimum, center, or maximum alignment. The last selected shape stays in place. **Align XY** centers the earlier selected shapes on the last shape without changing their heights.
- **Bottom to top:** select exactly two shapes. The first moves to the second's top face and centers over it.
- **Slice at height:** enter an absolute height in millimetres above the base workplane. The material above that height is removed and the result has a closed, flat top.
- **Workplane:** activate the tool and click a flat face. New shapes and SVGs sit on that face. Shift flips its up direction. Reset plane returns to the base plane. The workplane is saved with the design.
- **SVG import:** choose an SVG, enter width and thickness in millimetres, and import its filled outlines as a solid on the current workplane. Compound-path holes are preserved. Convert SVG text and strokes to filled outlines before importing. Raster images and embedded scripts are not imported.
- **Ruler and notes:** place a ruler to read the selection's coordinates, or add notes to the workplane. Both are saved with your design. Click a note to edit it; clear its text to remove it.
- **Cruise:** select shapes, press C, click a source face, then a face on another shape. The selection rotates and translates to mate those faces.

The Fusion-style object browser and timeline are removed from the main interface. Sketch, extrusion, revolve, loft, text, fastener, and projection tools are available under **More tools**. Existing `.tiara` files and STEP imports remain supported. STEP and STL exports skip hidden shapes and hole cutters.

## Navigation and keyboard

Right-drag or Ctrl-drag with the left button to orbit; middle-drag or Shift-right-drag to pan. Scroll or use +/− to zoom. F fits the selection. The ViewCube and left-side view buttons remain available.

Press **?** or click the keyboard icon for the full shortcut reference. Mappings follow [Autodesk's keyboard shortcut sheet](https://assets.ctfassets.net/jl5ii4oqrdmc/6TNFVIF89KMN9CPLLH97U0/a1d49efd55bdf27b695b3a480f4f3448/Tinkercad_keyboard_shortcuts_2_up.pdf). Ctrl accepts Command on macOS; Alt accepts Option. Browsers or the operating system can reserve some combinations. Shortcuts leave text fields alone and use sketch bindings while editing a sketch.

| Action | Shortcut |
|---|---|
| Union / ungroup | Ctrl+G / Ctrl+Shift+G |
| Bundle / intersect | Ctrl+B / Ctrl+I |
| Hole / solid / transparent | H / S / T |
| Lock / unlock | Ctrl+L |
| Hide / show all | Ctrl+H / Ctrl+Shift+H |
| Copy / cut / paste | Ctrl+C / Ctrl+X / Ctrl+V |
| Duplicate and repeat the last transform | Ctrl+D |
| Undo / redo | Ctrl+Z / Ctrl+Y or Ctrl+Shift+Z |
| Select all / delete | Ctrl+A / Delete or Backspace |
| Move / move faster | Arrows / Shift+Arrows |
| Raise / lower | Ctrl+Up / Ctrl+Down |
| Drop / align / mirror | D / L / M |
| Place workplane / at selection / show shape plane | W / Shift+W / E |
| Place ruler / note / cruise | R / N / C |

Copy/paste uses the editor's own clipboard within the current app tab.

## Design library and Firebase

The homepage contains your design library, search, previews, duplicate/delete actions, and a create-design button. Designs autosave on the device. Log in or create an account with email/password to sync them to Firebase project **tiaracad**.

- Public client configuration: `public/firebase-config.json`.
- Private records: `users/{uid}/designs/{designId}` in the default Firestore database.
- Each design contains its name, update timestamp, thumbnail, and serialized document, including imported geometry.
- Firestore rules allow only the signed-in owner to read or write their designs. Other collections remain denied by default.
- Cloud saves are limited to 800 KB of serialized model data plus a thumbnail. Larger designs remain available locally and can be downloaded as `.tiara` files.
- Firebase SDK modules load from Google's CDN. The editor and device library continue to work if the cloud connection fails.

Email/password authentication and the included Firestore rules have been deployed. To redeploy configuration or publish hosting:

```sh
npx firebase-tools deploy --only auth,firestore:rules --project tiaracad
npx firebase-tools deploy --only hosting --project tiaracad
```

The Firebase API key in the browser configuration is a public project identifier; authorization is enforced by Firebase Authentication and the Firestore rules.

## Verification

```sh
npm install
npm test
```

Tests exercise the exact vendored geometry engine: primitives, transforms, SVG holes and validation, grouping, stacking, alignment, slicing caps, on-shape resizing/rotation/lift, workplane placement, library persistence, full app initialization, undo/redo, STEP output, and keyboard actions. Full app tests use a simulated DOM and renderer; they do not validate GPU rendering.

Live Firebase verification also confirmed email account creation, owner cloud save/read, and rejection of unauthenticated and cross-account reads. Temporary verification records and accounts were removed.

## Source layout

- `public/js/app.js`: original CAD engine, scene, sketch tools, file import/export, undo/redo.
- `public/js/studio.js`: shape editor, geometry operations, workplanes, direct handles.
- `public/js/pivot.js`: arbitrary pivot selection, numeric rotation, and rotation-handle integration.
- `public/js/shortcuts.js`: keyboard commands, mirror, face mating, rulers, notes, shortcut help.
- `public/js/svg-import.js`: SVG outline extrusion using the matching vendored Three.js SVG loader.
- `public/js/library.js`: design library, device saves, authentication, Firestore synchronization.
- `public/js/icons.js`, `public/logo.svg`, `public/studio.css`: tool icons, Tiara cat logo, UI.
