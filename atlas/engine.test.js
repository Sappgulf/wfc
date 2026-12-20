const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("./engine.js");

const p = (x, y) => ({ x, y });

test("coordinate generation is order-independent and locks survive seed changes", () => {
  const world = A.newProject(17);
  const negative = A.cellAt(world, -25, -10);
  A.cellAt(world, 300, -503);
  assert.deepEqual(A.cellAt(world, -25, -10), negative);
  const saved = A.pinChunk(world, -2, -1);
  const next = A.reroute(world, 901).project;
  assert.equal(A.cellAt(next, -25, -10).ground, saved[14 * 24 + 23]);
  A.paint(next, -25, -10, 0, "pin", 4, 1);
  assert.equal(A.cellAt(next, -25, -10).ground, 4);
});

test("ordered waypoints route around masks and across non-surface edges", () => {
  const world = A.newProject();
  A.paint(world, 2, 0, 0, "block", 0, 1);
  const options = { kind: "rail", level: "bridge" };
  const route = A.planRoute(world, [p(0, 0), p(4, 0), p(4, 3)], options);
  assert.ok(route.ok);
  assert.ok(route.path.some(q => A.same(q, p(4, 0))));
  assert.ok(!route.path.some(q => A.same(q, p(2, 0))));
  world.routes.push({ ...options, ...route, points: [p(0, 0), p(4, 0), p(4, 3)] });
  assert.equal(A.reroute(world, 7).errors.length, 0);
  const tiled = A.tiled(world, 0, 0);
  assert.equal(tiled.layers[0].data.length, 24 ** 2);
  assert.equal(tiled.layers[2].objects.at(-1).properties[0].value, "bridge");
});

test("repair distinguishes water elevation from forbidden endpoint masks", () => {
  const world = A.newProject();
  A.paint(world, 0, 0, 0, "pin", 0, 1);
  const points = [p(0, 0), p(2, 0)];
  const options = { kind: "rail", level: "surface" };
  assert.equal(A.planRoute(world, points, options).ok, false);
  assert.equal(A.repairOptions(world, points, options).bridge.ok, true);
  A.paint(world, 0, 0, 0, "reserve", 0, 1);
  const repairs = A.repairOptions(world, points, options);
  assert.equal(repairs.bridge.ok, false);
  assert.deepEqual(repairs.changes, [p(0, 0)]);
});

test("hex uses axial neighbors and directed mask preference", () => {
  const world = A.newProject();
  world.grid = "hex";
  const route = A.planRoute(world, [p(4, 4), p(5, 3)], { level: "tunnel" });
  assert.deepEqual(route.path, [p(4, 4), p(5, 3)]);
  world.routes.push({ ...route, kind: "rail", level: "tunnel", points: [p(4, 4), p(5, 3)] });
  const map = A.tiled(world, 0, 0);
  assert.equal(map.orientation, "hexagonal");
  assert.deepEqual(map.layers[2].objects.at(-1).polyline, [p(0, 0), p(8, -12)]);
  A.paint(world, 1, 1, 2, "gradient", 0, .9);
  assert.ok(world.masks["1,1"].bias > world.masks["3,1"].bias);
});

test("guided route preview prefers the surface, uses a bridge for water and respects masks", () => {
  const world = A.newProject();
  const from = { x: 0, y: 0 }, to = { x: 1, y: 0 };
  A.paint(world, 0, 0, 0, "pin", 2, 1);
  A.paint(world, 1, 0, 0, "pin", 2, 1);
  assert.equal(A.previewTrainRoute(world, [from, to]).level, "surface");
  A.paint(world, 0, 0, 0, "pin", 0, 1);
  const bridge = A.previewTrainRoute(world, [from, to]);
  assert.equal(bridge.level, "bridge");
  assert.equal(bridge.kind, "rail");
  assert.deepEqual(bridge.path, [from, to]);
  A.paint(world, 0, 0, 0, "block", 0, 1);
  const blocked = A.previewTrainRoute(world, [from, to]);
  assert.equal(blocked.ok, false);
  assert.equal(world.routes.length, 0);
});

