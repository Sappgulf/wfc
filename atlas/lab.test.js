const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("./engine");
const N = require("./network");
const V = require("./volume");
const L = require("./lab");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const p = (x, y) => ({ x, y });
const goal = (redundant = true) => ({ kind: "rail", level: "bridge", redundant,
  stations: [p(0, 0), p(4, 0), p(4, 4)] });
function network(project = A.newProject()) {
  const requirement = goal();
  const result = N.solve(project, requirement);
  assert.ok(result.ok);
  return { ...project, goal: requirement, routes: result.routes };
}

test("whole-network goals require connectivity after any single rail edge fails", () => {
  const project = network();
  assert.equal(N.verify(project.routes, project.goal).ok, true);
  assert.equal(N.verify(project.routes.filter((_, i) => i % 2 === 0), project.goal).ok, false);
  const splitLevels = project.routes.map((r, i) => ({ ...r, level: i % 2 === 0 ? "bridge" : "tunnel" }));
  assert.equal(N.verify(splitLevels, project.goal).ok, false);
  const rerolled = N.regenerate(project, 7);
  assert.equal(rerolled.errors.length, 0);
  assert.ok(N.verify(rerolled.project.routes, project.goal).ok);
  const blocked = { ...project, masks: { "0,0": { block: true } } };
  assert.equal(N.solve(blocked, project.goal).ok, false);
});

test("services follow route identity through edits and drop removed trips", () => {
  const world = network();
  const s = { route: 1, start: 0, interval: 20, capacity: 40 };
  world.services = [s];
  const routes = [world.routes[1], world.routes[0], ...world.routes.slice(2)];
  assert.equal(N.rebindServices({ ...world, routes }, world.routes).services[0].route, 0);
  assert.equal(N.rebindServices({ ...world, routes: [world.routes[0]] }, world.routes).services.length, 0);
});

test("disruption repairs only affected manual routes and does not mutate the original", () => {
  const world = A.newProject();
  world.routes = [[p(0, 0), p(4, 0)], [p(0, 7), p(4, 7)]].map(points =>
    ({ kind: "rail", level: "bridge", points, ...A.planRoute(world, points, { level: "bridge" }) }));
  const result = N.disruption(world, "closure", p(2, 0), 0);
  assert.equal(result.ok, true);
  assert.deepEqual(result.affected, [0]);
  assert.equal(result.project.routes[1], world.routes[1]);
  assert.equal(result.project.routes[0].path.some(cell => A.same(cell, p(2, 0))), false);
  assert.deepEqual(world.masks, {});
});

test("time and edge reservations prevent head-on rail collisions", () => {
  const route = { kind: "rail", level: "surface", path: [p(0, 0), p(1, 0), p(2, 0)] };
  const timetable = N.timetable([route], [
    { route: 0, start: 0, interval: 9, capacity: 60, priority: 1 },
    { route: 0, start: 0, interval: 9, capacity: 20, priority: 0, reverse: true }
  ], 9);
  assert.equal(timetable.complete, 2);
  assert.equal(timetable.capacity, 80);
  assert.ok(timetable.trips[1].depart >= 3);
  for (let tick = 0; tick < timetable.stop; tick++) {
    const points = N.positions(timetable, tick);
    assert.equal(new Set(points.map(p => A.key(p.x, p.y))).size, points.length);
  }
});

test("hierarchy, sketches, and GeoJSON make reproducible editable constraints", () => {
  const project = A.newProject(33);
  const base = A.cellAt(project, 13, 10);
  A.paint(project, 13, 10, 0, "sketch-coast", 0, 1);
  assert.equal(A.cellAt(project, 13, 10).ground, 1);
  assert.deepEqual(A.cellAt({ ...project, hierarchy: true }, 13, 10).mask, project.masks["13,10"]);
  assert.equal(base.x, 13);
  const sample = { type: "FeatureCollection", features: [
    { type: "Feature", properties: { natural: "water" }, geometry: {
      type: "Polygon", coordinates: [[[0,0],[1,0],[1,1],[0,1],[0,0]]] } },
    { type: "Feature", geometry: { type: "Point", coordinates: [.5,.5] } }
  ] };
  const result = L.geography(project, sample, 24, 24);
  assert.equal(result.project.masks["35,35"].tile, 0);
  assert.deepEqual(result.project.waypoints, [p(35, 35)]);
  assert.equal(A.validateProject(result.project), result.project);
  assert.equal(project.waypoints.length, 0);
});

test("six-face solver builds and exports supported 3D structures", () => {
  for (const mode of ["station", "bridge", "tower", "cave"]) {
    const v = V.solve(A.newProject(), { mode, depth: 4 });
    assert.ok(v.ok, mode + ": " + v.reason);
    assert.ok(v.tiles.some(id => V.TILES[id].solid));
    const { width, height, depth } = v;
    for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const tile = V.TILES[v.tiles[(z * height + y) * width + x]];
      V.DELTA.forEach(([dx, dy, dz], dir) => {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        if (nx < 0 || ny < 0 || nz < 0 || nx >= width || ny >= height || nz >= depth) return;
        const neighbor = V.TILES[v.tiles[(nz * height + ny) * width + nx]];
        assert.ok(V.compatible(tile, neighbor, dir));
      });
    }
    const output = V.geometry(v);
    assert.match(output.mesh, /\nf \d+ \d+ \d+ \d+/);
    assert.match(output.collision, /\no collision_/);
  }
});

