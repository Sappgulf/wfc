// The editor and headless tools use the same deterministic generation functions.
const Atlas = (() => {
  "use strict";

  const SIZE = 24;
  const TERRAIN = ["water", "shore", "grass", "forest", "rock"];
  const PALETTE = ["#163951", "#537676", "#54765b", "#2f5548", "#80776a"];
  const SQUARE = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const HEX = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const key = (x, y) => x + "," + y;
  const coords = id => id.split(",").map(Number);
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const edgeKey = (a, b) => a < b ? a + "|" + b : b + "|" + a;
  const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
  const copy = value => JSON.parse(JSON.stringify(value));

  function hash(seed, x = 0, y = 0) {
    const high = Math.trunc(seed / 4294967296);
    let n = (seed | 0) ^ Math.imul(high, 0x6a09e667) ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
    n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
  }

  function terrain(seed, x, y, density = 0.5) {
    const scale = 9, gx = Math.floor(x / scale), gy = Math.floor(y / scale);
    const smooth = p => p * p * (3 - 2 * p);
    const u = smooth(x / scale - gx), v = smooth(y / scale - gy);
    const top = hash(seed, gx, gy) * (1 - u) + hash(seed, gx + 1, gy) * u;
    const bottom = hash(seed, gx, gy + 1) * (1 - u) + hash(seed, gx + 1, gy + 1) * u;
    const elevation = top * (1 - v) + bottom * v + (hash(seed, x, y) - 0.5) * 0.11;
    if (elevation < 0.26) return 0;
    if (elevation < 0.34) return 1;
    if (elevation > 0.79) return 4;
    return elevation > 0.71 - density * 0.32 ? 3 : 2;
  }

  function newProject(seed = 4242) {
    return {
      version: 1, seed, grid: "square", density: 0.5, masks: {}, waypoints: [],
      routes: [], chunks: {}, branches: [], pack: null, shots: [], duration: 6,
      source: null
    };
  }

  function validCoordinate(p) {
    return p && Number.isInteger(p.x) && Number.isInteger(p.y) &&
      Math.abs(p.x) <= 10_000 && Math.abs(p.y) <= 10_000;
  }

  function validateGoal(goal) {
    if (!goal || !["rail", "road", "water", "circuit"].includes(goal.kind) ||
        !["surface", "bridge", "tunnel"].includes(goal.level) || typeof goal.redundant !== "boolean" ||
        !Array.isArray(goal.stations) || goal.stations.length < 2 || goal.stations.length > 8 ||
        goal.stations.some(p => !validCoordinate(p)) ||
        new Set(goal.stations.map(p => key(p.x, p.y))).size !== goal.stations.length)
      throw new Error("A network goal needs 2–8 distinct stations, a route type and an elevation.");
    return goal;
  }

  function validateProject(value, branch = false) {
    if (!value || value.version !== 1 || !Number.isSafeInteger(value.seed)) {
      throw new Error("Choose a valid Atlas project.");
    }
    if (!["square", "hex"].includes(value.grid) ||
        typeof value.masks !== "object" || !value.masks || Array.isArray(value.masks) ||
        !Array.isArray(value.waypoints) || !Array.isArray(value.routes) ||
        (!branch && !Array.isArray(value.branches)) || !Array.isArray(value.shots) ||
        !Number.isFinite(value.density) || value.density < 0 || value.density > 1 ||
        !Number.isFinite(value.duration) || value.duration < 2 || value.duration > 30 ||
        !value.chunks || typeof value.chunks !== "object" || Array.isArray(value.chunks)) {
      throw new Error("The Atlas project is incomplete.");
    }
    if (value.waypoints.length > 32 || value.routes.length > 128 ||
        value.waypoints.some(p => !validCoordinate(p)) ||
        value.routes.some(r => !r || !["surface", "bridge", "tunnel"].includes(r.level) ||
          !["rail", "road", "water", "circuit"].includes(r.kind) ||
          !Array.isArray(r.path) || r.path.length > 2048 || r.path.some(p => !validCoordinate(p))) ||
        value.shots.length > 120 ||
        Object.keys(value.masks).length > 200_000 ||
        Object.keys(value.chunks).length > 128) {
      throw new Error("The project contains invalid or oversized layers.");
    }
    const inBounds = (p, max) => Number.isFinite(p) && Math.abs(p) <= max;
    for (const [id, mask] of Object.entries(value.masks)) {
      const c = /^-?\d+,-?\d+$/.test(id) ? coords(id) : [];
      if (c.length !== 2 || !inBounds(c[0], 10000) || !inBounds(c[1], 10000) ||
          !mask || Array.isArray(mask) || typeof mask !== "object" ||
          (mask.prefer !== undefined && !inBounds(mask.prefer, 1)) ||
          (mask.bias !== undefined && !inBounds(mask.bias, 1)) ||
          (mask.sketch !== undefined && (!mask.sketch ||
            !["coast", "street", "district"].includes(mask.sketch.kind) ||
            !inBounds(mask.sketch.strength, 1) || mask.sketch.strength < 0)) ||
          (mask.tile !== undefined && (!Number.isInteger(mask.tile) || mask.tile < 0 || mask.tile >= TERRAIN.length)))
        throw new Error("A terrain mask contains an invalid cell or tile.");
    }
    for (const [id, chunk] of Object.entries(value.chunks))
      if (!/^-?\d+,-?\d+$/.test(id) || !Array.isArray(chunk) || chunk.length !== SIZE * SIZE ||
          chunk.some(tile => !Number.isInteger(tile) || tile < 0 || tile >= TERRAIN.length))
        throw new Error("A locked chunk contains invalid terrain.");
    const directions = value.grid === "hex" ? HEX : SQUARE;
    const routeIds = value.routes.flatMap(route => route.id === undefined ? [] : [route.id]);
    if (new Set(routeIds).size !== routeIds.length) throw new Error("Route IDs must be unique.");
    if (value.routes.some(r => r.path.length < 2 || !Array.isArray(r.points) ||
        r.points.length < 2 || r.points.length > 32 || r.points.some(p => !validCoordinate(p)) ||
        !same(r.points[0], r.path[0]) || !same(r.points.at(-1), r.path.at(-1)) ||
        r.path.slice(1).some((p, i) => !directions.some(([dx, dy]) =>
          p.x - r.path[i].x === dx && p.y - r.path[i].y === dy)) ||
        !Number.isFinite(r.cost) || r.cost < 0 ||
        (r.id !== undefined && (typeof r.id !== "string" || !r.id.length || r.id.length > 80))) || value.shots.some(s => !s ||
        !inBounds(s.time, value.duration) || s.time < 0 || !inBounds(s.x, 10_000) ||
        !inBounds(s.y, 10_000) || !inBounds(s.zoom, 5) || s.zoom < .17 ||
        !inBounds(s.volume, .8) || !["day", "dusk", "night"].includes(s.light) ||
        !["linear", "smooth", "cut"].includes(s.ease) ||
        (s.track !== undefined && !["all", "camera", "lighting", "audio"].includes(s.track))))
      throw new Error("The project has invalid route or shot data.");
    const branches = value.branches || [];
    if (branches.length > 16 || branches.some(b => !b || typeof b.id !== "string" ||
        typeof b.name !== "string" || !b.state || Object.hasOwn(b.state, "branches")))
      throw new Error("The project tree is invalid.");
    for (const entry of branches) validateProject(entry.state, true);
    if (value.goal) validateGoal(value.goal);
    if (value.services !== undefined && (!Array.isArray(value.services) || value.services.length > 24 ||
        value.services.some(s => !s || !Number.isInteger(s.route) || value.routes[s.route]?.kind !== "rail" ||
          !Number.isInteger(s.start) || s.start < 0 || s.start > 499 ||
          !Number.isInteger(s.interval) || s.interval < 1 || s.interval > 500 ||
          !Number.isInteger(s.capacity) || s.capacity < 1 || s.capacity > 500)))
      throw new Error("The timetable references an invalid route or trip.");
    if (value.pack) validatePack(value.pack);
    if (value.source) validateSource(value.source);
    return value;
  }

  function validateSource(source) {
    if (!source || source.format !== "wfc-atlas-source" || source.version !== 1 ||
        typeof source.mode !== "string" || !/^[a-z]{1,24}$/.test(source.mode) ||
        typeof source.seed !== "string" || !/^\d{1,20}$/.test(source.seed) ||
        !Number.isInteger(source.width) || source.width < 1 ||
        !Number.isInteger(source.height) || source.height < 1 ||
        source.width * source.height > 65536 || !Array.isArray(source.cells) ||
        source.cells.length !== source.width * source.height ||
        source.cells.some(cell => !Array.isArray(cell) || cell.length !== 3 ||
          !Number.isInteger(cell[0]) || cell[0] < -1 || cell[0] > 63 ||
          !/^#[0-9a-f]{6}$/i.test(cell[1]) || ![0, 1].includes(cell[2])))
      throw new Error("The terminal reference is invalid or too large.");
    return source;
  }

  function maskAt(project, x, y) {
    return Object.hasOwn(project.masks, key(x, y)) ? project.masks[key(x, y)] : {};
  }

  function cellAt(project, x, y) {
    const cx = Math.floor(x / SIZE), cy = Math.floor(y / SIZE);
    const chunk = project.chunks[key(cx, cy)];
    const mask = maskAt(project, x, y);
    const index = (y - cy * SIZE) * SIZE + x - cx * SIZE;
    const regional = project.hierarchy ?
      terrain(project.seed ^ 0x6231, Math.floor(x / 6), Math.floor(y / 6), project.density) : null;
    const detail = terrain(project.seed, x, y, clamp(project.density + (mask.bias || 0), 0, 1));
    let planned = regional === 0 ? (detail === 2 ? 1 : 0) :
      regional === 4 && detail > 1 ? Math.max(detail, 3) : detail;
    const sketch = mask.sketch;
    if (sketch && hash(project.seed ^ 0x19af, x, y) < sketch.strength) {
      if (sketch.kind === "coast") planned = 1;
      else if (sketch.kind === "district" || sketch.kind === "street") planned = 2;
    }
    const ground = Number.isInteger(mask.tile) ? mask.tile :
      (chunk?.length === SIZE * SIZE ? chunk[index] : planned);
    const settlement = !mask.open && !mask.block && ground === 2 &&
      hash(project.seed + 71, x, y) > (sketch?.kind === "district" ?
        0.955 - sketch.strength * .4 : 0.955);
    return { x, y, ground, settlement, mask };
  }

  function pinChunk(project, cx, cy) {
    if (Object.keys(project.chunks).length >= 128 && !project.chunks[key(cx, cy)])
      throw new Error("This project already contains 128 locked chunks.");
    const cells = [];
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++)
        cells.push(cellAt(project, cx * SIZE + x, cy * SIZE + y).ground);
    project.chunks[key(cx, cy)] = cells;
    return cells;
  }

  function paint(project, x, y, radius, tool, tile, strength) {
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = Math.hypot(dx, dy);
        if (distance > radius) continue;
        const id = key(x + dx, y + dy);
        const mask = { ...maskAt(project, x + dx, y + dy) };
        if (tool === "erase") { delete project.masks[id]; continue; }
        if (tool === "block") mask.block = true;
        if (tool === "reserve") mask.open = true;
        if (tool === "prefer") mask.prefer = strength;
        if (tool === "gradient") mask.bias = strength * (1 - distance / (radius + 1));
        if (tool === "pin") mask.tile = tile;
        project.masks[id] = mask;
      }
  }

  class MinQueue {
    constructor() { this.items = []; }
    push(value) {
      const items = this.items;
      let i = items.length;
      items.push(value);
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (items[parent].rank <= value.rank) break;
        items[i] = items[parent]; i = parent;
      }
      items[i] = value;
    }
    pop() {
      const items = this.items, first = items[0], last = items.pop();
      if (!items.length) return first;
      let i = 0;
      while (i * 2 + 1 < items.length) {
        let next = i * 2 + 1;
        if (next + 1 < items.length && items[next + 1].rank < items[next].rank) next++;
        if (last.rank <= items[next].rank) break;
        items[i] = items[next]; i = next;
      }
      items[i] = last;
      return first;
    }
  }

  function search(project, start, end, options) {
    const { kind = "rail", level = "surface", allowRepair = false,
      avoidEdges, strategy = "astar", order = 0 } = options;
    const directions = project.grid === "hex" ? HEX : SQUARE;
    const offset = Math.abs(order | 0) % directions.length;
    const steps = directions.slice(offset).concat(directions.slice(0, offset));
    const startId = key(start.x, start.y), endId = key(end.x, end.y);
    const left = Math.min(start.x, end.x) - 18, right = Math.max(start.x, end.x) + 18;
    const top = Math.min(start.y, end.y) - 18, bottom = Math.max(start.y, end.y) + 18;
    const queue = new MinQueue(), cost = new Map([[startId, 0]]);
    const previous = new Map(), blockers = new Map();
    if ((right - left) * (bottom - top) > 48_000)
      return { ok: false, reason: "Split the route into shorter legs.", blockers: [] };
    const reasonAt = cell => cell.mask.block ? "Forbidden mask" :
      cell.mask.open ? "Reserved open space" :
        level === "surface" && cell.ground === 0 && kind !== "water" ?
          "Water needs a bridge or tunnel" : null;
    if (reasonAt(cellAt(project, start.x, start.y)) && !allowRepair)
      return { ok: false, reason: "Starting waypoint is blocked.", blockers: [start] };
    let visited = 0;
    queue.push({ ...start, cost: 0, rank: 0 });
    while (queue.items.length) {
      const here = queue.pop(), id = key(here.x, here.y);
      if (here.cost !== cost.get(id)) continue;
      visited++;
      if (id === endId) {
        const path = [];
        for (let at = endId; at; at = previous.get(at)) {
          const [x, y] = coords(at); path.push({ x, y });
        }
        return { ok: true, path: path.reverse(), cost: here.cost, visited, discovered: cost.size,
          blockers: [...blockers.values()].slice(0, 80) };
      }
      for (const [dx, dy] of steps) {
        const x = here.x + dx, y = here.y + dy;
        if (x < left || x > right || y < top || y > bottom || Math.abs(x) > 10_000 ||
            Math.abs(y) > 10_000 || avoidEdges?.has(edgeKey(id, key(x, y)))) continue;
        const cell = cellAt(project, x, y), next = key(x, y), reason = reasonAt(cell);
        if (reason) {
          blockers.set(next, { x, y, reason });
          if (!allowRepair) continue;
        }
        const base = kind === "water" ? [0.65, 1.0, 2.6, 4.3, 8][cell.ground] :
          level === "surface" ? [30, 1.8, 1.1, 2.7, 5.5][cell.ground] : 1.9;
        const nextCost = here.cost + Math.max(0.4, base - (cell.mask.prefer || 0) -
          (cell.mask.sketch?.kind === "street" ? cell.mask.sketch.strength * 1.6 : 0)) +
          (reason ? 45 : 0);
        if (nextCost >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, nextCost);
        previous.set(next, id);
        const dxEnd = Math.abs(x - end.x), dyEnd = Math.abs(y - end.y);
        const dist = project.grid === "hex" ? Math.max(dxEnd, dyEnd) : dxEnd + dyEnd;
        queue.push({ x, y, cost: nextCost, rank: nextCost + (strategy === "dijkstra" ? 0 : dist * 0.4) });
      }
    }
    return { ok: false, reason: "Constraints block a connection.", visited, discovered: cost.size, blockers: [...blockers.values()].slice(0, 80) };
  }

  function planRoute(project, points, options = {}) {
    if (points.length < 2) return { ok: false, reason: "Place at least two waypoints.", blockers: [] };
    const path = [];
    let cost = 0, visited = 0, discovered = 0;
    for (let i = 1; i < points.length; i++) {
      const result = search(project, points[i - 1], points[i], options);
      if (!result.ok) return result;
      path.push(...(i > 1 ? result.path.slice(1) : result.path));
      cost += result.cost;
      visited += result.visited;
      discovered = Math.max(discovered, result.discovered);
      if (path.length > 2048) return { ok: false, reason: "Route exceeds 2,048 cells.", blockers: [] };
    }
    return { ok: true, path, cost, visited, discovered, blockers: [] };
  }

  function previewTrainRoute(project, points) {
    const surface = { kind: "rail", level: "surface" };
    const first = planRoute(project, points, surface);
    if (first.ok) return { ...first, ...surface, points };
    const bridge = { ...surface, level: "bridge" };
    const fallback = planRoute(project, points, bridge);
    return fallback.ok ? { ...fallback, ...bridge, points } : first;
  }

  function repairOptions(project, points, options) {
    const bridge = planRoute(project, points, { ...options, level: "bridge" });
    const relaxed = planRoute(project, points, { ...options, allowRepair: true });
    const changes = relaxed.ok ? relaxed.path.filter(({ x, y }) => {
      const mask = maskAt(project, x, y);
      return mask.open || mask.block;
    }) : [];
    return { bridge, relaxed, changes };
  }

  function reroute(project, seed) {
    const next = { ...project, seed, routes: [] };
    const errors = [];
    for (const route of project.routes) {
      const result = planRoute(next, route.points, route);
      if (result.ok && result.path.length > 1) next.routes.push({ ...route, path: result.path, cost: result.cost });
      else errors.push({ route, result });
    }
    return { project: next, errors };
  }

  function settlements(project, ox, oy) {
    const found = [];
    for (let y = oy; y < oy + SIZE; y++)
      for (let x = ox; x < ox + SIZE; x++)
        if (cellAt(project, x, y).settlement) found.push({ x, y });
    return found;
  }

  function buildRoads(project, ox, oy) {
    const towns = settlements(project, ox, oy);
    if (towns.length < 2) return [];
    const remaining = towns.slice(1), connected = [towns[0]], roads = [];
    while (remaining.length && roads.length < 8) {
      let from, chosen = 0, distance = Infinity;
      connected.forEach(a => remaining.forEach((b, index) => {
        const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        if (d < distance) { from = a; chosen = index; distance = d; }
      }));
      const to = remaining.splice(chosen, 1)[0];
      const result = planRoute(project, [from, to], { kind: "road" });
      if (result.ok) {
        connected.push(to);
        roads.push({ ...result, points: [from, to], kind: "road", level: "surface" });
      }
    }
    return roads;
  }

  function validatePack(pack) {
    if (!pack || pack.version !== 1 || !["square", "hex"].includes(pack.grid) ||
        !Array.isArray(pack.tiles) || !pack.tiles.length || pack.tiles.length > 64)
      throw new Error("A pack needs 1–64 tiles and a square or hex grid.");
    const size = pack.grid === "hex" ? 6 : 4;
    for (const tile of pack.tiles) {
      if (!tile || typeof tile.name !== "string" || !/^#[0-9a-f]{6}$/i.test(tile.color) ||
          (tile.pattern !== undefined && (!Array.isArray(tile.pattern) ||
            ![1, 9].includes(tile.pattern.length) || tile.pattern.some(p => !/^#[0-9a-f]{6}$/i.test(p)))) ||
          (tile.pixels && (!Array.isArray(tile.pixels) || tile.pixels.length !== 64 ||
            tile.pixels.some(p => p !== null && !/^#[0-9a-f]{6}$/i.test(p)))) ||
          !Array.isArray(tile.edges) || tile.edges.length !== size ||
          tile.edges.some(e => typeof e !== "string" || !/^[a-z0-9_-]{1,24}$/i.test(e)) ||
          !Number.isFinite(tile.weight) || tile.weight <= 0 || tile.weight > 1e6)
        throw new Error("Check tile names, colors, weights and connector labels.");
    }
    if (pack.adjacency && (!Array.isArray(pack.adjacency) ||
        pack.adjacency.length !== pack.tiles.length || pack.adjacency.some(row =>
          !Array.isArray(row) || row.length !== size || row.some(list =>
            !Array.isArray(list) || list.some(i => !Number.isInteger(i) || i < 0 || i >= pack.tiles.length)))))
      throw new Error("The learned adjacency table is invalid.");
    return pack;
  }

  function defaultPack(grid) {
    const edges = Array(grid === "hex" ? 6 : 4);
    return { version: 1, grid, tiles: [
      { name: "Meadow", color: "#64936d", weight: 4, edges: [...edges.fill("soil")] },
      { name: "Pines", color: "#2e6458", weight: 3, edges: [...edges.fill("soil")] },
      { name: "Stone", color: "#a4a591", weight: 1, edges: [...edges.fill("soil")] }
    ] };
  }

  function rotateTile(tile) {
    const pixels = tile.pixels?.map((_, i) => tile.pixels[(7 - i % 8) * 8 + Math.floor(i / 8)]);
    return { ...tile, pixels, name: tile.name + " rotated", edges: [tile.edges.at(-1), ...tile.edges.slice(0, -1)] };
  }

  function solvePack(pack, seed, size = 12, branch = null) {
    validatePack(pack);
    if (!Number.isInteger(size) || size < 2 || size > 32) throw new Error("Choose a 2–32 cell grid.");
    const steps = pack.grid === "hex" ? HEX : SQUARE;
    const adj = pack.adjacency || pack.tiles.map(tile => steps.map((_, d) =>
      pack.tiles.flatMap((other, i) => tile.edges[d] ===
        other.edges[(d + steps.length / 2) % steps.length] ? [i] : [])));
    if (branch && (!Number.isInteger(branch.cell) || branch.cell < 0 || branch.cell >= size * size ||
        !Number.isInteger(branch.tile) || !pack.tiles[branch.tile] || !Array.isArray(branch.prefix)))
      throw new Error("Invalid alternate decision.");
    const all = pack.tiles.map((_, i) => i);
    for (let attempt = 0; attempt < 12; attempt++) {
      const domains = Array.from({ length: size * size }, () => all.slice());
      const events = [];
      let failure = null;
      // Replay only the decisions that precede the fork, then pin the explicit alternative.
      if (branch) {
        for (const e of branch.prefix) if (e.type === "collapse") domains[e.cell] = [e.selected];
        domains[branch.cell] = [branch.tile];
        events.push(...branch.prefix, { type: "collapse", cell: branch.cell, selected: branch.tile,
          options: [branch.tile], alternate: true });
      }
      const queue = Array.from(domains.keys());
      let iteration = 0;
      while (!failure) {
        while (queue.length && !failure) {
          const cell = queue.pop(), x = cell % size, y = Math.floor(cell / size);
          steps.forEach(([dx, dy], d) => {
            if (failure || x + dx < 0 || x + dx >= size || y + dy < 0 || y + dy >= size) return;
            const next = (y + dy) * size + x + dx;
            const allowed = new Set(domains[cell].flatMap(t => adj[t][d]));
            const options = domains[next].filter(t => allowed.has(t));
            if (options.length === domains[next].length) return;
            if (!options.length) {
              failure = { cell: next, source: cell, direction: d, removed: domains[next] };
              return;
            }
            const removed = domains[next].filter(t => !allowed.has(t));
            domains[next] = options;
            queue.push(next);
            if (events.length < 4096)
              events.push({ type: "propagate", cell: next, source: cell, options, removed, direction: d });
          });
        }
        if (failure) break;
        let chosen = -1, best = Infinity;
        domains.forEach((domain, cell) => {
          if (domain.length <= 1) return;
          const rank = domain.length + hash(seed + attempt, cell, iteration) * 0.5;
          if (rank < best) { chosen = cell; best = rank; }
        });
        if (chosen < 0) return { size, domains, events, failure: null };
        const options = domains[chosen];
        let sample = hash(seed + attempt, chosen, ++iteration) *
          options.reduce((sum, i) => sum + pack.tiles[i].weight, 0);
        const selected = options.find(i => (sample -= pack.tiles[i].weight) < 0) ?? options.at(-1);
        domains[chosen] = [selected];
        if (events.length < 4096) events.push({ type: "collapse", cell: chosen, options, selected });
        queue.push(chosen);
      }
      if (branch || attempt === 11) return { size, domains, events, failure };
    }
  }

  function learnImage(colors, width, height, grid, symmetry, patchSize = 1) {
    const steps = grid === "hex" ? HEX : SQUARE;
    const tiles = [], ids = new Map(), samples = [];
    const radius = Math.floor(patchSize / 2);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const color = colors[x + y * width], patch = [];
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++)
        patch.push(colors[clamp(x + dx, 0, width - 1) + clamp(y + dy, 0, height - 1) * width]);
      const pattern = patch.join("");
      if (!ids.has(pattern)) {
        if (tiles.length === 64) throw new Error("Too many patterns. Lower sample size or use smaller patches.");
        ids.set(pattern, tiles.length);
        tiles.push({ name: "Pattern " + (tiles.length + 1), color, pattern: patch,
          weight: 0, edges: steps.map(() => "sample") });
      }
      const i = ids.get(pattern);
      tiles[i].weight++;
      samples.push(i);
    }
    const adjacency = tiles.map(() => steps.map(() => new Set()));
    samples.forEach((a, i) => {
      const x = i % width, y = Math.floor(i / width);
      steps.forEach(([dx, dy], d) => {
        const bx = (x + dx + width) % width, by = (y + dy + height) % height;
        const b = samples[by * width + bx];
        adjacency[a][d].add(b);
        if (symmetry) adjacency[a].forEach(set => set.add(b));
      });
    });
    return { version: 1, grid, tiles,
      adjacency: adjacency.map(row => row.map(set => [...set])) };
  }

  function shotAt(shots, time, fallback = { x: 12, y: 12, zoom: 1, light: "day", volume: 0 }) {
    if (!shots.length) return null;
    const sorted = shots.slice().sort((a, b) => a.time - b.time);
    function track(kind, properties) {
      const frames = sorted.filter(s => !s.track || s.track === "all" || s.track === kind);
      if (!frames.length) return Object.fromEntries(properties.map(p => [p, fallback[p]]));
      const after = frames.findIndex(shot => shot.time > time);
      const a = after < 0 ? frames.at(-1) : frames[Math.max(0, after - 1)];
      const b = after > 0 ? frames[after] : a;
      let t = a === b ? 0 : clamp((time - a.time) / (b.time - a.time), 0, 1);
      if (b.ease === "cut") t = 0;
      else if (b.ease === "smooth") t = t * t * (3 - 2 * t);
      return Object.fromEntries(properties.map(p =>
        [p, typeof a[p] === "number" ? a[p] + (b[p] - a[p]) * t : a[p]]));
    }
    return { ...track("camera", ["x", "y", "zoom"]), ...track("lighting", ["light"]),
      ...track("audio", ["volume"]) };
  }

  function simulation(routes) {
    return { tick: 0, vehicles: routes.flatMap((r, route) => r.path.length > 1 ?
      [{ route, index: 0, direction: 1, wait: 0, signal: "clear", onTrack: false }] : []) };
  }

  function simulate(state, routes) {
    const occupied = new Map();
    const slot = (route, index) => route.level + ":" + key(route.path[index].x, route.path[index].y);
    const physical = route => route.kind === "rail" || route.kind === "road";
    state.vehicles.forEach(vehicle => {
      const route = routes[vehicle.route];
      if (vehicle.onTrack && route?.path[vehicle.index] && physical(route))
        occupied.set(slot(route, vehicle.index), vehicle);
    });
    for (const vehicle of state.vehicles) {
      const route = routes[vehicle.route];
      if (!route || route.path.length < 2) continue;
      if (!physical(route)) {
        vehicle.index = (vehicle.index + 1) % route.path.length;
        vehicle.onTrack = true;
        continue;
      }
      if (!vehicle.onTrack) {
        const start = slot(route, vehicle.index);
        if (occupied.has(start)) { vehicle.signal = "hold"; continue; }
        occupied.set(start, vehicle); vehicle.onTrack = true;
      }
      if (vehicle.wait) { vehicle.wait--; continue; }
      const next = vehicle.index + vehicle.direction;
      if (next < 0 || next >= route.path.length) {
        vehicle.direction *= -1; vehicle.wait = route.kind === "rail" ? 2 : 0;
        continue;
      }
      const destination = slot(route, next);
      if (occupied.has(destination)) { vehicle.signal = "hold"; continue; }
      occupied.delete(slot(route, vehicle.index));
      occupied.set(destination, vehicle);
      vehicle.index = next; vehicle.signal = "clear";
    }
    state.tick++;
    return state;
  }

  function batch(project, count, ox, oy, start = 0, regenerate = reroute) {
    const ranked = [];
    for (let i = start; i < start + count; i++) {
      const seed = i ? Math.floor(hash(project.seed, i) * 2147483647) : project.seed;
      const result = regenerate(project, seed);
      if (result.errors.length) continue;
      const histogram = [0, 0, 0, 0, 0];
      for (let y = oy; y < oy + SIZE; y++) for (let x = ox; x < ox + SIZE; x++)
        histogram[cellAt(result.project, x, y).ground]++;
      const diversity = 1 - Math.max(...histogram) / (SIZE * SIZE);
      const length = result.project.routes.reduce((n, r) => n + r.cost, 0);
      ranked.push({ seed, score: diversity - length / 2000, diversity, cost: length });
    }
    return ranked.sort((a, b) => b.score - a.score || a.seed - b.seed);
  }

  function tiled(project, ox, oy) {
    const ground = [], collision = [], buildings = [];
    const hex = project.grid === "hex";
    const projected = ({ x, y }) => {
      const row = y - oy;
      const col = x - ox + (hex ? Math.floor(row / 2) + (row & 1) / 2 : 0);
      return { x: col * 16 + 8, y: row * (hex ? 12 : 16) + 8 };
    };
    for (let row = 0; row < SIZE; row++) for (let col = 0; col < SIZE; col++) {
      const x = ox + col - (hex ? Math.floor(row / 2) : 0), y = oy + row;
      const cell = cellAt(project, x, y);
      ground.push(cell.ground + 1);
      collision.push(cell.ground === 0 || cell.ground === 4 || cell.mask.block ? 6 : 0);
      if (cell.settlement) buildings.push({ x, y });
    }
    const markers = [...project.waypoints, ...buildings].map((point, i) => ({
      id: i + 1, name: i < project.waypoints.length ? "Waypoint " + (i + 1) : "Settlement",
      type: i < project.waypoints.length ? "spawn" : "settlement", point: true,
      ...projected(point), visible: true
    }));
    const routes = project.routes.map((route, i) => {
      const origin = projected(route.path[0]);
      return { id: markers.length + i + 1, name: route.kind + " " + (i + 1),
        type: route.kind, ...origin, polyline: route.path.map(point => {
          const pos = projected(point);
          return { x: pos.x - origin.x, y: pos.y - origin.y };
        }),
        properties: [{ name: "elevation", type: "string", value: route.level }], visible: true };
    });
    const layer = { x: 0, y: 0, opacity: 1, width: SIZE, height: SIZE };
    return { type: "map", version: "1.10", orientation: hex ? "hexagonal" : "orthogonal",
      ...(hex ? { hexsidelength: 8, staggeraxis: "y", staggerindex: "odd" } : {}),
      renderorder: "right-down", width: SIZE, height: SIZE, tilewidth: 16, tileheight: 16,
      infinite: false, nextlayerid: 4, nextobjectid: markers.length + routes.length + 1,
      layers: [
        { ...layer, id: 1, type: "tilelayer", name: "Terrain", data: ground, visible: true },
        { ...layer, id: 2, type: "tilelayer", name: "Collision", data: collision, visible: false },
        { id: 3, type: "objectgroup", name: "Routes and spawn points", objects: [...markers, ...routes],
          x: 0, y: 0, opacity: 1, visible: true, draworder: "topdown" }
      ],
      tilesets: [{ firstgid: 1, name: "Atlas terrain", tilewidth: 16, tileheight: 16,
        tilecount: 6, columns: 6, image: "atlas-tiles.png", imagewidth: 96, imageheight: 16,
        tiles: [{ id: 5, properties: [{ name: "solid", type: "bool", value: true }] }] }] };
  }

  return { SIZE, TERRAIN, PALETTE, HEX, SQUARE, key, edgeKey, same, hash, copy, clamp, newProject, validateSource, validateGoal,
    validateProject, cellAt, pinChunk, paint, planRoute, previewTrainRoute, repairOptions, reroute, settlements,
    buildRoads, validatePack, defaultPack, rotateTile, solvePack, learnImage, shotAt,
    simulation, simulate, batch, tiled };
})();
if (typeof module === "object") module.exports = Atlas;
