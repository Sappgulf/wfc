const AtlasLab = ((A, N, V) => {
  "use strict";

  function sameValue(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" ||
        Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
  }
  const draftOf = project => A.copy(project);
  const capCoords = p => Number.isInteger(p.x) && Number.isInteger(p.y) &&
    Math.abs(p.x) <= 10000 && Math.abs(p.y) <= 10000;
  const between = (a, b) => {
    const result = [];
    let { x, y } = a;
    const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y), sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      result.push({ x, y });
      if (x === b.x && y === b.y) return result;
      const change = err * 2;
      if (change >= dy) { err += dy; x += sx; }
      if (change <= dx) { err += dx; y += sy; }
    }
  };

  function merge(base, ours, theirs, decisions = {}) {
    const conflicts = [];
    const result = draftOf(ours);
    function resolve(path, a, b, c) {
      if (sameValue(b, c) || sameValue(c, a)) return b;
      if (sameValue(b, a)) return c;
      if (decisions[path] === "ours") return b;
      if (decisions[path] === "theirs") return c;
      conflicts.push(path);
      return b;
    }
    for (const collection of ["masks", "chunks"]) {
      const ids = new Set([base, ours, theirs].flatMap(w => Object.keys(w[collection])));
      for (const id of ids) {
        const value = resolve(collection + "." + id, base[collection][id], ours[collection][id], theirs[collection][id]);
        if (value === undefined) delete result[collection][id];
        else result[collection][id] = A.copy(value);
      }
    }
    const keyedRoutes = world => {
      const seen = new Map();
      return new Map(world.routes.map(route => {
        const signature = JSON.stringify([route.kind, route.points]);
        const serial = (seen.get(signature) || 0) + 1;
        seen.set(signature, serial);
        return [route.id || signature + ":" + serial, route];
      }));
    };
    const [baseRoutes, myRoutes, theirRoutes] = [base, ours, theirs].map(keyedRoutes);
    const ids = new Set([...baseRoutes.keys(), ...myRoutes.keys(), ...theirRoutes.keys()]);
    result.routes = [...ids].flatMap(id => {
      const value = resolve("routes." + id, baseRoutes.get(id), myRoutes.get(id), theirRoutes.get(id));
      return value === undefined ? [] : [A.copy(value)];
    });
    for (const field of ["seed", "grid", "density", "shots", "pack", "goal", "waypoints",
      "services", "recipe", "hierarchy", "duration", "source"]) {
      const value = resolve(field, base[field], ours[field], theirs[field]);
      if (value === undefined) delete result[field]; else result[field] = A.copy(value);
    }
    const previous = sameValue(result.services, ours.services) ? ours : theirs;
    const merged = N.rebindServices(result, previous.routes);
    if (!conflicts.length) A.validateProject(merged);
    return { project: merged, conflicts };
  }

  // GeoJSON import is local and bounded. Coordinates are fitted to a 24-cell
  // window while preserving aspect ratio and a longitude correction.
  function geography(project, input, ox, oy) {
    const features = input?.type === "FeatureCollection" ? input.features :
      input?.type === "Feature" ? [input] : [{ geometry: input, properties: {} }];
    if (!Array.isArray(features) || features.length > 256 || !capCoords({ x: ox, y: oy }))
      throw new Error("Choose a GeoJSON file with at most 256 features.");
    const shapes = [], all = [];
    function coordinates(sequence) {
      if (!Array.isArray(sequence) || sequence.length > 4000)
        throw new Error("GeoJSON coordinates are missing or too long.");
      return sequence.map(pair => {
        if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) ||
            Math.abs(pair[0]) > 180 || Math.abs(pair[1]) > 90)
          throw new Error("GeoJSON coordinates must be longitude and latitude.");
        if (all.length >= 25000) throw new Error("The geographic sample exceeds 25,000 points.");
        const a = pair.slice(0, 2); all.push(a); return a;
      });
    }
    for (const f of features) {
      const g = f?.geometry, properties = f?.properties || {};
      const wet = properties.natural === "water" || !!properties.water || !!properties.waterway;
      if (g?.type === "Point") shapes.push({ kind: "station", line: coordinates([g.coordinates]) });
      if (g?.type === "LineString") shapes.push({ kind: wet ? "water" : "street", line: coordinates(g.coordinates) });
      if (g?.type === "MultiLineString" && Array.isArray(g.coordinates))
        for (const line of g.coordinates) shapes.push({ kind: wet ? "water" : "street", line: coordinates(line) });
      if (g?.type === "Polygon" && Array.isArray(g.coordinates))
        shapes.push({ kind: wet ? "water" : "district", rings: g.coordinates.map(coordinates) });
      if (g?.type === "MultiPolygon" && Array.isArray(g.coordinates))
        for (const polygon of g.coordinates) {
          if (!Array.isArray(polygon)) throw new Error("Invalid GeoJSON polygon.");
          shapes.push({ kind: wet ? "water" : "district", rings: polygon.map(coordinates) });
        }
    }
    if (!all.length) throw new Error("No supported points, lines or polygons were found.");
    const west = Math.min(...all.map(p => p[0])), east = Math.max(...all.map(p => p[0]));
    const south = Math.min(...all.map(p => p[1])), north = Math.max(...all.map(p => p[1]));
    const cosine = Math.max(.06, Math.cos((south + north) * Math.PI / 360));
    const scale = 22 / Math.max((east - west) * cosine, north - south, 1e-9);
    const projectPoint = ([lon, lat]) => ({ x: ox + Math.round((lon - west) * cosine * scale),
      y: oy + Math.round((north - lat) * scale) });
    const draft = draftOf(project), painted = new Set();
    function place(p, type) {
      if (!capCoords(p)) return;
      const id = A.key(p.x, p.y), mask = { ...draft.masks[id] };
      if (type === "water") mask.tile = 0;
      if (type === "street") mask.sketch = { kind: "street", strength: 1 };
      if (type === "district") mask.sketch = { kind: "district", strength: .75 };
      draft.masks[id] = mask; painted.add(id);
    }
    const inside = ({ x, y }, ring) => {
      let odd = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i], b = ring[j];
        if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) odd = !odd;
      }
      return odd;
    };
    for (const shape of shapes) {
      if (shape.line) {
        const line = shape.line.map(projectPoint);
        if (shape.kind === "station") {
          if (draft.waypoints.length < 32 && capCoords(line[0]) && !draft.waypoints.some(p => A.same(p, line[0])))
            draft.waypoints.push(line[0]);
        } else {
          if (line.length) place(line[0], shape.kind);
          for (let i = 1; i < line.length; i++)
            between(line[i - 1], line[i]).forEach(p => place(p, shape.kind));
        }
      } else {
        const rings = shape.rings.map(ring => ring.map(projectPoint));
        if (!rings.length) continue;
        for (let y = oy; y <= oy + 22; y++) for (let x = ox; x <= ox + 22; x++) {
          const p = { x, y };
          if (inside(p, rings[0]) && !rings.slice(1).some(ring => inside(p, ring))) place(p, shape.kind);
        }
      }
    }
    A.validateProject(draft);
    return { project: draft, painted: painted.size, shapes: shapes.length };
  }

  function candidates(project, count, ox, oy) {
    const values = [];
    const limit = A.clamp(count | 0, 1, 32);
    for (let i = 0; i < limit; i++) {
      const seed = i ? Math.floor(A.hash(project.seed, i) * 2147483647) : project.seed;
      const draft = N.regenerate(project, seed);
      if (draft.errors.length) continue;
      const routes = draft.project.routes;
      let disturbance = 0, diversity = new Set();
      for (let y = oy; y < oy + A.SIZE; y++) for (let x = ox; x < ox + A.SIZE; x++) {
        const tile = A.cellAt(draft.project, x, y).ground;
        disturbance += Number(tile !== A.cellAt(project, x, y).ground);
        diversity.add(tile);
      }
      const disturbed = new Set(routes.flatMap(route => route.path.filter(p =>
        A.cellAt(draft.project, p.x, p.y).ground >= 3)
        .map(p => A.key(p.x, p.y))));
      const networkCost = routes.reduce((total, route) => total + route.cost, 0);
      const graph = project.goal && N.verify(routes, { ...project.goal, redundant: true });
      const resilience = graph ? project.goal.stations.length - 1 - graph.problems.length : 0;
      values.push({ seed, networkCost, disturbance, diversity: diversity.size,
        protectedTerrain: disturbed.size, resilience });
    }
    const metrics = r => [r.networkCost, r.disturbance, r.protectedTerrain, -r.diversity, -r.resilience];
    return values.filter(a => !values.some(b => a !== b &&
      metrics(b).every((v, i) => v <= metrics(a)[i]) && metrics(b).some((v, i) => v < metrics(a)[i])));
  }

  function scenario(project, kind, ox, oy) {
    if (kind === "dispatch") {
      const services = project.routes.flatMap((route, i) => route.kind === "rail" ?
        [{ route: i, start: i % 4, interval: 20, priority: 1, capacity: 40 }] : []).slice(0, 8);
      const result = N.timetable(project.routes, services, 120);
      return { kind, ok: result.complete > 0, target: result.complete,
        services, reason: result.complete ? null : "Add or generate a rail route first." };
    }
    if (kind === "flood") {
      const route = project.routes.find(r => r.level === "surface" && r.kind !== "water");
      if (!route) return { kind, ok: false, reason: "Add a surface route first." };
      const center = route.path[Math.floor(route.path.length / 2)];
      const event = N.disruption(project, "flood", center, 1);
      return { kind, ok: event.ok && event.affected.length > 0, center, affected: event.affected,
        reason: event.ok ? null : "The selected network has no verified flood repair." };
    }
    if (kind !== "dungeon") throw new Error("Unknown scenario type.");
    const size = 12, center = { x: ox + 5, y: oy + 5 };
    if (project.grid !== "square") return { kind, ok: false, reason: "Dungeon objectives use square cells." };
    const paths = new Map([[A.key(center.x, center.y), new Set()]]);
    const stack = [center];
    while (stack.length) {
      const p = stack.at(-1), id = A.key(p.x, p.y);
      const next = A.SQUARE.map(([dx, dy]) => ({ x: p.x + dx * 2, y: p.y + dy * 2 }))
        .filter(q => q.x > ox && q.y > oy && q.x < ox + size - 1 && q.y < oy + size - 1 &&
          !paths.has(A.key(q.x, q.y)) && !A.cellAt(project, q.x, q.y).mask.block &&
          !A.cellAt(project, (p.x + q.x) / 2, (p.y + q.y) / 2).mask.block)
        .sort((a, b) => A.hash(project.seed, a.x, a.y) - A.hash(project.seed, b.x, b.y))[0];
      if (!next) { stack.pop(); continue; }
      const mid = A.key((p.x + next.x) / 2, (p.y + next.y) / 2), to = A.key(next.x, next.y);
      paths.get(id).add(mid); paths.set(mid, new Set([id, to])); paths.set(to, new Set([mid]));
      stack.push(next);
    }
    const start = A.key(center.x, center.y);
    const solutions = [...paths.keys()].map(id => N.walk(start, id, id => paths.get(id))).filter(Boolean);
    const answer = solutions.reduce((a, b) => a.length < b.length ? b : a, [start]);
    return { kind, ok: answer.length >= 5, start, exit: answer.at(-1), steps: answer.length - 1,
      floors: [...paths].filter(([, adjacent]) => adjacent.size).map(([key]) => key),
      reason: answer.length < 5 ? "Too many protected cells for a playable dungeon." : null };
  }

  const defaultRecipe = () => ({ version: 1, output: "export", nodes: [
    { id: "terrain", type: "terrain", inputs: [] },
    { id: "constraints", type: "constraints", inputs: ["terrain"] },
    { id: "roads", type: "settlements", inputs: ["constraints"] },
    { id: "solve", type: "solve", inputs: ["roads"] },
    { id: "simulation", type: "simulation", inputs: ["solve"] },
    { id: "export", type: "export", inputs: ["simulation"] }
  ] });

  let pipelineRevision = 0;

  function pipeline(project, recipe, origin = { x: 0, y: 0 }, cache = new Map()) {
    const types = ["terrain", "constraints", "settlements", "solve", "simulation", "export", "volume"];
    if (!recipe || recipe.version !== 1 || !Array.isArray(recipe.nodes) ||
        !recipe.nodes.length || recipe.nodes.length > 20 || !capCoords(origin))
      throw new Error("A pipeline needs a version, an output and up to 20 nodes.");
    const nodes = new Map();
    for (const node of recipe.nodes) {
      if (!node || typeof node.id !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/i.test(node.id) ||
          nodes.has(node.id) || !types.includes(node.type) || !Array.isArray(node.inputs) ||
          node.inputs.length > 1 || node.inputs.some(id => typeof id !== "string") ||
          (node.type === "terrain" ? node.inputs.length !== 0 : node.inputs.length !== 1))
        throw new Error("Each node needs a unique ID and a valid stage and input.");
      nodes.set(node.id, node);
    }
    const pending = new Set(), visited = new Set(), execution = [];
    function validate(id) {
      if (visited.has(id)) return;
      const node = nodes.get(id);
      if (!node || pending.has(id)) throw new Error("Pipeline contains a cycle or missing input.");
      pending.add(id); node.inputs.forEach(validate); pending.delete(id);
      visited.add(id); execution.push(node);
    }
    validate(recipe.output);
    for (const id of nodes.keys()) validate(id);
    const outputs = new Map(), trace = [];
    for (const node of execution) {
      const previous = node.inputs.length ? outputs.get(node.inputs[0]) : { reports: {} };
      // Include only the project fields consumed directly by this stage.
      const inputs = {
        terrain: [project.seed, project.grid, project.hierarchy, project.density, project.chunks],
        constraints: [project.masks, project.waypoints],
        settlements: [],
        solve: [project.goal, project.routes],
        simulation: [project.services, project.routes.map(r => [r.id, r.kind, r.level, r.points])],
        export: [],
        volume: []
      }[node.type];
      const key = JSON.stringify([node.type, node.params, origin, previous.revision, inputs]);
      const cached = cache.get(key);
      if (cached) {
        trace.push({ id: node.id, cached: true }); outputs.set(node.id, cached); continue;
      }
      let map = previous.map, reports = { ...previous.reports };
      if (node.type === "terrain") map = { ...A.newProject(project.seed), grid: project.grid,
        hierarchy: project.hierarchy, density: project.density, chunks: A.copy(project.chunks) };
      if (node.type === "constraints") map = { ...map,
        masks: A.copy(project.masks), waypoints: A.copy(project.waypoints) };
      if (node.type === "settlements") map = { ...map,
        routes: [...map.routes, ...A.buildRoads(map, origin.x, origin.y)] };
      if (node.type === "solve") {
        const routes = [...map.routes, ...project.routes.filter(r => !r.goal)];
        const result = N.regenerate({ ...map, routes, goal: project.goal }, map.seed);
        if (result.errors.length) throw new Error("Solve stage failed: " + result.errors[0].result.reason);
        map = result.project;
      }
      if (node.type === "simulation") {
        const timetable = N.rebindServices({ ...map, services: project.services }, project.routes);
        reports.schedule = N.timetable(map.routes, timetable.services || []);
      }
      if (node.type === "export") reports.tiled = A.tiled(map, origin.x, origin.y);
      if (node.type === "volume") reports.volume = V.solve(map, { ...node.params, ox: origin.x, oy: origin.y });
      const output = { map, reports, revision: ++pipelineRevision };
      outputs.set(node.id, output);
      if (cache.size >= 40) cache.delete(cache.keys().next().value);
      cache.set(key, output);
      trace.push({ id: node.id, cached: false });
    }
    const output = outputs.get(recipe.output);
    return { map: A.copy(output.map), reports: A.copy(output.reports), trace };
  }

  function benchmark(project, points, options, now = () => performance.now()) {
    const variants = ["astar", "dijkstra"];
    return variants.map(strategy => {
      let solved = 0, total = 0, visited = 0, peakStates = 0, changes = 0, firstPath;
      for (let trial = 0; trial < 5; trial++) {
        const start = now();
        const result = A.planRoute(project, points, { ...options, strategy, order: trial });
        total += now() - start;
        visited += result.visited || 0;
        peakStates = Math.max(peakStates, result.discovered || 0);
        if (!result.ok) continue;
        solved++;
        const path = new Set(result.path.map(p => A.key(p.x, p.y)));
        if (!firstPath) firstPath = path;
        changes += [...firstPath].filter(id => !path.has(id)).length + [...path].filter(id => !firstPath.has(id)).length;
      }
      return { strategy, solved, trials: 5, meanMs: total / 5,
        meanVisited: visited / 5, peakStates, changedCells: changes };
    });
  }

  // A small authored crossing, solved by the same routing, flood and timetable engines as the studio.
  function lastTrain(seed, choice = null) {
    let world = A.newProject(seed);
    const west = { x: 5, y: 12 }, east = { x: 19, y: 12 };
    for (let y = 5; y <= 19; y++) for (let x = 3; x <= 21; x++)
      world.masks[A.key(x, y)] = { tile: 2 };
    for (const x of [11, 12]) world = N.disruption(world, "flood", { x, y: 12 }, 1).project;
    const points = choice === "detour" ? [west, { x: 12, y: 17 }, east] : [west, east];
    const route = choice && A.planRoute(world, points, { kind: "rail", level: choice === "bridge" ? "bridge" : "surface" });
    const wet = route?.ok ? route.path.filter(p => A.cellAt(world, p.x, p.y).ground === 0).length : 0;
    if (route?.ok && wet <= 4) world.routes.push({ id: "last-train", kind: "rail", level: choice === "bridge" ? "bridge" : "surface", path: route.path, points, cost: route.cost });
    const service = { route: 0, start: 0, interval: 21, priority: 1, capacity: 40 };
    const schedule = N.timetable(world.routes, [service], 21);
    return { world, stations: [west, east], wet, schedule, passengers: schedule.capacity };
  }

  return { lastTrain, merge, geography, candidates, scenario, pipeline, defaultRecipe, benchmark };
})(typeof module === "object" ? require("./engine.js") : Atlas,
  typeof module === "object" ? require("./network.js") : AtlasNetwork,
  typeof module === "object" ? require("./volume.js") : AtlasVolume);
if (typeof module === "object") module.exports = AtlasLab;
