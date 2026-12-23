# wfc — wave function collapse, animated in your terminal

Procedural worlds grown live in your terminal. A small C terminal app, one dependency (`-lz`), one `make`.

## Build & run

```sh
make
./wfc
```

The mode registry is authoritative. Run `./wfc --list-modes` for the current
37 names, or `./wfc --modes` for each name, family, musical key, and design note.

## Atlas desktop workspace

[Open Atlas in your browser](https://wfc-atlas.vercel.app/) or
[download the matching offline gallery](https://wfc-atlas.vercel.app/wfc-atlas-offline.zip).
Unzip the download and open `atlas.html`. No install, account, or connection is
required after the download. The
[original offline release](https://github.com/Sappgulf/wfc/releases/tag/atlas-2026.12.22)
is still archived on GitHub. To build the native macOS window or browser file:

```sh
make atlas-app    # macOS native window, stays attached to the terminal
make atlas        # offline editor at .atlas-build/atlas.html
make atlas-check  # deterministic rules, routing, simulation and export tests
```

Atlas opens in **Watch** with an animated WFC world. Choose from the 37 worlds
in the library, use the arrows or **Shuffle**, and turn on **Auto-next** to
cycle through worlds. Pause or scrub the frame slider, or choose **Regrow**
to replay the collapse. **New seed** generates a fresh world in the macOS
app. The offline browser build includes two rendered seeds for each world.

Choose **Edit** to bring that exact seed and native cell reference into the editor.
The colored cells are a read-only reference over Atlas terrain, not a claim that
all 37 native solvers run in JavaScript. If another map is open, choose whether
to keep it or start the selected world. Undo can bring it back.

Use **Studio tools → Map / Routes / Publish / Advanced** to switch tasks;
**Guided map** returns to the two-station workflow. Under **Field brief · Last
train**, choose how to repair a flooded crossing, then dispatch the train before
its deadline. The brief uses the routing and timetable engines without changing
your project. In **Advanced → Rules**, follow a neighbor that rejected a tile
or branch a collapse decision. Try the riverbank sample to see edges in action.

Undo/Redo groups a brush stroke into one edit. Local device drafts recover on
reload when the browser permits storage; keep a portable **Save project** copy
for long-term use. The indicator separates the local backup from edits not in
your last file copy. “File copy requested” means you still need to finish the
browser download or native save dialog. An exported map opens its embedded version first and offers
**Recover my edits** if this device has a local draft. In **Publish**, choose
project-only HTML to share the interactive map without the entire gallery, or
include all gallery worlds. Both variants work offline and preserve the rule
replay's playhead and alternate decision, if one was chosen. Hidden
simulations pause by default; background running is opt-in.

To run the optional desktop Chromium and touch WebKit release journeys in
disposable profiles, first build with `make atlas` and make Playwright and its
two engines available. Run `node tests/atlas-browser.mjs`; set
`PLAYWRIGHT_MODULE` to its absolute `index.mjs` if installed outside this repo.

Atlas is an offline map editor with its own portable `.atlas` projects.
It accepts an existing WFC world as a reference layer without changing the
source snapshot. From a terminal, run:

```sh
./wfc world.wfcp --atlas-source rail-reference.json
```

Open the JSON through Atlas **Open**. Toggle **Terminal world** to compare
against the procedural Atlas terrain. The terminal tool continues to use
`.wfcp` projects.

- **Map and constraints.** Choose square or axial hex cells. Pan with the Pan
  tool, Shift-drag, or canvas arrow keys. Shift+arrows cross a whole 24-cell
  chunk. Lock a chunk to keep its terrain across seeds. Brush individual
  tiles, forbidden areas, reserved open areas, route preferences or density
  gradients. Connect settlements to build a road layer over the terrain.
- **Routes and simulation.** Place ordered waypoints and preview a surface,
  bridge or tunnel route. The planner routes around forbidden cells and can
  preview a bridge or precise mask changes when a route is blocked. Keep a
  route to run or step trains, road traffic, water and circuit pulses. Rail
  and road signals reserve cells independently by elevation.
- **Rules and learning.** Draw an 8×8 tile, define connector labels and weights,
  and add rotations in Rules. Import a small image sample to learn neighbor
  relationships, optionally using 3×3 patterns and rotational symmetry.
  Solve a 12×12 sample and inspect each collapse, propagation or contradiction.
- **Shots.** Record camera, light and audio mix on independent tracks with
  linear motion, eased transitions or cuts. Video export uses the local
  browser encoder for WebM or MP4, depending on support, and includes the
  procedural audio track.
- **Branches and exports.** Save named branches, compare a branch beside the
  current chunk, and highlight changed cells. Rank up to 250 seeds against
  saved route constraints and export a contact sheet or ranking data. The
  Tiled ZIP includes terrain, collision, spawn markers, a route graph and its
  tileset PNG. Interactive HTML embeds the project, simulation position, and
  rule replay so recipients can toggle layers, inspect cells or fork a copy.

## World Lab and shared projects

Choose **Studio tools → Advanced → World lab** in Atlas or open the same editable project in WFC Terminal. The
terminal editor needs Node.js 18 or newer and the source checkout. It shares
the generator and project validation with the macOS and offline browser
editors.

```sh
make wfc atlas .atlas-build/wfc-atlas
./wfc --atlas world.atlas             # edit a saved project in the terminal
./wfc --atlas                         # start a new one
./wfc world.atlas --command stats     # run a command and exit when piped
```

At the prompt, try the following and then open the result in either editor.

```text
waypoint 4 4 9 4 9 9
solve rail bridge double
timetable
save rail-lab.atlas
desktop
```

- **Network goals** use two to eight waypoints. They can require connectivity
  after any one route edge fails. The planner retries within a bounded search
  and verifies the finished graph. Routes at different elevations stay
  independent. Regenerating a saved goal preserves its station positions.
- **Scale and sketches** uses regional terrain to guide local detail. Sketch
  coastline, street and district preferences, then compare viable seeds by
  route cost, environmental footprint, terrain change and resilience.
  Import local GeoJSON points, lines and polygons into a fitted chunk as
  editable waypoints and terrain constraints.
- **3D volume** solves a bounded six-face volume for a station, tower, cave
  or supported bridge. Export the exposed geometry and closed collision boxes
  as OBJ files in a ZIP.
- **Timetable** sets departure, interval, direction, priority and passenger
  capacity for rail services. The dispatcher reserves cells and track edges
  in time. Scrub ticks and inspect lateness and missed trips.
- **Disruptions and scenarios** previews flooding, closures and development.
  Apply a verified repair while keeping unaffected routes in place. Generate
  a validated dungeon escape, dispatch target or flood recovery exercise.
- **Pipeline graph** wires terrain, constraints, settlements, solve, simulation,
  3D volume and export stages. Reuse cached results when inputs match and save
  the recipe as JSON.
- **Three-way merge** compares the current project and an incoming branch
  against a saved common base. Combine independent edits and select a side
  for each conflict before applying a merge.
- **Solver benchmark** compares A* with Dijkstra on the same waypoint set.
  It reports solve rate, elapsed time, visited states, peak tracked states
  and route-cell differences across trials.

Legacy `.wfcp` worlds still open in the original terminal studio. Use
`--atlas-source` to import their rendered cells into Atlas as a reference.

## Studio workspace

Run `./wfc --studio --mode rail` or press `V` in a single classic world to
open the workspace. The canvas holds after solving. Wider terminals show the
inspector, and `/` searches the world library beside the canvas. Smaller
terminals use the full-screen picker. Use the left and right arrows to scrub
the collapse and return to live. Shift+arrows pan a cropped canvas.

- **Shape a region.** Hover each corner and press `G`. On a solved canvas,
  `J` regenerates the rectangle, `M` pins it, and `A` applies the active
  brush tile wherever the rectangle is unpinned. `N` connects opposite
  corners in Rail, Streets, Circuit or Pipes and pins the new route. The solver
  tries both turns of an L-shaped route, keeping existing pins and cells
  outside the selected rectangle fixed. Selections for regeneration, painting
  and routes are limited to 1,024 cells. Use `u`/`U` for undo/redo or `C` to
  save a named checkpoint accessible from the `B` browser.
- **Explore variants.** Press `E` for previews. Arrows or number keys select a
  candidate. Enter keeps it, `f` generates its descendants, `b` returns to the
  parent, and `r` cycles overall, topology and diversity ranking. Pin cells
  before opening the lab to carry those features into each candidate.
- **Direct a loop.** Press `K`, pick a time slot with `1`–`8`, and use
  `h j k l` for camera position, `y` for palette, `w` for weather, `d` for
  day lighting, and `a` for audio. Enter records the slot. Use `+`/`-` to
  set a 2–20 second duration, `p` to preview, and `g` to export
  `director.gif` at 10 fps. GIFs are silent.
- **Save and share.** `S` writes `world.wfcp` with the grid, pins, generator
  settings, Director keyframes and up to 64 collapse frames. Reopen it with
  `./wfc world.wfcp`. `O` writes a self-contained `world-replay.html` that
  can play or scrub the collapse in a browser. Use `--project FILE.wfcp` and
  `--replay FILE.html` to choose paths. A headless run writes the requested
  artifacts automatically.

## The thirty-seven worlds

| mode     | design                                           |
|----------|--------------------------------------------------|
| circuit  | rainbow circuit boards, signals racing traces    |
| terrain  | hillshaded biomes + carved rivers + day cycle    |
| truchet  | woven arcs with a travelling light pulse         |
| fire     | living flames with rising embers                 |
| waves    | rolling ocean, crest lines, moonpath             |
| dungeon  | torch-lit catacombs with breathing warmth        |
| maze     | labyrinth with wall pulses                       |
| galaxy   | nebulae with shooting stars                      |
| city     | night skylines with beacons + rain               |
| aurora   | drifting green curtains over stars               |
| matrix   | digital rain with white-hot glyph heads          |
| pipes    | water pressure networks, pulses racing runs      |
| mondrian | painted plazas split by charcoal rules           |
| koi      | pond bands, koi gliding between lily pads        |
| lava     | crusting basalt over a molten breath             |
| sakura   | spring night, blossom petals drifting down       |
| geode    | crystal cavern facets with wandering glints      |
| lantern  | festival sky, lanterns rising past the stars     |
| dunes    | heat shimmer under a fixed blazing sun           |
| reef     | caustic water, coral, bubbles, a fish school     |
| stained  | jewel-glass panes, lead lines, roaming light     |
| streets  | arterial grid, lanes, signals, intersections     |
| neurons  | branching dendrites with travelling potentials   |
| mycelium | living root networks, knots, drifting spores     |
| delta    | tidal estuary channels, confluences, sandbars    |
| storm    | thunderhead anvils, rain veils, forked lightning |
| glacier  | blue ice shelves split by crevasses and glints   |
| bamboo   | swaying stalks and nodes under a lit canopy      |
| solar    | granulated photosphere, sunspots, arcing flares  |
| rail     | marshalling yard, running trains, switch lamps   |
| canyon   | banded strata, a river cut, dust in the light    |
| vinyl    | concentric grooves under a sweeping highlight    |
| loom     | warp and weft crossing over and under on the web |
| tide     | moon-pulled channels, foam lines, and tidal glow  |
| marble   | veined stone, cool depth, and polished highlights  |
| cinder   | charred strata, ember faults, and ash drift        |
| origami  | folded paper planes catching a roaming sun         |

Press `/` to open the world picker — type to filter, arrows to move, enter to
go. It previews the highlighted world as a live thumbnail, so you choose by
looking rather than by reading a name. `m` steps to the next world, `z` shows the all-worlds sheet, `r` the
raytraced heightfield view, `i` the isometric relief view of any solved world.
Picker queries also understand `#favorite` and `#recent`; press `f` while the
picker is open to filter normally, or press `F` to toggle the highlighted world
as a favorite.

Press `:` for the command palette: type a command or description, use arrows,
and press enter to run it. Press `B` for the session browser to resume,
favorite, rename, or safely delete snapshots.

## Keys

`/` pick a world (type to filter) · `space` new · `m` next world · `y` theme ·
`z` sheet · `[` / `]` density ·
`+` / `-` speed · `I` slow-mo · `p` pause · `e` entropy view ·
`g` gif · `c` auto-cycle · `s` save png · `a` audio · `o` share link ·
`v` clipboard shot · `k` CRT · `f` drift cam / `F` picker favorite · `W`/`L` world save/load ·
`u` undo · `i` iso view · `,` / `.` scrub the collapse in time ·
`n` zen mode · `T` toggle the thermodynamic solver · `R` reset thermo learning ·
`l` quality observatory · `P` pin/unpin the hovered cell ·
`Q` quality heatmap · `E` Evolution Lab (rank seed variants) · `x` repair hotspot ·
`F` fit the live terminal viewport ·
`:` command palette · `B` session browser ·
`t` sculpt brush / `[` `]` choose brush tile · arrow keys replay timeline ·
`D` Director Mode (cycle + morph + camera + audio) ·
`Y` red/green colour assist · `w a s d` hero crawl
through solved dungeons (light all the torches; `a` moves left there) · `h` help · `q` quit

Mouse: left-click seed, right-click carve or unpin, drag paint, hover inspect.

`Y` (or `--colorblind`) helps where meaning rides on red against green — rail's
switch lamps against its buffer stops, streets' dead ends, the quality heatmap.
It moves that signal onto the blue axis, which deuteranopia leaves intact.
Textbook daltonization was tried first and measured: it pulled those pairs 35%
*closer* together under simulation, because it redistributes green error back
into green. The blue shift separates them by 55% instead.

## Flags

```
--mode M     select a world; use `./wfc --list-modes` for the registry
--w/--h N    grid cells (auto-fit by default; overridden by --fullscreen)
--fullscreen fill the live terminal viewport and reflow on resize
--seed N|w   numeric or word seed
--speed N    collapse steps/sec
--infinite   ever-growing world
--twin/--quad 2 or 4 worlds at once
--gfx/--no-gfx  iTerm2/WezTerm/kitty/ghostty pixel rendering
--gif/--save/--zoom N  exports
--report out.json       quality, thermo, and studio observatory report
--world-file out.bin    W/L interactive world snapshot path (default /tmp/wfc_world.bin)
--session out.bin       W/L snapshot plus a `.meta` sidecar for studio settings
--session-dir DIR       snapshot directory; W saves `current.wfc`, B browses it
--inspect-world FILE    validate a WFC1 snapshot and print metadata JSON
--gallery out.html  all-mode web showcase
--collage out.png    mosaic of all worlds
--modes              every world with its family, musical key and design note
--density N          how full a world packs, 4-96 (same as [ ])
--bench      performance table
--evolve N   rank 2-8 deterministic variants (classic single-world)
--pan        camera drift
--daycycle   terrain dawn/dusk
--sound      synth sfx + per-world ambient drones
--solver     classic | thermo[=potts|ising] | thermo-accelerated
--director   cycle + zen + camera + audio presentation mode
--compare N|word  compare this deterministic map against another seed
--no-learn   disable persistent thermo preferences
--thermo-profile DIR  store thermo profiles in DIR
--reset-learning     clear the active thermo profile before sampling
--theme N    color theme 0-7 (same as y)
--list-modes print all mode names and exit
--zen        worlds dissolve into each other — endless, no restarts
--no-bloom / --no-weather  kill switches
--once       exit after one map
```

Replay links can be opened directly as `./wfc wfc://circuit/7`, or passed with
`--link`. On macOS, dropping a `.wfc` or `.bin` snapshot onto the executable
opens it in the interactive studio. `packaging/macos/WFC.command` is also a
double-clickable launcher for the source checkout or bundled app.

The quality observatory (`l`) pauses the current run and shows the active
mode focus, all eight quality dimensions, thermo counters, and a bounded
64-sample trend. It also names the current macro skeleton and the weakest
cell with a repair reason. `Q` overlays a live local-quality heatmap: red is a
weak or unresolved cell, amber is mixed, and teal is healthy. The overlay is
diagnostic only; it never changes domains.

`--report FILE.json` writes a reproducible schema-2 snapshot for scripts,
including the actual solver backend, mode, seed, dimensions, profile weights, hotspot details,
macro guidance, Evolution Lab scores, learner counters, pin count, and a stable
semantic signature. `P`
pins the hovered singleton (collapsing it transactionally if needed); `P` again
or right-click reopens it only where current neighbors allow. `u` restores the
previous domain and pin state.

`W` and `L` save and restore the live studio grid as a validated WFC1 snapshot.
Use `--inspect-world FILE` in scripts or before loading to verify its checksum
and print the mode, dimensions, seed, density, pin count, and decided cells as
one JSON object. Corrupt, truncated, or trailing data is rejected.
Inspection and loading also rebuild the saved mode's grammar: every domain
must stay inside its seeded boundary mask and every remaining tile must retain
support across known neighbours. A checksum-valid but semantically impossible
snapshot is rejected too.
With `--session FILE`, `W` and `L` also preserve theme, speed, quality bias,
CRT/zen/colorblind settings, camera pan, heatmap, and entropy state in
`FILE.meta`. Favorites and recent modes are persisted in the normal config.
With `--session-dir DIR`, `W` saves `DIR/current.wfc` and its metadata sidecar;
`B` opens every snapshot in that directory. The browser sorts favorites first,
then newest files, and supports Enter to resume, `F` to favorite, `r` to rename,
and a confirming `dd` to delete.
In the observatory, `x` runs a bounded repair pass for the current hotspot while
preserving pinned cells.

The sculpt brush (`t`) makes repeated edits intentional: hover a solved cell to
pick its tile, toggle the brush, then click or drag to paint that tile. `[` and
`]` cycle the active tile. Every stroke still checks the current domain, runs
propagation, and remains undoable with `u`; an incompatible stroke is refused.

The Director (`D`, or `--director`) is the presentation preset: it enables
auto-cycle, zen morphing, camera drift, and the soundtrack together. It is
remembered in session metadata, and the HUD labels the active presentation so
an unattended terminal remains legible.

`E` opens the Evolution Lab in classic single-world mode. It derives a small
tournament of seeds from the current seed, replays current pins into every
candidate, scores the complete quality vector, and restores the winning map.
The equivalent headless command is `--evolve 4`; it prints ranked scores and
leaves the winner active for `--save` or `--report`.

Fourteen field worlds — galaxy, geode, stained, solar, storm, glacier, koi, waves,
mondrian, matrix, tide, marble, cinder and origami —
seed their domains from bilinear value noise on a coarse lattice rather than
letting a smoothed band field random-walk. Broad forms (nebula clouds, crystal
veins, whole panes of glass) come from that prior; detail and every hard
constraint still come from WFC. The lattice divides the world exactly so
toroidal wraps stay seamless.

The network worlds have deterministic macro guidance before local WFC detail:
streets uses an arterial grid, neurons use soma/branch rays, mycelium uses
spore tendrils, delta uses a source-to-mouth channel field, and rail lays
parallel trunk roads with ladder crossovers. These are soft
priors, so hard compatibility and propagation still decide the final map.

Fullscreen layout is available at launch with `--fullscreen`, or interactively
with `F`. It uses the terminal's current columns and rows, reserves the final
row for the HUD, and recomputes the grid after `SIGWINCH` resizes. Without it,
explicit `--w/--h` dimensions remain stable for repeatable compositions; the
HUD shows the active grid and `FILL` when viewport fitting is enabled.

Solve cost used to scale with the size of a world's tileset, because the
lowest-entropy scan recomputed weight entropy from scratch for every
undecided cell on every step. It is now cached against the domain mask it was
computed from, which cut the slowest world from 40ms to 4.1ms for a 48x30
grid without changing a single generated map.

`--solver thermo` works with `--infinite` too: the world regrows, and the
worker is re-initialised against the new one.

The thermo sidecar now stays warm after a successful map. The next map sends a
fresh `init` frame through the existing JSONL process, preserving imports and
learner state instead of starting another Python child. The C bridge still owns
hard constraints and kills the worker during shutdown or fallback.

Headless runs are intentionally bounded: `--twin`, `--quad`, and
`--infinite` require an interactive terminal. Numeric options are validated
and rejected with exit code 2 when malformed or out of range; `--seed 0` is a
valid deterministic seed. Image exports are capped at 64 million pixels and
return a nonzero exit status if the destination cannot be written.

**Zen mode** (`n`, or `--zen`): when a world finishes it lingers as a ghost
while the next collapse seeds itself on top — the frontier visibly re-weaves
the old world into the new one, scattering away cell by cell with a slow
radial sweep, while the whole field drifts like a slow orbit. No hard
restarts, ever. The ghost fade self-paces to the collapse time. Combine
with `c` (auto-cycle) for an endless morphing slideshow. The preference is
remembered in `~/.wfcrc`.

**Zen GIF loops**: `--gif out.gif --zen` (or `g` then watch, then `q`)
records *across* the morphs and writes one seamless loop when you quit —
the dissolve itself is in the gif.

Every world has its own key and family, listed by `--modes`. The drone, the
mode stinger and the click blip are all synthesized from those two fields, so
a new world arrives with music of its own rather than borrowing another's.
Field worlds open out on a major shape, connector lattices move in fourths and
fifths, carved worlds sit in a descending minor.

Environmental memory: `~/.wfcrc` remembers mode/theme/speed/density/audio/CRT.
It is written through a private temporary file and atomic replacement, so an
interrupted exit cannot leave a half-configured file or follow a config
symlink. Synthesized WAV caches and clipboard PNGs use the same publication
path. The test suite points `HOME` at a scratch directory, so running it never
reads or rewrites your settings.

## The thermodynamic solver

`--solver thermo` (or `T` live) re-runs the *same* WFC problem as a
pairwise energy-based model:

- cells become `CategoricalNode`s, the cdir compatibility table becomes a
  pairwise `CategoricalEBMFactor` energy (+1 compatible, −5 violating),
  tile weights become per-cell unary style preferences,
- block Gibbs with checkerboard coloring runs under an inverse-temperature
  sweep (`beta` 0.2 → 8), many chains in parallel (`vmap` + `lax.scan`),
  and the first fully-valid state wins — the classic solver's retry loop
  becomes hot re-anneals at fresh keys,
- `thermo=ising` reports the **Z1 p-bit budget**: the domain-wall
  thermometer compile of the same model — `cells × (K−1)` spins for an
  unconstrained grid, or the sum of `(allowed states − 1)` — that a
  Thermodynamic Sampling Unit would run natively.

The sidecar is a long-lived JSONL worker: C sends `init`, bounded `sample`
rounds, and measured `feedback`; the worker returns `ready`, `stats`,
incremental `proposal` patches, and `learn` updates. A patch is a small
connected group of cells rather than a single one — placing one cell per round
meant the sidecar could only express a preference about a lone tile, never
about the junction or run where the structure lives. It extends outward from
its seed cell only while the draw stays confident, up to four cells, and C
applies and rolls back the whole patch as a unit. On streets at 30x16 that
raised quality from 0.9732 to 0.9778 while cutting round-trips by 18%. C transactionally applies
each patch through the authoritative propagator and rolls it back on a
contradiction.

A legal patch still has to earn its place. Each round C keeps a **counterfactual
guard**: after the proposal propagates cleanly it re-runs the same cells with
the classic weighted heuristic and scores both states on the mode's quality
profile. The sidecar's assignment survives only if it ties or wins; otherwise
the classic result is kept and the round is reported as `displaced` (visible in
the observatory and in `--report`). Ties go to the sidecar so the learner keeps
receiving signal, and the baseline draw runs on a derived rng stream so the run
stays bit-reproducible. Without the guard, legal-but-bland proposals displaced
better classic picks and `--solver thermo` finished *below* `--solver classic`
on most network worlds.

The guard's verdict is also the learning signal. C reports the *margin* — how
far the sidecar's own result landed above or below the classic tiles — along
with the metrics of the sidecar's proposal rather than whichever result was
kept, so the learner sees the consequence of its own move.

Each feedback frame carries the complete mode-aware quality
vector, a weighted metric delta, and the active per-tile quality prior; the
learner records bounded metric and objective history in addition to tile,
compatible-pair, and boundary-context preferences. A context preference acts
through how much each tile puts down — a crossing against a dead end, a crest
against a trough — which C reads off the tile edges and ships in the init
frame, since the compatibility masks the worker receives cannot tell those
apart. Everything is bounded,
fingerprinted per mode, and atomically persisted in `~/.wfc-thermo` (or
`--thermo-profile DIR`). `--no-learn` keeps a run ephemeral. `--learned` goes the other way: the
classic solver reads the profile the worker wrote and applies its tile
preferences to its own weighted pick, in the same log space the worker scores
in — so a world you have been solving keeps getting better with no Python
running at all. Over 40 training runs on streets and 40 unseen evaluation
seeds it lifted classic quality from 0.9577 to 0.9706, better on 40 of 40.
It applies all three learned tables — tile, context and compatible-pair
preferences — in the same log space the worker scores in.
A profile whose tile count does not match the active tileset is ignored. Over 30 runs on streets at 24x14, learning
takes the displacement rate from 25.2% to 24.3% and quality from 0.9720 to
0.9729, against a flat 26.5% / 0.969 for the `--no-learn` control. The worker
validates dimensions, masks, domains, objectives, metrics, and sampling budgets
before sampling; malformed requests emit a structured `fatal` line and the C
parent falls back to the classic solver.

Headless runs block on the worker's pipe rather than polling on a fixed
sleep, so a solve costs what the sampler actually costs: a 10x8 network world
finishes in roughly 330 ms instead of the 3 s the old poll interval spent
waiting on a child that had already answered. Interactive runs still wake on a
timer, because they have frames to draw between rounds.

CLI output paths are bounded and validated before a solve starts; empty or
overlong paths fail with exit code 2 instead of being silently truncated.
PNG, BMP, GIF, gallery, collage, and JSON report artifacts are staged beside
their destination and atomically published, so interrupted writes cannot leave
half an artifact (or accidentally overwrite a symlink target).

THRML/JAX is optional. `--solver thermo` uses the dependency-free bounded
worker and remains usable without a Python package install. To request the
accelerated sampler, install `thrml` and `jax` (see [thrml docs](https://docs.thrml.ai))
and select `--solver thermo-accelerated`:

```sh
WFC_PYTHON=/path/to/venv/bin/python ./wfc --solver thermo-accelerated
```

When launched from the repository, the binary automatically prefers
`.venv-thermo/bin/python`; `--report` records `thrml-jax` when the annealer ran
and `classic-fallback` when the runtime or a problem-specific anneal failed.
The fallback remains a valid bounded solve, and the worker handshake exposes
the requested and actual sampler separately.

The current reproducible optional environment is captured in
`requirements-thermo.lock`; `make thermo-env` creates `.venv-thermo` and
installs it. `make doctor` reports whether the accelerated backend is available,
which graphics capability was detected, and which audio player can be used.
The default package-free path is called `python-bounded` in reports, while the
classic solver reports `classic`.

If the worker itself cannot launch or returns a fatal protocol error, the
solver notes "thermo failed" and falls back to classic automatically. If it
keeps producing proposals without changing the authoritative C grid, a
progress watchdog notes "thermo stalled" and takes the same fallback. The
project still builds with zero dependencies.

## The raymarcher

`r` toggles a live ray-marched view of the solved grid: the collapsed map
becomes a heightfield with soft shadows, ambient occlusion, fresnel,
horizon fog, and a sun-disk — rendered per-dot into braille at ~26fps.
Albedo comes from the active mode's palette (ray-traced fires, nebulae, seas).

## Benchmark lab

`make quality-benchmark` runs a bounded comparison across streets, neurons,
mycelium, delta, and rail using classic, thermo-ephemeral (`--no-learn`),
thermo-learned (isolated temporary profile), and thermo-accelerated paths. It prints solve success,
weighted quality, and milliseconds, followed by one JSON line suitable for
automation. For a deeper local experiment, run
`python3 tests/quality_benchmark.py --binary ./wfc --trials 2 --w 8 --h 6`.
The final JSON includes per-solver median and p95 milliseconds plus median
quality, so repeated runs can be compared without treating one timing sample
as a promise.
`make perf-check` runs the same benchmark against the checked-in
`tests/performance_budget.json`: every case must solve, quality must stay above
its floor, and p95 latency must stay below its SLO. To keep a local trend
artifact and compare a later run, use `--save-current FILE` and then
`--baseline FILE`; the gate allows a bounded latency increase and quality drop.
`--gallery FILE.html` now emits filterable cards with mode, focus, quality, seed,
annotations, hotspot metadata, and replay links. Select cards and use
“compare selected” to see the quality range and delta before opening a
`wfc://mode/seed` replay link.

For headless experiments, `--compare SEED` solves a second deterministic seed
at the same dimensions, restores the primary map, and prints its quality delta;
the primary `--save` and `--report` artifacts remain authoritative.

## Test discipline

`make check-fast` is the local edit loop: independent-module contracts,
pedantic builds, focused Python suites, and CLI/documentation regressions.
`make check-full` adds all 37 modes, bridge and learner suites, the quality
benchmark, pty-driven TUI tests, graphics/audio host-boundary smoke tests,
ASan/UBSan coverage, the 222-combo sanitizer sweep, deterministic fuzz, a
larger benchmark, and the environment doctor. `make check` remains an alias for
the full gate.

- 37/37 registered modes solve at the fixed gate size; seeded/toggle variants
  are exercised by the deterministic sweep and fuzz targets
- AddressSanitizer + UBSan clean on solver, exports, all interactive paths
  (`make asan`, then `./wfc_asan --mode <m> --once --save out.png`; pty via
  `script -q /dev/null ./wfc_asan ...` for the interactive paths)
- Zero warnings under `-Wall -Wextra -Wpedantic -Wshadow` (`make strict`)
- Dirty-diff rendering: only changed cells repaint, frames are
  synchronized-output wrapped
- `--bench` prints a per-mode performance table; the slowest world solves a
  48x30 grid in about 4.5ms
- Headless exports are reproducible: the render clock freezes at a
  seed-derived phase, so the same seed always saves the same image
- `make quality-benchmark` compares quality-directed solver paths
- `make perf-check` enforces the benchmark quality/latency SLO budget
- `python3 tests/performance_gate.py --baseline previous.json --save-current current.json`
  reports relative p95/quality regressions for a local trend
- `make sweep` runs every mode against every render toggle under ASan+UBSan
- `make interactive-check` drives the live TUI through a pty: picker, keys,
  escape sequences, help, palette, sessions, quit
- `make interactive-asan-check` repeats those pty paths under ASan
- `make thermo-check` drives the sidecar protocol across every registry mode
- `make fuzz` replays the same 50 ASan cases from its printed seed
- `make graphics-smoke` verifies a real inline-image frame through a pty
- `make audio-smoke` verifies WAV generation and the configured player boundary
- `make doctor` prints machine-readable capability information with `--json`
- `make visual-regression` checks deterministic 8x6 render hashes for every mode
- `make macos-bundle` builds `dist/WFC.app` with the `wfc://` URL scheme and
  `WFC.command` launcher; `make macos-tarball` packages it
- `make check-fast` is suitable for every edit; `make check-full` is the release gate

~9,000 lines of C, ~1,600 lines of Python. `make` builds the application; the
direct equivalent is `cc -O2 -std=c11 -o wfc wfc.c wfc_artifact.c wfc_commands.c wfc_core.c wfc_mode.c wfc_platform.c wfc_quality.c wfc_session.c wfc_solver.c -lz`.

The world/render/export/UI header parts are still included in one application
translation unit for now, preserving their existing compiler-order contracts.
The stable seams around that core are independently compiled: artifact
publication, command matching, session storage, mode identity and registry
validation, platform I/O, quality scoring, generic propagation, and domain
primitives each have a narrow dependency-free test surface.

| part           | what lives there                                        |
|----------------|---------------------------------------------------------|
| `wfc_core.c/.h`| checked domain masks and shared solver invariants        |
| `wfc_mode.c/.h`| typed mode IDs, names, and registry identity contract   |
| `wfc_platform.c/.h`| clock, sleep, and input seams for tests/hosts        |
| `wfc_quality.c/.h`| quality profiles, clamps, and weighted scoring       |
| `wfc_solver.c/.h`| generic compatibility propagation                      |
| `wfc_artifact.c/.h`| atomic destination publication and temp cleanup       |
| `wfc_commands.c/.h`| command palette catalog and filtering                  |
| `wfc_session.c/.h`| snapshot scan, metadata, favorite, rename, delete     |
| `wfc.c`        | includes, the part list, argument parsing, `main`        |
| `wfc_world.h`  | mode registry, rng, tiles, solver, rivers, quality       |
| `wfc_render.h` | palettes, framebuffer, every world's render, raymarcher  |
| `wfc_export.h` | image sampling, PNG/BMP, gallery, GIF, inline graphics   |
| `wfc_audio.h`  | the procedural synth: stingers, blips, ambient drones    |
| `wfc_thermo.h` | sidecar protocol, counterfactual guard, learned profiles |
| `wfc_ui.h`     | time travel, crawler, keys, picker, observatory          |

The header parts are still included in their compiler order, while the eight
small `.c` modules above compile independently and have no terminal/render
dependencies.