test("pipeline rejects cycles, caches stages, and invalidates downstream masks", () => {
  const project = A.newProject(), recipe = L.defaultRecipe(), cache = new Map();
  const first = L.pipeline(project, recipe, p(0, 0), cache);
  assert.equal(first.reports.tiled.layers[0].data.length, A.SIZE ** 2);
  first.map.masks["0,0"] = { tile: 4 };
  assert.equal(L.pipeline(project, recipe, p(0, 0), cache).map.masks["0,0"], undefined);
  assert.ok(L.pipeline(project, recipe, p(0, 0), cache).trace.every(n => n.cached));
  A.paint(project, 1, 2, 0, "pin", 4, 1);
  const second = L.pipeline(project, recipe, p(0, 0), cache);
  assert.equal(second.trace[0].cached, true);
  assert.equal(second.trace[1].cached, false);
  assert.equal(second.reports.tiled.layers[0].data[49], 5);
  const cyclic = { version: 1, output: "a", nodes: [
    { id: "a", type: "solve", inputs: ["b"] }, { id: "b", type: "constraints", inputs: ["a"] }
  ] };
  assert.throws(() => L.pipeline(project, cyclic), /cycle/);
});

test("branch merges retain independent edits and report conflicts without changing either side", () => {
  const base = A.newProject(), ours = A.copy(base), theirs = A.copy(base);
  A.paint(ours, 1, 2, 0, "pin", 4, 1);
  A.paint(theirs, 2, 2, 0, "block", 0, 1);
  const ready = L.merge(base, ours, theirs);
  assert.deepEqual(ready.conflicts, []);
  assert.equal(Object.keys(ready.project.masks).length, 2);
  A.paint(theirs, 1, 2, 0, "pin", 2, 1);
  assert.deepEqual(L.merge(base, ours, theirs).conflicts, ["masks.1,2"]);
  const resolved = L.merge(base, ours, theirs, { "masks.1,2": "theirs" });
  assert.deepEqual(resolved.conflicts, []);
  assert.equal(resolved.project.masks["1,2"].tile, 2);
  assert.equal(ours.masks["1,2"].tile, 4);
});

test("scenarios are validated and both benchmark strategies record comparable outcomes", () => {
  const world = network();
  assert.ok(L.scenario(world, "dispatch", 0, 0).ok);
  const dungeon = L.scenario(world, "dungeon", 0, 0);
  assert.ok(dungeon.ok);
  assert.notEqual(dungeon.start, dungeon.exit);
  assert.ok(dungeon.floors.includes(dungeon.exit));
  const trade = L.candidates(world, 5, 0, 0);
  assert.ok(trade.length > 0);
  const report = L.benchmark(world, goal().stations, { level: "bridge" });
  assert.equal(report.length, 2);
  report.forEach(result => assert.equal(result.trials, result.solved));
});

test("saved Atlas projects preserve exact browser engine results through the terminal", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "wfc-shared-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "shared world.atlas");
  const run = spawnSync(process.execPath, [path.join(__dirname, "cli.js"),
    "--command", "waypoint 0 0 4 0 4 4", "--command", "solve rail bridge double",
    "--command", 'save "' + filename + '"'], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const world = A.validateProject(JSON.parse(fs.readFileSync(filename)));
  assert.deepEqual(world.routes, network(A.newProject()).routes);
  const open = spawnSync(process.execPath, [path.join(__dirname, "cli.js"), filename,
    "--command", "stats"], { encoding: "utf8" });
  assert.equal(JSON.parse(open.stdout).goal, "verified");
});

test("invalid saved edges, unsupported geometry and malformed image patterns fail validation", () => {
  const world = network();
  world.routes[0].path[1] = { x: 900, y: 900 };
  assert.throws(() => A.validateProject(world), /invalid route/);
  const pack = A.defaultPack("square");
  pack.tiles[0].pattern = "not an array";
  assert.throws(() => A.validatePack(pack));
  assert.throws(() => V.solve(A.newProject(), { width: 2147483647 }), /volume/);
  const a = A.hash(1, 2, 3), b = A.hash(4294967297, 2, 3);
  assert.notEqual(a, b);
});

test("last train is a genuine deadline and flood, and uses the current seed", () => {
  for (const seed of [0, 4242, 27183, 999999]) {
    const closed = L.lastTrain(seed), detour = L.lastTrain(seed, "detour"), bridge = L.lastTrain(seed, "bridge");
    assert.equal(closed.world.seed, seed);
    assert.equal(closed.passengers, 0);
    assert.equal(bridge.wet, 4);
    assert.equal(bridge.passengers, 40);
    assert.equal(bridge.schedule.trips[0].arrival, 14);
    assert.equal(detour.wet, 0);
    assert.equal(detour.passengers, 0);
    assert.equal(detour.schedule.missed, 1);
    A.validateProject(bridge.world); A.validateProject(detour.world);
  }
});

test("a decision fork preserves the earlier choices and the original solver result", () => {
  const pack = A.defaultPack("hex"), base = A.solvePack(pack, 27183, 6);
  const hash = JSON.stringify(base), e = base.events[6], tile = e.options.find(t => t !== e.selected);
  const fork = A.solvePack(pack, 27183, 6, { prefix: base.events.slice(0, 6), cell: e.cell, tile });
  assert.equal(fork.failure, null); assert.deepEqual(fork.domains[e.cell], [tile]);
  assert.equal(JSON.stringify(base), hash);
  for (const event of base.events.slice(0,6)) assert.deepEqual(fork.domains[event.cell], [event.selected]);
});
