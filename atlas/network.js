// Graph operations shared by the GUI and terminal.
const AtlasNetwork = ((A) => {
  "use strict";
  const { validateGoal } = A;
  const cell = p => A.key(p.x, p.y);
  const parseCell = key => { const [x, y] = key.split(",").map(Number); return { x, y }; };

  function pathEdges(path) {
    return new Set(path.slice(1).map((p, i) => A.edgeKey(cell(path[i]), cell(p))));
  }

  function graphOf(routes, kind, level) {
    const graph = new Map();
    function connect(from, to) {
      if (!graph.has(from)) graph.set(from, new Set());
      graph.get(from).add(to);
    }
    for (const route of routes.filter(r => r.kind === kind && r.level === level))
      route.path.slice(1).forEach((p, i) => {
        const a = cell(route.path[i]), b = cell(p);
        connect(a, b); connect(b, a);
      });
    return graph;
  }

  function walk(start, end, neighbors, ignoreEdge = null) {
    const queue = [start], parent = new Map([[start, null]]);
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i];
      if (node === end) {
        const result = [];
        for (let at = end; at !== null; at = parent.get(at)) result.push(at);
        return result.reverse();
      }
      for (const next of neighbors(node) || []) {
        if (parent.has(next) || A.edgeKey(node, next) === ignoreEdge) continue;
        parent.set(next, node); queue.push(next);
      }
    }
    return null;
  }

  function connectedFrom(graph, hub, bridges = new Set()) {
    const queue = [hub], seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i];
      for (const next of graph.get(node) || []) {
        if (seen.has(next) || bridges.has(A.edgeKey(node, next))) continue;
        seen.add(next); queue.push(next);
      }
    }
    return seen;
  }

  // An undirected edge is a bridge if its descendant subtree cannot
  // reach this node or any earlier ancestor without using the edge.
  function bridgesFrom(graph, root) {
    const bridges = new Set(), visited = new Map();
    function frame(node, parent) {
      const record = { node, parent, order: visited.size, low: visited.size,
        neighbors: (graph.get(node) || []).values() };
      visited.set(node, record);
      return record;
    }
    const stack = [frame(root, null)];
    while (stack.length) {
      const current = stack.at(-1), { value: next, done } = current.neighbors.next();
      if (done) {
        stack.pop();
        const parent = current.parent;
        if (parent) {
          parent.low = Math.min(parent.low, current.low);
          if (current.low > parent.order) bridges.add(A.edgeKey(parent.node, current.node));
        }
      } else if (next !== current.parent?.node) {
        const previous = visited.get(next);
        if (previous) current.low = Math.min(current.low, previous.order);
        else stack.push(frame(next, current));
      }
    }
    return bridges;
  }

  function verify(routes, input) {
    const goal = validateGoal(input);
    const graph = graphOf(routes, goal.kind, goal.level), hub = cell(goal.stations[0]);
    const connected = connectedFrom(graph, hub);
    const redundant = goal.redundant ? connectedFrom(graph, hub, bridgesFrom(graph, hub)) : connected;
    const problems = [];
    for (const station of goal.stations.slice(1)) {
      const target = cell(station);
      if (!connected.has(target)) problems.push({ station, reason: "Disconnected" });
      else if (!redundant.has(target))
        problems.push({ station, reason: "Single edge failure disconnects station" });
    }
    return { ok: problems.length === 0, problems };
  }

  function solve(project, input, attemptCount = 4) {
    const goal = validateGoal(input);
    const stations = goal.stations;
    for (let attempt = 0; attempt < attemptCount; attempt++) {
      const root = stations[attempt % stations.length], routes = [];
      let failure = null;
      for (const target of stations.filter(p => !A.same(root, p))) {
        const points = [root, target], options = { kind: goal.kind, level: goal.level, order: attempt };
        const first = A.planRoute(project, points, options);
        if (!first.ok) { failure = first; break; }
        const second = goal.redundant ?
          A.planRoute(project, points, { ...options, avoidEdges: pathEdges(first.path) }) : null;
        if (second && !second.ok) { failure = second; break; }
        for (const [lane, result] of [first, second].filter(Boolean).entries()) {
          const id = ["goal", goal.kind, goal.level, cell(root), cell(target), lane].join(":");
          routes.push({ id, kind: goal.kind, level: goal.level,
            points, path: result.path, cost: result.cost, goal: true });
        }
      }
      if (!failure && verify(routes, goal).ok) return { ok: true, routes, attempts: attempt + 1 };
    }
    return { ok: false, reason: "Could not satisfy the complete network goal within the search budget." };
  }

  function rebindServices(project, previousRoutes) {
    if (!project.services?.length) return project;
    const identity = route => route?.id || (route ?
      JSON.stringify([route.kind, route.level, route.points, !!route.goal]) : null);
    const services = project.services.flatMap(service => {
      const previous = previousRoutes[service.route];
      const match = identity(previous);
      if (!match) return [];
      const direct = project.routes.indexOf(previous);
      if (direct >= 0) return [{ ...service, route: direct }];
      const matches = project.routes.flatMap((r, index) => identity(r) === match ? [index] : []);
      const exact = matches.filter(index =>
        JSON.stringify(project.routes[index].path) === JSON.stringify(previous.path));
      const index = exact.length === 1 ? exact[0] : matches.length === 1 &&
        (previous.id || previousRoutes.filter(r => identity(r) === match).length === 1) ? matches[0] : -1;
      return index < 0 ? [] : [{ ...service, route: index }];
    });
    return { ...project, services };
  }

  function regenerate(project, seed) {
    const draft = { ...project, routes: project.routes.filter(r => !r.goal) };
    const next = A.reroute(draft, seed);
    if (next.errors.length || !project.goal) {
      next.project = rebindServices(next.project, project.routes);
      return next;
    }
    const goal = solve(next.project, project.goal);
    if (!goal.ok || next.project.routes.length + goal.routes.length > 128)
      next.errors.push({ result: { blockers: [], reason: goal.reason || "Route capacity reached." } });
    else next.project.routes.push(...goal.routes);
    next.project = rebindServices(next.project, project.routes);
    return next;
  }

  function disruption(project, type, point, radius) {
    if (!["flood", "closure", "development"].includes(type)) throw new Error("Unknown disruption.");
    const draft = { ...project, masks: A.copy(project.masks) }, changed = new Set();
    const r = A.clamp(radius | 0, 0, 8);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const id = A.key(point.x + dx, point.y + dy), mask = { ...draft.masks[id] };
      if (type === "flood") mask.tile = 0;
      else if (type === "closure") mask.block = true;
      else mask.open = true;
      draft.masks[id] = mask; changed.add(id);
    }
    const affected = [];
    let generated = false;
    for (let i = 0; i < project.routes.length; i++) {
      const route = project.routes[i];
      if (!route.path.some(p => changed.has(cell(p)))) continue;
      if (type !== "flood" || (route.level === "surface" && route.kind !== "water")) {
        affected.push(i); generated ||= !!route.goal;
      }
    }
    draft.routes = project.routes.slice();
    const failures = [];
    for (const index of affected) {
      const route = project.routes[index];
      if (generated && route.goal) continue;
      const next = A.planRoute(draft, route.points, route);
      if (next.ok) draft.routes[index] = { ...route, path: next.path, cost: next.cost };
      else failures.push({ index, reason: next.reason });
    }
    if (generated && project.goal) {
      const plan = solve(draft, project.goal);
      const retained = draft.routes.filter(r => !r.goal);
      if (plan.ok && retained.length + plan.routes.length <= 128) draft.routes = [...retained, ...plan.routes];
      else failures.push({ index: null, reason: plan.reason || "Route capacity reached." });
    }
    return { project: draft, changed: [...changed].map(parseCell), affected, failures, ok: failures.length === 0 };
  }

  // Reserve both cells and edges in time. A train waits at its depot until
  // its complete trip fits, so there is no head-on deadlock on single track.
  function timetable(routes, services, horizon = 120) {
    const trips = [], cells = new Set(), edges = new Set();
    const stop = A.clamp(horizon | 0, 1, 500);
    const requests = [];
    for (const service of services.slice(0, 24)) {
      const route = routes[service.route];
      if (!route || route.kind !== "rail") continue;
      const start = A.clamp(service.start | 0, 0, stop);
      const interval = A.clamp(service.interval | 0, 1, stop);
      for (let time = start; time < stop; time += interval)
        requests.push({ time, priority: service.priority | 0, route: service.route,
          reverse: !!service.reverse, capacity: A.clamp(service.capacity | 0, 1, 500),
          path: service.reverse ? route.path.slice().reverse() : route.path, level: route.level });
    }
    requests.sort((a, b) => a.time - b.time || b.priority - a.priority || a.route - b.route);
    function reserve(request, depart) {
      const usedCells = [], usedEdges = [];
      const { path, level } = request;
      for (let i = 0; i < path.length; i++) {
        const at = cell(path[i]), id = (depart + i) + ":" + level + ":" + at;
        if (cells.has(id)) return false;
        usedCells.push(id);
        if (i + 1 === path.length) continue;
        const segment = (depart + i) + ":" + level + ":" + A.edgeKey(at, cell(path[i + 1]));
        if (edges.has(segment)) return false;
        usedEdges.push(segment);
      }
      usedCells.forEach(id => cells.add(id));
      usedEdges.forEach(id => edges.add(id));
      return true;
    }
    for (const request of requests.slice(0, 1000)) {
      let depart = request.time;
      const lastDeparture = stop - request.path.length;
      while (depart <= lastDeparture && !reserve(request, depart)) depart++;
      const found = depart <= lastDeparture;
      trips.push({ ...request, depart: found ? depart : null,
        arrival: found ? depart + request.path.length - 1 : null,
        delay: found ? depart - request.time : null });
    }
    const complete = trips.filter(t => t.arrival !== null);
    return { trips, stop, complete: complete.length, missed: requests.length - complete.length,
      capacity: complete.reduce((sum, t) => sum + t.capacity, 0),
      delay: complete.reduce((sum, t) => sum + t.delay, 0) };
  }

  function positions(schedule, tick) {
    return schedule.trips.flatMap(t =>
      t.depart === null || tick < t.depart || tick > t.arrival ? [] :
        [{ ...t.path[tick - t.depart], level: t.level, route: t.route }]);
  }

  return { validateGoal, verify, solve, rebindServices, regenerate, disruption, timetable, positions, walk };
})(typeof module === "object" ? require("./engine.js") : Atlas);
if (typeof module === "object") module.exports = AtlasNetwork;