test("rules produce deterministic collapse and diagnose impossible connectors", () => {
  const pack = A.defaultPack("square");
  const first = A.solvePack(pack, 18, 8);
  assert.equal(first.failure, null);
  assert.equal(first.domains.length, 64);
  assert.ok(first.events.some(e => e.type === "collapse"));
  assert.deepEqual(first, A.solvePack(pack, 18, 8));
  pack.tiles = [{ ...pack.tiles[0], edges: ["east", "soil", "west", "soil"] }];
  const fail = A.solvePack(pack, 18, 8);
  assert.ok(fail.failure);
  assert.notEqual(fail.failure.source, fail.failure.cell);
});

test("image training carries neighbor evidence, weights, neighborhoods and symmetry", () => {
  const colors = ["#223344", "#effeef", "#223344", "#effeef"];
  const pack = A.learnImage(colors, 2, 2, "square", false);
  assert.equal(pack.tiles.length, 2);
  assert.deepEqual(pack.adjacency[0][0], [1]);
  assert.deepEqual(pack.adjacency[0][1], [0]);
  const rotated = A.learnImage(colors, 2, 2, "hex", true, 3);
  assert.equal(rotated.tiles[0].pattern.length, 9);
  assert.equal(rotated.adjacency[0].length, 6);
  assert.equal(A.solvePack(rotated, 30, 6).failure, null);
  const tile = { ...pack.tiles[0], pixels: Array(64).fill(null) };
  tile.pixels[0] = "#abcdef";
  assert.equal(A.rotateTile(tile).pixels[7], "#abcdef");
});

test("signals reserve rail cells by level while water loops along channels", () => {
  const routes = [
    { kind: "rail", level: "surface", path: [p(-1, 0), p(0, 0), p(1, 0)] },
    { kind: "rail", level: "surface", path: [p(0, -1), p(0, 0), p(0, 1)] },
    { kind: "rail", level: "bridge", path: [p(0, -1), p(0, 0), p(0, 1)] },
    { kind: "water", level: "surface", path: [p(0, 0), p(0, 1)] }
  ];
  const sim = A.simulation(routes);
  A.simulate(sim, routes);
  assert.deepEqual(sim.vehicles.map(v => v.index), [1, 0, 1, 1]);
  assert.equal(sim.vehicles[1].signal, "hold");
  A.simulate(sim, routes);
  assert.deepEqual(sim.vehicles.map(v => v.index), [2, 1, 2, 0]);
});

test("shot easing interpolates camera and audio, then cuts at the keyframe", () => {
  const a = { time: 0, x: 0, y: 4, zoom: 1, volume: 0, light: "day" };
  const b = { ...a, time: 4, x: 16, y: 0, zoom: 3, volume: .8, ease: "smooth" };
  const eased = A.shotAt([b, a], 1);
  assert.equal(eased.x, 2.5);
  assert.equal(eased.volume, .125);
  assert.equal(A.shotAt([a, { ...b, ease: "cut" }], 3.99).x, 0);
  assert.equal(A.shotAt([a, b], 4).x, 16);
  const frames = [{ ...a, track: "camera" }, { ...b, track: "camera" },
    { ...a, track: "audio", volume: .2 }, { ...b, track: "audio", volume: .6 }];
  assert.equal(A.shotAt(frames, 2).x, 8);
  assert.equal(A.shotAt(frames, 2).volume, .4);
});

test("seed ranking is reproducible and rejects broken routes", () => {
  const world = A.newProject();
  const first = A.batch(world, 8, 0, 0);
  assert.equal(first.length, 8);
  assert.deepEqual(first, A.batch(world, 8, 0, 0));
  A.paint(world, 0, 0, 0, "block", 0, 1);
  world.routes.push({ kind: "rail", level: "bridge", points: [p(0, 0), p(1, 0)] });
  assert.deepEqual(A.batch(world, 8, 0, 0), []);
});

test("invalid project data and references are rejected before opening", () => {
  assert.equal(A.validateProject(A.newProject()).seed, 4242);
  assert.throws(() => A.validateProject({ ...A.newProject(), masks: { "0,0": { tile: 55 } } }));
  assert.throws(() => A.validateProject({ ...A.newProject(), version: 2 }));
  const ref = { format: "wfc-atlas-source", mode: "rail", version: 1,
    seed: "18446744073709551615", width: 1, height: 1, cells: [[0, "#ffffff", 0]] };
  assert.equal(A.validateSource(ref), ref);
  assert.throws(() => A.validateSource({ ...ref, cells: [] }));
});
