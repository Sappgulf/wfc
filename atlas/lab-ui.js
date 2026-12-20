// This module binds the World Lab without coupling algorithms to DOM state.
const AtlasLabUI = (() => {
  "use strict";

  function attach(api) {
    const { $, on, click, replaceProject, project, status, redraw, origin, center,
      overlay, focus, button, file, routeOptions, setZoom } = api;
    const A = Atlas, N = AtlasNetwork, V = AtlasVolume, L = AtlasLab;
    const report = (id, text) => { $(id).textContent = text; };
    const option = (label, value) => new Option(label, value);
    const bounded = (id, min, max, fallback) => {
      const value = Number($(id).value);
      return Number.isFinite(value) && $(id).value ? A.clamp(Math.floor(value), min, max) : fallback;
    };
    let volume = null, incident = null, schedule = null, exercise = null, pipeline = null;
    let observedProject = null, pipelineCache = new Map();

    function refresh(syncRecipe = false) {
      const world = project();
      $("lab-redundant").checked = world.goal?.redundant ?? true;
      $("lab-hierarchy").checked = !!world.hierarchy;
      if (world !== observedProject) {
        schedule = incident = exercise = null;
        $("lab-trips").replaceChildren();
        $("lab-keep-event").disabled = true;
        $("lab-movement").hidden = true;
        observedProject = world;
      }
      if (syncRecipe || !$("lab-recipe").value.trim())
        setRecipe(world.recipe || L.defaultRecipe());
      const rail = world.routes.flatMap((r, i) =>
        r.kind === "rail" ? [option("Route " + (i + 1) + " · " + r.level, i)] : []);
      $("lab-service-route").replaceChildren(...rail);
      $("lab-service-add").disabled = !rail.length;
      $("lab-run-schedule").disabled = !world.services?.length;
      $("lab-services").replaceChildren(...(world.services || []).map((service, i) => {
        const li = document.createElement("li");
        li.append("Route " + (service.route + 1) + " every " + service.interval + " ticks ",
          button("Remove", () => {
            world.services.splice(i, 1);
            schedule = null; overlay(null); refresh();
          }));
        return li;
      }));
      for (const id of ["lab-merge-base", "lab-merge-incoming"])
        $(id).replaceChildren(...world.branches.map((branch, i) => option(branch.name, i)));
      $("lab-merge").disabled = world.branches.length < 2;
    }

    function update(world, text) {
      replaceProject(world);
      refresh(true);
      overlay(null);
      if (text) status(text);
    }

    click("lab-solve", () => {
      const world = project();
      const goal = { ...routeOptions(), stations: A.copy(world.waypoints), redundant: $("lab-redundant").checked };
      const result = N.solve(world, goal);
      if (!result.ok) { report("lab-goal", result.reason); return; }
      const kept = world.routes.filter(r => !r.goal);
      if (kept.length + result.routes.length > 128) throw new Error("This project has reached its route limit.");
      update(N.rebindServices({ ...world, goal, routes: [...kept, ...result.routes] }, world.routes),
        "Verified network saved.");
      report("lab-goal", goal.stations.length + " stations · " + result.routes.length +
        " routes · " + result.attempts + " search attempts");
    });
    click("lab-verify", () => {
      const world = project();
      if (!world.goal) { report("lab-goal", "No goal saved."); return; }
      const result = N.verify(world.routes, world.goal);
      report("lab-goal", result.ok ? "All saved network constraints pass." :
        result.problems.map(p => p.station.x + ", " + p.station.y + " · " + p.reason).join("\n"));
    });
    click("lab-forget", () => {
      const world = { ...project(), goal: null, routes: project().routes.map(route => {
        if (!route.goal) return route;
        const { id, ...retained } = route;
        return { ...retained, goal: false };
      }) };
      update(world, "Goal removed. Existing routes remain editable.");
      report("lab-goal", "");
    });
    on("lab-hierarchy", "change", () => {
      const result = N.regenerate({ ...project(), hierarchy: $("lab-hierarchy").checked }, project().seed);
      if (result.errors.length) { refresh(); throw new Error("Regional terrain would break a saved route."); }
      update(result.project, "Terrain hierarchy applied.");
    });
    click("lab-continental", () => setZoom(.2));
    click("lab-regional", () => setZoom(.55));
    click("lab-local", () => setZoom(2));
    click("lab-candidates", () => {
      const { x, y } = origin(), world = project(), results = L.candidates(world, 20, x, y);
      $("lab-trades").replaceChildren(...results.map(r => {
        const card = document.createElement("figure"), thumb = document.createElement("canvas");
        thumb.width = thumb.height = 96;
        thumb.setAttribute("aria-label", "Terrain for seed " + r.seed);
        const g = thumb.getContext("2d"), draft = { ...world, seed: r.seed };
        for (let row = 0; row < A.SIZE; row++) for (let col = 0; col < A.SIZE; col++) {
          g.fillStyle = A.PALETTE[A.cellAt(draft, x + col, y + row).ground];
          g.fillRect(col * 4, row * 4, 4, 4);
        }
        const metrics = document.createElement("figcaption");
        metrics.textContent = "Cost " + r.networkCost.toFixed(1) + " · changed " + r.disturbance +
          " · forest/rock crossed " + r.protectedTerrain + " · habitats " + r.diversity +
          " · resilient links " + r.resilience;
        card.append(thumb, button("Seed " + r.seed, () => {
          const next = N.regenerate(project(), r.seed);
          if (next.errors.length) throw new Error("The updated project cannot use this seed.");
          update(next.project, "Interpretation applied.");
        }), metrics);
        return card;
      }));
      status(results.length + " non-dominated interpretations.");
    });
    on("lab-geography", "change", async e => {
      const input = e.target.files[0];
      if (!input) return;
      try {
        if (input.size > 8_000_000) throw new Error("Choose a GeoJSON file below 8 MB.");
        const { x, y } = origin(), loaded = L.geography(project(), JSON.parse(await input.text()), x, y);
        const next = N.regenerate(loaded.project, loaded.project.seed);
        if (next.errors.length) throw new Error("The geography would block a saved route.");
        update(next.project);
        report("lab-geo", loaded.shapes + " shapes · " + loaded.painted + " fitted cells");
      } finally { e.target.value = ""; }
    });

    function drawVolume(data) {
      const canvas = $("lab-volume-view"), ctx = canvas.getContext("2d");
      ctx.fillStyle = "#101a25"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!data.ok) return;
      const colors = { foundation: "#597083", pillar: "#b78452", floor: "#87bba5",
        span: "#85c8b0", "west-abutment": "#d1a872", "east-abutment": "#d1a872" };
      const rows = [];
      data.tiles.forEach((tile, i) => {
        if (!V.TILES[tile].solid) return;
        rows.push({ tile, x: i % data.width, y: Math.floor(i / data.width) % data.height,
          z: Math.floor(i / (data.width * data.height)) });
      });
      rows.sort((a, b) => a.x + a.y - b.x - b.y || a.z - b.z);
      const scale = Math.min(13, 145 / (data.width + data.height));
      for (const c of rows) {
        const px = 120 + (c.x - c.y) * scale, py = 78 + (c.x + c.y) * scale / 2 - c.z * scale;
        ctx.fillStyle = colors[V.TILES[c.tile].name];
        ctx.beginPath(); ctx.moveTo(px, py - scale / 2); ctx.lineTo(px + scale, py);
        ctx.lineTo(px, py + scale / 2); ctx.lineTo(px - scale, py);
        ctx.closePath(); ctx.fill(); ctx.strokeStyle = "#20313c"; ctx.stroke();
      }
    }
    click("lab-volume", () => {
      const { x, y } = center();
      volume = V.solve(project(), { mode: $("lab-structure").value,
        depth: bounded("lab-depth", 3, 8, 4), ox: x - 4, oy: y - 4 });
      drawVolume(volume);
      $("lab-obj").disabled = !volume.ok;
      report("lab-volume-state", volume.ok ? volume.tiles.length + " cells · " +
        volume.stats.propagation + " propagation changes" : volume.reason);
    });
    click("lab-obj", () => {
      const model = V.geometry(volume);
      api.archive({ "atlas-geometry.obj": model.mesh, "atlas-collision.obj": model.collision }, "atlas-volume.zip");
    });

    click("lab-service-add", () => {
      const world = project();
      const route = Number($("lab-service-route").value);
      if (world.routes[route]?.kind !== "rail") throw new Error("Choose a rail route.");
      if ((world.services?.length || 0) >= 24) throw new Error("This project allows 24 services.");
      world.services ||= [];
      world.services.push({ route, start: bounded("lab-start", 0, 499, 0),
        interval: bounded("lab-interval", 1, 500, 24), priority: bounded("lab-priority", 0, 9, 1),
        capacity: bounded("lab-capacity", 1, 500, 40), reverse: $("lab-reverse").checked });
      refresh(); status("Timetable service added.");
    });
    function showSchedule(tick) {
      if (!schedule) return;
      const trains = N.positions(schedule, tick);
      overlay({ trains });
      $("lab-trips").replaceChildren(...schedule.trips.slice(0, 20).map(trip => {
        const item = document.createElement("li");
        item.textContent = "Route " + (trip.route + 1) + " · " + (trip.depart === null ?
          "missed " + trip.time : trip.depart + " → " + trip.arrival +
          (trip.delay ? " · " + trip.delay + " late" : ""));
        return item;
      }));
      report("lab-timetable", tick + " ticks · " + trains.length + " active trains\n" +
        schedule.complete + " complete · " + schedule.missed + " missed · " +
        schedule.delay + " delay ticks · " + schedule.capacity + " seats" +
        (exercise?.kind === "dispatch" && tick >= schedule.stop ?
          "\nScenario " + (schedule.complete >= exercise.target ? "complete" : "missed the service target") : ""));
    }
    click("lab-run-schedule", () => {
      const world = project();
      schedule = N.timetable(world.routes, world.services || [], 120);
      $("lab-timetable-tick").max = schedule.stop;
      $("lab-timetable-tick").value = 0; showSchedule(0);
    });
    on("lab-timetable-tick", "input", () => showSchedule(Number($("lab-timetable-tick").value)));

    function event(kind, at, radius) {
      incident = N.disruption(project(), kind, at, radius);
      $("lab-keep-event").disabled = !incident.ok;
      overlay({ changed: incident.changed });
      report("lab-scenario-state", incident.affected.length + " affected routes · " +
        (incident.ok ? "repair ready" : incident.failures.map(f => f.reason).join("; ")));
    }
    click("lab-preview-event", () => event($("lab-event").value, center(), bounded("lab-event-radius", 0, 8, 2)));
    click("lab-keep-event", () => {
      if (!incident?.ok) return;
      const next = N.rebindServices(incident.project, project().routes);
      update(next, exercise?.kind === "flood" ? "Flood recovery scenario complete." : "Repair applied.");
    });
    function showDungeon() {
      const key = exercise.position;
      const [x, y] = key.split(",").map(Number), [ex, ey] = exercise.exit.split(",").map(Number);
      overlay({ dungeon: exercise.floors, player: { x, y }, exit: { x: ex, y: ey } });
      report("lab-scenario-state", key === exercise.exit ? "Dungeon cleared in " + exercise.moves + " moves." :
        "Reach the exit · verified shortest path " + exercise.steps + " moves.");
    }
    click("lab-scenario", () => {
      const { x, y } = origin(), kind = $("lab-scenario-kind").value;
      exercise = L.scenario(project(), kind, x, y);
      $("lab-movement").hidden = !(exercise.ok && kind === "dungeon");
      if (!exercise.ok) { report("lab-scenario-state", exercise.reason); overlay(null); return; }
      if (kind === "dungeon") {
        exercise.position = exercise.start; exercise.moves = 0;
        const [px, py] = exercise.start.split(",").map(Number);
        focus(px, py); showDungeon();
      } else if (kind === "dispatch") {
        project().services = exercise.services;
        schedule = N.timetable(project().routes, exercise.services);
        $("lab-timetable-tick").value = 0;
        showSchedule(0);
        report("lab-scenario-state", "Dispatch target: deliver " + exercise.target +
          " trips. Adjust services and advance the timetable to its final tick.");
      } else event("flood", exercise.center, 1);
    });
    on("lab-movement", "click", e => {
      if (exercise?.kind !== "dungeon" || exercise.position === exercise.exit) return;
      const move = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.target.dataset.move];
      if (!move) return;
      const [x, y] = exercise.position.split(",").map(Number), next = A.key(x + move[0], y + move[1]);
      if (!exercise.floors.includes(next)) return;
      exercise.position = next; exercise.moves++; showDungeon();
    });
    click("lab-clear", () => {
      incident = exercise = schedule = null; overlay(null);
      $("lab-keep-event").disabled = true; $("lab-movement").hidden = true;
      report("lab-scenario-state", "");
    });

    function setRecipe(recipe) {
      $("lab-recipe").value = JSON.stringify(recipe, null, 2);
      showRecipe(recipe);
    }

    function showRecipe(recipe) {
      if (!recipe || !Array.isArray(recipe.nodes) || recipe.nodes.some(n =>
        !n || typeof n.id !== "string" || !Array.isArray(n.inputs)))
        throw new Error("The recipe needs nodes with IDs and inputs.");
      $("lab-stage-input").replaceChildren(...recipe.nodes.map(n => option(n.id, n.id)));
      $("lab-graph").replaceChildren(...recipe.nodes.map(node => {
        const item = document.createElement("li");
        item.append((node.inputs[0] ? node.inputs[0] + " → " : "") + node.id +
          " · " + node.type + " ", button(recipe.output === node.id ? "Output" : "Use as output", () => {
          recipe.output = node.id; setRecipe(recipe);
        }));
        if (recipe.output !== node.id && !recipe.nodes.some(n => n.inputs.includes(node.id)))
          item.append(button("Remove", () => {
            recipe.nodes = recipe.nodes.filter(n => n !== node); setRecipe(recipe);
          }));
        return item;
      }));
    }

    on("lab-recipe", "change", () => showRecipe(JSON.parse($("lab-recipe").value)));
    on("lab-recipe-load", "change", async e => {
      const input = e.target.files[0];
      if (!input) return;
      try {
        if (input.size > 500_000) throw new Error("Recipe files must be below 500 KB.");
        setRecipe(JSON.parse(await input.text()));
      } finally { e.target.value = ""; }
    });
    click("lab-stage-add", () => {
      const recipe = JSON.parse($("lab-recipe").value), type = $("lab-stage-type").value;
      if (recipe.nodes.length >= 20) throw new Error("Pipelines support up to 20 stages.");
      let id = type, serial = 1;
      while (recipe.nodes.some(n => n.id === id)) id = type + (++serial);
      const inputs = type === "terrain" ? [] : [$("lab-stage-input").value];
      if (inputs.length && !inputs[0]) throw new Error("Choose a stage to connect.");
      recipe.nodes.push({ id, type, inputs });
      recipe.output = id; setRecipe(recipe);
    });

    click("lab-pipeline", () => {
      const recipe = JSON.parse($("lab-recipe").value);
      pipeline = L.pipeline(project(), recipe, origin(), pipelineCache);
      project().recipe = recipe;
      $("lab-pipeline-export").disabled = false;
      report("lab-pipeline-state", pipeline.trace.map(s => s.id + (s.cached ? " · reused" : " · run")).join("\n") +
        "\n" + pipeline.map.routes.length + " routes at output");
    });
    click("lab-save-recipe", () => file(JSON.parse($("lab-recipe").value), "atlas-recipe.json"));
    click("lab-pipeline-export", () => file({ project: pipeline.map, reports: pipeline.reports }, "atlas-pipeline.json"));
    for (const id of ["lab-merge-base", "lab-merge-incoming"])
      on(id, "change", () => $("lab-conflicts").replaceChildren());
    click("lab-merge", () => {
      const world = project(), base = world.branches[$("lab-merge-base").value],
        incoming = world.branches[$("lab-merge-incoming").value];
      if (!base || !incoming || base === incoming) throw new Error("Choose distinct base and incoming branches.");
      const target = $("lab-conflicts"), decisions = Object.fromEntries(
        [...target.querySelectorAll("select")].map(select => [select.dataset.path, select.value]));
      const result = L.merge(base.state, world, incoming.state, decisions);
      if (result.conflicts.length) {
        const choices = result.conflicts.slice(0, 20).map(path => {
          const label = document.createElement("label"), select = document.createElement("select");
          select.dataset.path = path;
          select.append(option("Choose a side", ""), option("Current project", "ours"), option("Incoming branch", "theirs"));
          label.append(path, select);
          return label;
        });
        target.append(...choices.filter(label =>
          ![...target.querySelectorAll("select")].some(select => select.dataset.path === label.lastChild.dataset.path)));
        report("lab-merge-state", result.conflicts.length + " unresolved conflicts. Choose a side and run merge again.");
        return;
      }
      target.replaceChildren();
      const verified = N.regenerate(result.project, result.project.seed);
      if (verified.errors.length) throw new Error("Merged changes would break a saved network.");
      update(verified.project);
      report("lab-merge-state", "Merged " + incoming.name + ".");
    });
    click("lab-bench", () => {
      const world = project();
      if (world.waypoints.length < 2) throw new Error("Place at least two waypoints first.");
      const rows = L.benchmark(world, world.waypoints, routeOptions());
      report("lab-bench-data", rows.map(row => row.strategy + " · " + row.solved + "/" + row.trials +
        " solved · " + row.meanMs.toFixed(2) + " ms · " + row.meanVisited.toFixed(0) +
        " visited · " + row.peakStates + " peak states · " + row.changedCells + " changed cells").join("\n"));
    });

    return { refresh };
  }

  return { attach };
})();
