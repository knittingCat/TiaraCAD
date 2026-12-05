# TiaraCAD

A friendly browser-based 3D design studio inspired by Tinkercad. Start with shapes, drag them onto a workplane, and build something. The cat logo is based on Tiara.

## Run

Install Node.js (which includes npm), then open Terminal and run these commands to download TiaraCAD and start it:

```sh
git clone https://github.com/knittingCat/TiaraCAD.git
cd TiaraCAD
npm start
```

If you already have the repository, open Terminal in its folder and run `npm start`.

The server opens TiaraCAD in your browser at [http://localhost:4200](http://localhost:4200). If port 4200 is busy, it uses the next free port; open the address printed in Terminal. Keep Terminal running while using TiaraCAD, and press **Control+C** to stop the server.

No `npm install` is needed to run the app; there are no runtime npm dependencies. You can also start it with `node server.js`. `NO_OPEN=1 npm start` skips opening the browser; `PORT=4300 npm start` selects a starting port on macOS/Linux.

The existing `tlib install knittingCat/TiaraCAD`, `tiaracad`, and `tiaracad-stop` launchers continue to work.

## Shape editor

- **Shapes:** drag one of 17 shapes from the right palette: box, cylinder, sphere, cone, roof, wedge, torus, pyramid, tube, half sphere, round roof, polygon, star, heart, diamond, paraboloid, or capsule. Or click a palette shape, move the translucent ghost freely over the workplane, and click to place it. Escape cancels without creating anything. Ghost placement follows grid snap and custom workplanes.
- **Tool flow:** select one or more shapes and apply the tool. Group, Ungroup, Duplicate, Delete, Align XY, and Bottom to top act immediately on valid selections. Align opens its dots; Slice opens its height dialog; pivot rotation opens its axis arcs. For reference-based tools, the last selected shape is the reference and earlier shapes move. With only one source selected, click the tool and pick just the target. Tool-first picking still works when nothing is selected.
- **Select:** click a shape, Shift-click to add/remove shapes, or drag a rectangle in empty space. Selection order matters for placement tools.
- **On-shape controls:** white corner squares resize width/depth, black midpoint handles resize one axis, the white top square changes height, and the black cone lifts. Curved arrows rotate, with a protractor while dragging. Drag a shape to move it, footprint/height handles to resize, the lift handle to raise it, or any of three rotation handles. Exact dimensions and color are editable in the shape inspector. Shift snaps rotation to 45°, constrains moves to one axis, and makes scaling uniform. Alt scales about the center or drags a copy.
- **Rotate around object:** click the tool, click shape 1, then shape 2. Three rotation arcs appear around shape 2's center. Drag an arc to choose its axis and rotate shape 1 around that center. Shape 2 stays fixed; rotation supports undo/redo. Escape exits the tool.
- **Trailing group move:** select a group and click the chain/group-arrow tool, then click a member or choose it from the reference list. The highlighted member becomes the reference for dragging, lifting, dropping, Align, Align XY, and Bottom to top. The entire group follows while member-local transforms and spacing stay unchanged, including nested groups. Alignment hover previews show the whole moving group. Click Done or Escape to return to ordinary group selection. Resizing is disabled during trailing movement to preserve spacing.
- **Group:** combine solids and subtract any selected hole shapes. Ungroup restores the original shapes with the group's transforms. Union, bundle, and intersect grouping are available through keyboard shortcuts.
- **Align:** click the tool, the first shape, and the reference shape. Nine dots appear: minimum, center, and maximum along each axis. Hover to preview without changing the document; click a dot to align only its axis. Click a selected shape to keep it fixed, or choose Use selection bounds to align around the whole selection. Aligned dots turn gray. You can apply several axes before clicking empty space, Done, or Escape. With two or more shapes already selected, **L** opens Align using the whole selection's bounds. **Align XY** remains a separate one-step tool that centers the first shape on the reference without changing height.
- **Bottom to top:** click the tool, then two shapes in order. The first moves to the second's top face and centers over it.
- **Slice at height:** click the tool, enter an absolute height in millimetres above the base workplane. The material above that height is removed and the result has a closed, flat top.
- **Workplane:** activate the tool and click a flat face. New shapes and SVGs sit on that face. Shift flips its up direction. Reset plane returns to the base plane. The workplane is saved with the design.
- **STL import:** choose Import → Tiara / STEP / STL design, then select a binary or ASCII `.stl` file. Encoding is detected automatically, including binary files whose headers begin with `solid`. The mesh is added to the current design as one imported body, preserving its dimensions and coordinates (STL is treated as Z-up, like the STL exporter). Imported meshes support transforms, grouping, undo, and design saving.
- **SVG import:** choose an SVG, enter width and thickness in millimetres, and import its filled outlines as a solid on the current workplane. Compound-path holes are preserved. Convert SVG text and strokes to filled outlines before importing. Raster images and embedded scripts are not imported.
- **Threaded holes and screws:** click a flat face to place the tool at its geometric center, oriented perpendicular to the face. Position fields remain available for deliberate offsets.
- **Ruler and notes:** place a ruler to read the selection's coordinates, or add notes to the workplane. Both are saved with your design. Click a note to edit it; clear its text to remove it.
- **Cruise:** select shapes and press C, then drag the white grip onto another surface. The preview follows flat, angled, or curved surfaces; release to commit, or Escape to cancel. Shift places below the surface. Choose Shape, Workplane, or a Custom source face as the reference plane. This follows the Cruise interaction described in [Autodesk’s getting started guide](https://images.tinkercad.com/jl5ii4oqrdmc/4nMtGEJi53o3n7V2KJKG7a/0b1818fdecff4868bebc74ebeaf925cf/Tinkercad_Getting_Started_Guide_printable.pdf).
- **Toolbar:** a compact, single-row icon toolbar keeps the workplane spacious. Hover or keyboard-focus a tool to see its name; narrow windows scroll the row horizontally. Import and Export menus list file formats. Workplane settings keeps display units and snap spacing together. View buttons have icons and visible labels.
- **Save status:** edits save automatically to the device and, when signed in, Firebase. Click the status for the specific cloud error, retry, or a downloadable backup. Transient connection failures retry automatically. Oversized preview images are omitted from cloud documents.

The Fusion-style object browser stays removed. Sketch, Extrude, Revolve, Loft (Fill Difference), Text, Project, Hole, and Screw are directly available in the regular top toolbar. Sketch drawing controls replace modeling controls in that same row while editing a sketch.

The bottom **timeline** shows sketches and features. Click to select; Shift-click adds bodies to a selection; double-click a sketch or modeling feature to edit it. While Extrude, Revolve, or Loft is open, click sketch entries to choose profiles. Create Sketch starts on the current workplane (Shift-click the tool to choose another plane or face). Finishing a sketch keeps it selected for the next operation. Revolve offers sketch U/V axes for offset and custom workplanes, as well as valid world axes. Moving, resizing, and rotating modeling features retains their editable parameters. Text starts on the current workplane; Project uses the selected body's top face when available.

The **properties panel** follows the supplied Tinkercad reference: solid/hole swatches, color, lock/hide, collapsible properties, and Length/Width/Height sliders with editable, draggable number knobs. Box Radius rounds edges; Box Steps controls rounding detail (1–20). Other curved shapes expose Steps (up to 64), and Polygon exposes Sides (3–12). Parameter changes preview live, commit on release, and support undo and cloud persistence. Radius is a local primitive parameter, so object scaling also scales its rounded edges.

 Existing `.tiara` files and STEP imports remain supported. STEP and STL exports skip hidden shapes and hole cutters.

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

The homepage contains your design library, search, previews, duplicate/delete actions, and a create-design button. Designs autosave on the device. Log in or create an account with email/password to enable automatic cloud saving to Firebase project **tiaracad**. No Save action is required. Cloud writes are serialized, and failed saves retry automatically; the latest edit stays queued locally. Pending writes also use Firestore persistent caching across tabs.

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
- `public/js/primitives.js`: 17 parameterized primitives and curve detail settings.
- `public/js/trailing-group.js`: member references for moving and aligning whole groups without ungrouping.
- `public/js/inspector.js`: shape properties, material swatches, and draggable numeric sliders.
- `public/js/shape-placement.js`: free-mouse ghost placement, cancellation, and drag-and-drop preview.
- `public/js/align.js`: visual alignment dots, non-destructive hover previews, reference selection, and axis alignment.
- `public/js/object-tools.js`: tool-first object picking and inline settings.
- `public/js/pivot.js`: shape-to-shape center rotation with visual axis arcs.
- `public/js/shortcuts.js`: keyboard commands, mirror, rulers, notes, shortcut help.
- `public/js/cruise.js`: surface-snapping drag previews and Cruise reference planes.
- `public/js/editor-chrome.js`: labeled toolbar groups, file menus, and workplane settings.
- `public/js/stl-import.js`: binary/ASCII STL parsing, validation, normals, and coordinate conversion.
- `public/js/svg-import.js`: SVG outline extrusion using the matching vendored Three.js SVG loader.
- `public/js/library.js`: design library, device saves, authentication, Firestore synchronization.
- `public/js/icons.js`, `public/logo.svg`, `public/studio.css`: tool icons, Tiara cat logo, UI.

## Rounded box source

`public/vendor/RoundedBoxGeometry.js` is vendored from [Three.js r170](https://github.com/mrdoob/three.js/blob/r170/examples/jsm/geometries/RoundedBoxGeometry.js), matching the bundled renderer. It uses the existing [Three.js MIT license](public/vendor/three-LICENSE). The STL importer also vendors the matching [Three.js r170 STLLoader](https://github.com/mrdoob/three.js/blob/r170/examples/jsm/loaders/STLLoader.js) under that license. These add no npm runtime dependencies.

## Tutorial and rotation directions

Choose **Learn TiaraCAD** on the design-library homepage, or open `/tutorial/` locally and [the hosted tutorial](https://tkstools.web.app/tiaracad/tutorial/) on TKS Tools. It includes an independent 3D axis/rotation practice scene, eight lessons for building an arch, shortcuts, and device-local lesson checkmarks. The demo never changes saved designs and includes readable controls when WebGL is unavailable.

Rotation handles now carry colored X/Y/Z badges and miniature projected arcs. Hover or focus a handle to see its full axis plane, dashed axis line, and positive-direction arrow. Drag either way: the live sweep and signed angle show the actual turn. Pivot rotation shows all three labeled arcs around the reference object. Arrow keys on a focused rotation handle turn by ±1°; Shift changes that to ±45°. These rotations support undo. Handle positions refresh on selection and interaction even when animation frames are paused.
