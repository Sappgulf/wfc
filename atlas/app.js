(() => {
  "use strict";
  const A = Atlas, N = AtlasNetwork;
  let lab = null, labOverlay = null;
  const $ = id => document.getElementById(id);
  const canvas = $("canvas"), ctx = canvas.getContext("2d", { alpha: false });
  const minimap = $("minimap"), mini = minimap.getContext("2d", { alpha: false });
  const embedded = JSON.parse($("atlas-data").textContent);
  let project = embedded ? A.validateProject(embedded.project || embedded) : A.newProject();
  let pack = project.pack || A.defaultPack(project.grid);
  let bitmapPixels = Array(64).fill(null), padCursor = 0, erasePixels = false;
  const view = { x: 12, y: 12, zoom: 1, light: "day" };
  const layers = new Set(["terrain", "towns", "roads", "routes", "masks", "source"]);
  let tool = "waypoint", selectedTile = 0, pointer = null, hover = null;
  let preview = null, diagnosis = null, repairs = null, pendingRepair = null;
  let simple = true, drawing = false, guidePan = false, offerExample = !embedded;
  let quickPreview = null;
  let benchmark = [], difference = null, branchParent = null;
  let ruleResult = null, ruleSeed = project.seed, ruleStep = 0, renderPending = false;
  let sim = A.simulation(project.routes), simulator = null, sequence = null, recording = false;
  let audio = null, oscillator = null, gain = null;
  const routeColors = { rail: "#f5cf91", road: "#c4ad8d", water: "#86d6ef", circuit: "#c9a9f0" };
  const routeOptions = () => ({ kind: $("route-kind").value, level: $("route-level").value });
  const status = text => { $("status").textContent = text; };
  const clamp = A.clamp;
  const option = (label, value) => new Option(label, value);
  const setEnabled = (id, enabled) => { $(id).disabled = !enabled; };
  const chunkAt = () => ({
    cx: Math.floor(view.x / A.SIZE), cy: Math.floor(view.y / A.SIZE)
  });
  const projectSnapshot = () => {
    const { branches, ...content } = project;
    return A.copy(content);
  };

  // Document history is recorded at the end of edits, not on hover, animation or individual brush pixels.
  const draftKey = "wfc.atlas.draft.v1:" + location.pathname;
  let currentText = JSON.stringify(project), undoSteps = [], redoSteps = [], draftPresent = false;
  let fileBaseline = embedded ? currentText : null;
  let fileKind = embedded ? "Shared copy" : "Project file";
  function showDraft(localState) {
    const fileState = currentText === fileBaseline ? fileKind + " · no newer edits" :
      fileBaseline ? "Edits not in last file copy" : "No project file copy this session";
    $("draft-status").textContent = localState + " · " + fileState;
  }
  let pendingWorld = null, activeBrief = null, originalRules = null, offeredDraft = null;
  const editActions = new Set(("guide-primary guide-secondary guide-example commit-route clear-points generate grid density lock-chunk settle " +
    "tile-update tile-add tile-rotate tile-remove pack-open learn rule-riverbank duration keyframe branch-add open lab-solve lab-forget lab-hierarchy " +
    "lab-geography lab-service-add lab-keep-event lab-scenario lab-recipe lab-recipe-load lab-stage-add lab-pipeline lab-merge").split(" "));
  function controls() {
    $("history-back").disabled = !undoSteps.length;
    $("history-forward").disabled = !redoSteps.length;
  }
  function pushStep(stack, value) {
    stack.push(value);
    let length = stack.reduce((n, text) => n + text.length, 0);
    while (stack.length > 24 || (stack.length > 1 && length > 6_000_000)) length -= stack.shift().length;
  }
  function persist() {
    try {
      localStorage.setItem(draftKey, currentText); draftPresent = true;
      showDraft("Draft saved on this device");
    } catch {
      showDraft("Draft not backed up · save a project file");
    }
    controls();
  }
  function checkpoint() {
    if (activeBrief) return;
    const text = JSON.stringify(project);
    if (text === currentText) return;
    pushStep(undoSteps, currentText); currentText = text; redoSteps = []; persist();
  }
  function historyStep(back) {
    const from = back ? undoSteps : redoSteps, to = back ? redoSteps : undoSteps;
    if (!from.length || activeBrief) return;
    pushStep(to, currentText);
    currentText = from.pop(); replaceProject(JSON.parse(currentText)); persist();
    status(back ? "Undid the last edit." : "Redid the edit.");
  }
  click("restore-draft", () => {
    if (!offeredDraft) return;
    replaceProject(offeredDraft); offeredDraft = null; $("restore-draft").hidden = true;
    checkpoint(); status("Recovered your edits. Undo returns to the shared version.");
  });
  click("history-back", () => historyStep(true));
  click("history-forward", () => historyStep(false));
  document.addEventListener("keydown", event => {
    if (document.body.dataset.view !== "edit" || event.target.closest?.("input,select,textarea,[contenteditable]") ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
    event.preventDefault(); historyStep(!event.shiftKey);
  });
  function startWorld(source) {
    const next = A.newProject(Number(source.seed)); next.source = A.validateSource(source);
    Object.assign(view, { x: source.width / 2, y: source.height / 2, zoom: 1 });
    replaceProject(next); offerExample = true; refreshGuide();
    layers.add("source"); $("layers").querySelector('[value="source"]').checked = true;
    pendingWorld = null; $("switch-world").hidden = true;
    checkpoint(); status("Editing " + source.mode + " · seed " + source.seed + " · original cells shown as a reference.");
  }
  document.addEventListener("atlas:watch-edit", e => {
    const source = e.detail;
    if (!source || activeBrief || (project.source?.mode === source.mode && project.source?.seed === source.seed)) return;
    if (!embedded && !draftPresent && currentText === JSON.stringify(A.newProject())) return startWorld(source);
    pendingWorld = source;
    $("switch-title").textContent = "Start a map from " + source.mode + " · seed " + source.seed + "?";
    $("switch-world").hidden = false;
    if (!simple) $("workspace").click();
  });
  click("switch-confirm", () => { if (pendingWorld) startWorld(pendingWorld); });
  click("switch-dismiss", () => { pendingWorld = null; $("switch-world").hidden = true; });

  function button(label, action, title) {
    const element = document.createElement("button");
    element.textContent = label;
    if (title) element.title = title;
    element.addEventListener("click", () => safely(action, true));
    return element;
  }

  function safely(action, track = false) {
    try {
      const result = action();
      if (result?.then) result.then(() => { if (track) checkpoint(); }, error => status(error.message));
      else if (track) checkpoint();
    } catch (error) { status(error.message); }
  }

  function on(id, event, action) {
    $(id).addEventListener(event, e => safely(() => action(e), editActions.has(id) ||
      (id === "canvas" && (event === "pointerup" || (event === "keydown" && e.key === "Enter")))));
  }
  function click(id, action) { on(id, "click", action); }

  function download(blob, name) {
    if (window.webkit?.messageHandlers?.saveFile) {
      const reader = new FileReader();
      reader.onload = () => window.webkit.messageHandlers.saveFile.postMessage({
        name, data: reader.result.slice(reader.result.indexOf(",") + 1)
      });
      reader.readAsDataURL(blob);
      return;
    }
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function jsonFile(value, name) {
    download(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), name);
  }

  function baseScale(w, h) { return Math.max(8, Math.min(w, h) / (A.SIZE + 2)); }
  function projection(w, h, camera = view) {
    const scale = baseScale(w, h) * camera.zoom;
    const hex = project.grid === "hex";
    const raw = (x, y) => hex ? [x + y / 2, y * Math.sqrt(3) / 2] : [x, y];
    const [px, py] = raw(camera.x, camera.y);
    return {
      scale, hex, point(x, y) {
        const [u, v] = raw(x, y);
        return [(u - px) * scale + w / 2, (v - py) * scale + h / 2];
      },
      inverse(sx, sy) {
        const v = (sy - h / 2) / scale + py, u = (sx - w / 2) / scale + px;
        if (!hex) return { x: Math.round(u), y: Math.round(v) };
        const b = v / (Math.sqrt(3) / 2), a = u - b / 2, c = -a - b;
        let x = Math.round(a), y = Math.round(b);
        const z = Math.round(c), dx = Math.abs(x - a), dy = Math.abs(y - b);
        if (dx > dy && dx > Math.abs(z - c)) x = -y - z;
        else if (dy > Math.abs(z - c)) y = -x - z;
        return { x, y };
      }
    };
  }

  function shape(g, x, y, s, hex) {
    g.beginPath();
    if (!hex) g.rect(x - s / 2, y - s / 2, s + 0.5, s + 0.5);
    else {
      for (let i = 0; i < 6; i++) {
        const angle = Math.PI * (i / 3 - .5), radius = s / Math.sqrt(3) + .3;
        const px = x + Math.cos(angle) * radius, py = y + Math.sin(angle) * radius;
        if (!i) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
    }
  }

  function line(g, map, path, color, width, dash = []) {
    if (!path.length) return;
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash);
    g.lineCap = "round"; g.lineJoin = "round"; g.beginPath();
    path.forEach((p, i) => {
      const [x, y] = map.point(p.x, p.y);
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.stroke(); g.setLineDash([]);
  }

  function paintedTile(g, map, cell, x, y) {
    const s = map.scale;
    shape(g, x, y, s, map.hex);
    g.fillStyle = A.PALETTE[cell.ground] || "#293845"; g.fill();
    if (!map.hex && s >= 7) {
      const jitter = A.hash(project.seed + 4, cell.x, cell.y);
      g.fillStyle = jitter > .47 ? "rgba(255,255,230,.05)" : "rgba(0,0,0,.07)";
      g.fillRect(x - s / 2, y - s / 2, s - 1, s - 1);
      if (cell.ground === 0 && jitter > .62) {
        g.fillStyle = "#416579";
        g.fillRect(x - s * .26, y + s * .12, s * .5, 1);
      } else if (cell.ground === 3 && s >= 10) {
        g.fillStyle = "#739078";
        g.fillRect(x - s * .1, y - s * .2, Math.max(1, s * .12), Math.max(1, s * .18));
        g.fillStyle = "#213d36";
        g.fillRect(x + s * .07, y, Math.max(1, s * .19), Math.max(1, s * .21));
      }
    }
  }

  function render(g, w, h, camera = view, interactive = true, playback = sim) {
    const map = projection(w, h, camera), s = map.scale;
    g.fillStyle = "#111a26"; g.fillRect(0, 0, w, h);
    const corners = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => map.inverse(x, y));
    const left = Math.min(...corners.map(p => p.x)) - 1, right = Math.max(...corners.map(p => p.x)) + 1;
    const top = Math.min(...corners.map(p => p.y)) - 1, bottom = Math.max(...corners.map(p => p.y)) + 1;
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const cell = A.cellAt(project, x, y);
      const [px, py] = map.point(x, y);
      if (layers.has("terrain")) paintedTile(g, map, cell, px, py);
      if (layers.has("source") && project.source && x >= 0 && y >= 0 &&
          x < project.source.width && y < project.source.height) {
        const ref = project.source.cells[y * project.source.width + x];
        g.fillStyle = ref[1]; shape(g, px, py, s, map.hex); g.fill();
        if (ref[2]) { g.strokeStyle = "#eaddad"; g.lineWidth = 1; g.stroke(); }
      }
      if ((x % A.SIZE === 0 || y % A.SIZE === 0) && s >= 9) {
        g.strokeStyle = "#bed6ce28"; g.lineWidth = 1;
        shape(g, px, py, s, map.hex); g.stroke();
      }
      if (layers.has("towns") && cell.settlement) {
        g.fillStyle = "#293439";
        g.fillRect(px - s * .19, py - s * .18, s * .35, s * .38);
        g.fillStyle = "#e7cda3";
        g.fillRect(px - s * .25, py - s * .27, s * .34, s * .23);
      }
      if (interactive && layers.has("masks") && Object.keys(cell.mask).length) {
        g.fillStyle = cell.mask.block ? "#df74685e" : cell.mask.open ? "#71d2b55e" :
          Number.isInteger(cell.mask.tile) ? "#c0d6f759" : "#dada8160";
        shape(g, px, py, s * .92, map.hex); g.fill();
      }
    }
    if (layers.has("pack") && ruleResult) drawRule(g, map);
    project.routes.forEach(route => {
      if (!layers.has(route.kind === "road" ? "roads" : "routes")) return;
      const dashes = route.level === "tunnel" ? [3, 5] : [];
      if (route.level === "bridge") line(g, map, route.path, "#152735", Math.max(4, s * .33));
      line(g, map, route.path, routeColors[route.kind], Math.max(2, s * .13), dashes);
    });
    for (const vehicle of playback?.vehicles || []) {
      const route = project.routes[vehicle.route], point = route?.path[vehicle.index];
      if (!point || !vehicle.onTrack || !layers.has(route.kind === "road" ? "roads" : "routes")) continue;
      const [x, y] = map.point(point.x, point.y);
      g.fillStyle = vehicle.signal === "hold" ? "#f38170" : "#faf4d0";
      g.beginPath(); g.arc(x, y, Math.max(2, s * .2), 0, Math.PI * 2); g.fill();
    }
    if (!interactive && camera.light !== "day") {
      g.fillStyle = camera.light === "night" ? "#122b5977" : "#9238353b";
      g.fillRect(0, 0, w, h);
    }
    if (!interactive) return;
    if (labOverlay) {
      for (const marked of labOverlay.changed || []) {
        const [x, y] = map.point(marked.x, marked.y);
        g.fillStyle = "#eea25a65"; shape(g, x, y, s * .9, map.hex); g.fill();
      }
      for (const id of labOverlay.dungeon || []) {
        const [cx, cy] = id.split(",").map(Number), [x, y] = map.point(cx, cy);
        g.fillStyle = "#cbbad4"; shape(g, x, y, s * .92, map.hex); g.fill();
      }
      const marks = [...(labOverlay.trains || []).map(t => [t, "#fbdf98"]),
        [labOverlay.exit, "#52d3a6"], [labOverlay.player, "#f4ad59"]];
      for (const [p, color] of marks) {
        if (!p) continue;
        const [x, y] = map.point(p.x, p.y);
        g.fillStyle = color; g.beginPath(); g.arc(x, y, Math.max(4, s * .24), 0, Math.PI * 2); g.fill();
        g.strokeStyle = "#18212a"; g.stroke();
      }
    }
    const activePreview = simple ? quickPreview : preview;
    if (activePreview?.ok) line(g, map, activePreview.path, "#a2f6d9", Math.max(2, s * .13), [6, 4]);
    for (const p of (simple ? quickPreview : diagnosis)?.blockers || []) {
      const [x, y] = map.point(p.x, p.y);
      g.fillStyle = "#f376626f"; shape(g, x, y, s * .86, map.hex); g.fill();
    }
    for (const p of (simple ? [] : pendingRepair) || []) {
      const [x, y] = map.point(p.x, p.y);
      g.strokeStyle = "#fff2b5"; g.lineWidth = 2; shape(g, x, y, s * .9, map.hex); g.stroke();
    }
    project.waypoints.forEach((p, i) => {
      const [x, y] = map.point(p.x, p.y);
      g.fillStyle = "#142930"; g.beginPath(); g.arc(x, y, Math.max(7, s * .35), 0, Math.PI * 2); g.fill();
      g.strokeStyle = "#c7f4dc"; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = "#ebfff7"; g.font = "bold 11px system-ui";
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(i + 1), x, y + .5);
    });
    if (difference) for (const p of difference.cells) {
      const [x, y] = map.point(p.x, p.y);
      g.strokeStyle = "#f7baff"; g.lineWidth = 1.5; shape(g, x, y, s * .9, map.hex); g.stroke();
    }
    if (hover) {
      const [x, y] = map.point(hover.x, hover.y);
      g.strokeStyle = "#f5edb8"; g.lineWidth = 1.2; shape(g, x, y, s, map.hex); g.stroke();
    }
  }

  function drawRule(g, map) {
    const size = ruleResult.size;
    const { cx, cy } = chunkAt();
    const sx = cx * A.SIZE + 6, sy = cy * A.SIZE + 6;
    const events = ruleResult.events.slice(0, ruleStep);
    const state = new Map();
    for (const event of events)
      state.set(event.cell, event.type === "collapse" ? [event.selected] : event.options);
    for (let i = 0; i < size * size; i++) {
      const [x, y] = map.point(sx + i % size, sy + Math.floor(i / size));
      const options = state.get(i);
      g.fillStyle = options?.length === 1 ? pack.tiles[options[0]].color : "#263748";
      shape(g, x, y, map.scale * .94, map.hex); g.fill();
      const tile = options?.length === 1 ? pack.tiles[options[0]] : null;
      const pixels = tile?.pixels || tile?.pattern;
      if (pixels?.length > 1) {
        const side = Math.sqrt(pixels.length), unit = map.scale * .76 / side;
        pixels.forEach((color, index) => {
          if (!color) return;
          g.fillStyle = color;
          g.fillRect(x - map.scale * .38 + index % side * unit,
            y - map.scale * .38 + Math.floor(index / side) * unit, unit + .1, unit + .1);
        });
      }
      if (options?.length > 1 && map.scale > 12) {
        g.fillStyle = "#c7dfda"; g.font = "10px system-ui";
        g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(options.length), x, y);
      }
    }
    const current = ruleResult.failure && ruleStep === ruleResult.events.length ?
      ruleResult.failure : events.at(-1);
    if (current) for (const cell of [current.cell, current.source]) {
      if (!Number.isInteger(cell)) continue;
      const [x, y] = map.point(sx + cell % size, sy + Math.floor(cell / size));
      g.strokeStyle = ruleResult.failure && ruleStep === ruleResult.events.length ? "#ff9879" : cell === current.source ? "#8bddff" : "#f0df97";
      g.lineWidth = cell === current.source ? 2 : 3; shape(g, x, y, map.scale * .92, map.hex); g.stroke();
      if (cell === current.source) { g.fillStyle = "#8bddff"; g.fillRect(x - 2, y - 2, 4, 4); }
    }
  }

  function drawMini() {
    const { cx, cy } = chunkAt(), s = minimap.width / A.SIZE;
    mini.fillStyle = "#141e2b"; mini.fillRect(0, 0, minimap.width, minimap.height);
    for (let y = 0; y < A.SIZE; y++) for (let x = 0; x < A.SIZE; x++) {
      mini.fillStyle = A.PALETTE[A.cellAt(project, x + cx * A.SIZE, y + cy * A.SIZE).ground];
      mini.fillRect(x * s, y * s, s + 1, s + 1);
    }
    const x = (view.x - cx * A.SIZE) * s, y = (view.y - cy * A.SIZE) * s;
    mini.strokeStyle = "#fbf1c7"; mini.lineWidth = 1.4;
    mini.strokeRect(x - 13 / view.zoom, y - 13 / view.zoom, 26 / view.zoom, 26 / view.zoom);
    $("location").textContent = "Chunk " + cx + ", " + cy + " · " +
      Math.round(view.zoom * 100) + "% zoom" + (project.chunks[A.key(cx, cy)] ? " · locked" : "");
  }

  function redraw() {
    if (renderPending || document.hidden || document.body.dataset.view !== "edit") return;
    renderPending = true;
    requestAnimationFrame(() => {
      renderPending = false;
      if (recording) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * ratio)), h = Math.max(1, Math.round(rect.height * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      render(ctx, w, h, view, !sequence);
      drawMini();
    });
  }

  function refreshGuide() {
    const count = project.waypoints.length;
    const ready = drawing && quickPreview?.ok;
    let heading, message;
    if (guidePan) {
      heading = "Move around the map";
      message = "Drag the map to look around. Choose Done panning when you’re ready.";
    } else if (!drawing && project.routes.length) {
      heading = simulator ? "Your map is running" : "Your route is ready";
      message = simulator ? "Pause to take a closer look, or draw another route." :
        "Run the simulation to watch movement along your routes.";
    } else if (!count) {
      heading = "Place your first station";
      message = "Click a spot on the map. Then pick where the train should go.";
    } else if (count === 1) {
      heading = "Place the second station";
      message = "Click another spot to preview the route between the two stations.";
    } else if (ready) {
      heading = "Add your route";
      message = (quickPreview.level === "bridge" ? "This route uses a bridge. " : "") +
        "Add it to your map, or click a different destination to try another route.";
    } else {
      heading = "Try a different destination";
      message = "No route fits here. Click another spot, or undo the last station.";
    }
    $("guide-title").textContent = heading;
    $("guide-instruction").textContent = message;
    $("guide-primary").hidden = guidePan || (!ready && (drawing || !project.routes.length));
    $("guide-primary").textContent = ready ? "Add this route" : simulator ? "Pause" :
      project.routes.some(route => route.kind === "rail") ? "Run trains" : "Run simulation";
    $("guide-secondary").hidden = guidePan || (!count && !project.routes.length);
    $("guide-secondary").textContent = drawing ?
      count ? "Undo last station" : "Back to trains" : "Draw another route";
    $("guide-example").hidden = guidePan || !offerExample || count > 0 || project.routes.length > 0;
    $("guide-pan").textContent = guidePan ? "Done panning" : "Pan map";
    $("guide-pan").setAttribute("aria-pressed", String(guidePan));
    canvas.dataset.pan = String(simple ? guidePan || !drawing : tool === "pan");
  }

  function previewGuide() {
    quickPreview = drawing && project.waypoints.length >= 2 ?
      A.previewTrainRoute(project, A.copy(project.waypoints)) : null;
    refreshGuide();
    redraw();
  }

  function placeStation(point) {
    if (!drawing || guidePan || project.waypoints.some(p => A.same(p, point))) return;
    if (project.waypoints.length < 2) project.waypoints.push(point);
    else project.waypoints[project.waypoints.length - 1] = point;
    clearPreview();
    previewGuide();
  }

  click("workspace", () => {
    simple = !simple;
    guidePan = false;
    offerExample = false;
    document.body.dataset.workspace = simple ? "simple" : "all";
    $("workspace").setAttribute("aria-pressed", String(!simple));
    $("workspace").textContent = simple ? "Studio tools" : "Guided map";
    if (simple) {
      drawing = project.waypoints.length > 0 || project.routes.length === 0;
      previewGuide();
    } else {
      refreshRoutes();
      redraw();
    }
  });

  click("guide-pan", () => { guidePan = !guidePan; refreshGuide(); });
  click("guide-primary", () => {
    if (drawing) keepRoute(quickPreview);
    else {
      for (const route of project.routes) {
        const layer = route.kind === "road" ? "roads" : "routes";
        layers.add(layer);
        $("layers").querySelector('[value="' + layer + '"]').checked = true;
      }
      toggleSimulation();
    }
  });
  click("guide-secondary", () => {
    if (drawing) {
      if (project.waypoints.length) project.waypoints.pop();
      else drawing = false;
    } else { drawing = true; stopSimulation(); }
    quickPreview = null;
    clearPreview();
    status("");
    previewGuide();
    canvas.focus();
  });
  click("guide-example", () => {
    if (!offerExample || project.routes.length || project.waypoints.length) return;
    const example = A.copy(project);
    const route = A.previewTrainRoute(example, [{ x: 5, y: 12 }, { x: 19, y: 12 }]);
    if (!route.ok) throw new Error("The example route could not be created.");
    const { kind, level, path, points, cost } = route;
    example.routes.push({ id: "example", kind, level, path, points, cost });
    Object.assign(view, { x: 12, y: 12, zoom: 1 });
    replaceProject(example);
    toggleSimulation();
  });

  function showBrief(choice) {
    const run = AtlasLab.lastTrain(activeBrief.original.seed, choice);
    activeBrief.run = run;
    replaceProject(run.world);
    labOverlay = { player: run.stations[0], exit: run.stations[1] };
    Object.assign(view, { x: 12, y: 12, zoom: 1.3 }); redraw();
    $("brief-result").textContent = !choice ? "The river cut the line. Two stations are marked. Pick a repair or try dispatching now." :
      (choice === "bridge" ? run.wet + " of 4 bridge cells used" : "Dry detour, no bridge used") +
      " · " + run.world.routes[0].path.length + " cells to the other town. Dispatch to test the deadline.";
  }
  click("brief-start", () => {
    if (activeBrief) return;
    activeBrief = { original: A.copy(project), view: { ...view }, wasExample: offerExample };
    document.body.dataset.brief = "true"; $("brief-actions").hidden = false; $("brief-start").hidden = true;
    showBrief(null);
  });
  click("brief-bridge", () => showBrief("bridge"));
  click("brief-detour", () => showBrief("detour"));
  click("brief-dispatch", () => {
    const { passengers, world, schedule } = activeBrief.run;
    $("brief-result").textContent = passengers ? passengers + " of 40 passengers got home at tick " + schedule.trips[0].arrival +
      ", before tick 21." : world.routes.length ? "0 of 40 made the deadline: the " + world.routes[0].path.length +
      "-cell detour is too long. Try the bridge." : "0 of 40 delivered: the flood left no connected line.";
  });
  click("brief-leave", () => {
    if (!activeBrief) return;
    const { original, view: savedView, wasExample } = activeBrief;
    activeBrief = null; delete document.body.dataset.brief;
    replaceProject(original); Object.assign(view, savedView); offerExample = wasExample; refreshGuide(); redraw();
    $("brief-result").textContent = ""; $("brief-actions").hidden = true; $("brief-start").hidden = false;
    $("brief").open = false; status("Back in your map; the practice flood did not change it.");
  });

  function refreshRoutes() {
    const points = $("waypoints"), routes = $("routes");
    points.replaceChildren(...project.waypoints.map((p, i) => {
      const item = document.createElement("li");
      item.append(document.createTextNode(p.x + ", " + p.y + " "),
        button("Remove", () => {
          project.waypoints.splice(i, 1); clearPreview(); refreshRoutes(); redraw();
        }, "Remove waypoint " + (i + 1)));
      return item;
    }));
    routes.replaceChildren(...project.routes.map((route, i) => {
      const item = document.createElement("li");
      item.append(document.createTextNode(route.kind + " · " + route.level + " · " + route.path.length + " cells "),
        button("Remove", () => {
          if (project.goal && route.goal) { status("Forget the network goal before removing one of its routes."); return; }
          const old = project.routes;
          project = N.rebindServices({ ...project, routes: old.filter((_, index) => index !== i) }, old);
          resetSimulation(); refreshRoutes(); lab?.refresh(); redraw();
        }, "Remove route " + (i + 1)));
      return item;
    }));
    setEnabled("preview", project.waypoints.length > 1);
    setEnabled("commit-route", preview?.ok);
    setEnabled("play", project.routes.length > 0);
    setEnabled("step", project.routes.length > 0);
    refreshGuide();
  }

  function clearPreview() {
    preview = diagnosis = repairs = pendingRepair = null;
    $("repair").hidden = true;
    setEnabled("commit-route", false);
  }

  function plan() {
    clearPreview();
    const options = routeOptions(), result = A.planRoute(project, project.waypoints, options);
    if (result.ok) {
      preview = { ...result, ...options, points: A.copy(project.waypoints) };
      status("Route preview · " + result.path.length + " cells · cost " + result.cost.toFixed(1));
    } else {
      diagnosis = result;
      repairs = A.repairOptions(project, project.waypoints, options);
      $("repair").hidden = false;
      $("reason").textContent = result.reason + " " + (result.blockers[0]?.reason || "");
      setEnabled("try-bridge", repairs.bridge.ok);
      setEnabled("relax-masks", repairs.relaxed.ok && repairs.changes.length > 0);
      status(result.reason);
    }
    refreshRoutes(); redraw();
  }

  click("preview", plan);
  click("try-bridge", () => {
    if (!repairs?.bridge.ok) return;
    preview = { ...repairs.bridge, ...routeOptions(), level: "bridge", points: A.copy(project.waypoints) };
    diagnosis = pendingRepair = null;
    status("Bridge preview · existing masks stay fixed"); refreshRoutes(); redraw();
  });
  click("relax-masks", () => {
    if (!repairs?.changes.length) return;
    const draft = { ...project, masks: A.copy(project.masks) };
    for (const { x, y } of repairs.changes) {
      const mask = draft.masks[A.key(x, y)];
      delete mask.block; delete mask.open;
    }
    const result = A.planRoute(draft, project.waypoints, routeOptions());
    if (!result.ok) { status("This route also needs an elevation change."); return; }
    pendingRepair = repairs.changes;
    diagnosis = null;
    preview = { ...result, ...routeOptions(), points: A.copy(project.waypoints) };
    status("Preview removes " + pendingRepair.length + " highlighted masks when kept.");
    refreshRoutes(); redraw();
  });
  function keepRoute(candidate, changes = []) {
    if (!candidate?.ok) return;
    if (project.routes.length >= 128) throw new Error("This project already contains 128 routes.");
    const { kind, level, path, points, cost } = candidate;
    for (const { x, y } of changes) {
      const mask = project.masks[A.key(x, y)]; delete mask.block; delete mask.open;
    }
    const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + project.routes.length;
    project.routes.push({ id, kind, level, path, points, cost });
    clearPreview();
    project.waypoints = [];
    quickPreview = null;
    drawing = false;
    offerExample = false;
    resetSimulation(); refreshRoutes(); lab?.refresh(); redraw();
    status(simple ? "Route added." : "Route kept.");
  }
  click("commit-route", () => keepRoute(preview, pendingRepair || []));
  click("clear-points", () => { project.waypoints = []; clearPreview(); refreshRoutes(); redraw(); });
  on("route-level", "change", () => { if (project.waypoints.length > 1) plan(); });
  on("route-kind", "change", () => { if (project.waypoints.length > 1) plan(); });

  function mark(point) {
    if (tool === "waypoint") {
      if (project.waypoints.length >= 32) throw new Error("Clear or keep the existing waypoints first.");
      if (!project.waypoints.some(p => A.same(p, point))) project.waypoints.push(point);
    } else {
      const count = Object.keys(project.masks).length;
      if (count > 199_900 && tool !== "erase") throw new Error("This project has reached its mask limit.");
      A.paint(project, point.x, point.y, Number($("radius").value), tool,
        Number($("pin-tile").value), Number($("strength").value));
    }
    clearPreview(); refreshRoutes(); redraw();
  }

  function mapPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return projection(canvas.width, canvas.height).inverse(
      (event.clientX - rect.left) * canvas.width / rect.width,
      (event.clientY - rect.top) * canvas.height / rect.height);
  }

  function setZoom(zoom) { view.zoom = clamp(zoom, .17, 5); redraw(); }
  on("canvas", "pointerdown", e => {
    if (activeBrief || recording || sequence || (e.button !== 0 && e.button !== 1)) return;
    canvas.setPointerCapture(e.pointerId);
    const mode = simple ? (guidePan || !drawing ? "pan" : "station") : tool;
    pointer = { point: mapPosition(e), x: e.clientX, y: e.clientY,
      mode: e.button === 1 || e.shiftKey ? "pan" : mode };
    if (!simple && pointer.mode !== "pan" && tool !== "waypoint") {
      pointer.beforeMasks = A.copy(project.masks);
      mark(pointer.point);
    }
  });
  on("canvas", "pointermove", e => {
    if (recording || sequence) return;
    hover = mapPosition(e);
    if (pointer?.mode === "pan") {
      const scale = baseScale(canvas.clientWidth, canvas.clientHeight) * view.zoom;
      const dy = (e.clientY - pointer.y) / scale / (project.grid === "hex" ? Math.sqrt(3) / 2 : 1);
      const dx = (e.clientX - pointer.x) / scale - (project.grid === "hex" ? dy / 2 : 0);
      view.x = clamp(view.x - dx, -9990, 9990);
      view.y = clamp(view.y - dy, -9990, 9990);
      pointer.x = e.clientX; pointer.y = e.clientY;
    } else if (!simple && pointer && pointer.mode !== "waypoint" && !A.same(pointer.point, hover)) {
      pointer.point = hover; mark(hover);
    }
    const cell = A.cellAt(project, hover.x, hover.y);
    const reference = layers.has("source") && project.source && cell.x >= 0 && cell.y >= 0 &&
      cell.x < project.source.width && cell.y < project.source.height ?
      project.source.cells[cell.y * project.source.width + cell.x] : null;
    $("cell").textContent = cell.x + ", " + cell.y + " · " + (reference ?
      project.source.mode + " tile " + reference[0] + (reference[2] ? " · pinned" : "") :
      A.TERRAIN[cell.ground]);
    redraw();
  });
  on("canvas", "pointerup", e => {
    const ended = pointer;
    pointer = null;
    if (ended?.mode === "station") placeStation(mapPosition(e));
    if (ended?.mode === "waypoint") mark(mapPosition(e));
    if (ended?.beforeMasks && project.routes.length && !regenerate(project.seed)) {
      project.masks = ended.beforeMasks;
      status("Stroke reverted because it would block a saved route. The conflict is highlighted.");
      redraw();
    }
  });
  on("canvas", "pointercancel", () => {
    if (pointer?.beforeMasks) project.masks = pointer.beforeMasks;
    pointer = null; redraw();
  });
  on("canvas", "pointerleave", () => { hover = null; redraw(); });
  canvas.addEventListener("wheel", e => {
    if (sequence || recording) return;
    e.preventDefault(); setZoom(view.zoom * Math.exp(-e.deltaY / 650));
  }, { passive: false });
  on("canvas", "keydown", e => {
    if (activeBrief) return;
    const keys = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] };
    if (keys[e.key]) {
      e.preventDefault();
      const [dx, dy] = keys[e.key], speed = e.shiftKey ? A.SIZE : 2;
      view.x = clamp(view.x + dx * speed, -9990, 9990);
      view.y = clamp(view.y + dy * speed, -9990, 9990);
      redraw();
    } else if (e.key === "Enter" && simple) {
      e.preventDefault();
      placeStation({ x: Math.round(view.x), y: Math.round(view.y) });
    } else if (e.key === "Enter" && tool !== "pan") {
      const saved = tool !== "waypoint" && project.routes.length ? A.copy(project.masks) : null;
      mark({ x: Math.round(view.x), y: Math.round(view.y) });
      if (saved && !regenerate(project.seed)) {
        project.masks = saved;
        status("Stroke reverted because it would block a saved route.");
        redraw();
      }
    }
  });
  click("zoom-in", () => setZoom(view.zoom * 1.25));
  click("zoom-out", () => setZoom(view.zoom / 1.25));
  click("home", () => { Object.assign(view, { x: 12, y: 12, zoom: 1 }); redraw(); });
  on("tools", "click", e => {
    const next = e.target.closest("[data-tool]");
    if (!next) return;
    tool = next.dataset.tool;
    canvas.dataset.pan = tool === "pan";
    $("tools").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b === next));
    status(tool === "waypoint" ? "Place waypoints in travel order." :
      tool === "pan" ? "Drag to move across chunk boundaries." : "Paint " + next.textContent.toLowerCase() + " on the map.");
  });
  on("layers", "change", e => {
    if (e.target.checked) layers.add(e.target.value); else layers.delete(e.target.value);
    redraw();
  });

  function regenerate(seed) {
    if (!Number.isSafeInteger(seed)) throw new Error("Enter an integer seed.");
    const result = N.regenerate(project, seed);
    if (result.errors.length) {
      diagnosis = result.errors[0].result;
      status("Seed rejected: " + result.errors.length + " saved route(s) would break.");
      $("seed").value = project.seed;
      redraw(); return false;
    }
    project = result.project;
    clearPreview(); difference = null; $("comparison").hidden = true; $("diff").textContent = "";
    labOverlay = null; resetSimulation(); refreshRoutes(); lab?.refresh(); redraw();
    $("seed").value = seed;
    status("Seed " + seed + " · constraints and locked chunks preserved.");
    return true;
  }

  click("generate", () => regenerate(Number($("seed").value)));
  on("grid", "change", () => {
    const before = project.grid;
    project.grid = $("grid").value;
    if (!regenerate(project.seed)) {
      project.grid = before; $("grid").value = before; return;
    }
    pack = A.defaultPack(project.grid); project.pack = null;
    selectedTile = 0; ruleResult = null; syncPack(); redraw();
  });
  on("density", "change", () => {
    const before = project.density;
    project.density = Number($("density").value);
    if (!regenerate(project.seed)) {
      project.density = before; $("density").value = before;
    }
  });
  click("lock-chunk", () => {
    const { cx, cy } = chunkAt(), id = A.key(cx, cy);
    if (project.chunks[id]) { delete project.chunks[id]; status("Chunk unlocked."); }
    else { A.pinChunk(project, cx, cy); status("Chunk terrain locked across seed changes."); }
    redraw();
  });
  click("settle", () => {
    const { cx, cy } = chunkAt();
    const roads = A.buildRoads(project, cx * A.SIZE, cy * A.SIZE);
    const retained = project.routes.filter(route => route.autoChunk !== A.key(cx, cy));
    if (retained.length + roads.length > 128) throw new Error("This project already contains 128 routes.");
    const old = project.routes;
    project = N.rebindServices({ ...project,
      routes: [...retained, ...roads.map(route => ({ ...route, autoChunk: A.key(cx, cy) }))] }, old);
    refreshRoutes(); resetSimulation(); lab?.refresh(); redraw();
    status(roads.length ? "Connected settlements with " + roads.length + " roads." : "No connected settlements in this chunk.");
  });

  function syncSimulation() {
    $("sim-seek").max = Math.max(120, sim.tick);
    $("sim-seek").value = sim.tick;
    const holds = sim.vehicles.filter(v => v.signal === "hold").length;
    $("sim-state").textContent = sim.vehicles.length ?
      "Tick " + sim.tick + " · " + sim.vehicles.length + " active · " + holds + " at signals" : "Keep a route to begin.";
  }

  function stopSimulation() {
    clearInterval(simulator); simulator = null; $("play").textContent = "Play";
    refreshGuide();
  }
  function resetSimulation() { stopSimulation(); sim = A.simulation(project.routes); syncSimulation(); }
  function advanceSimulation() { A.simulate(sim, project.routes); syncSimulation(); redraw(); }
  function toggleSimulation() {
    if (simulator) stopSimulation();
    else if (project.routes.length) {
      if (sim.tick === 0) advanceSimulation();
      simulator = setInterval(advanceSimulation, 260);
      $("play").textContent = "Pause";
      refreshGuide();
    }
  }
  function suspendInactive() {
    if (!document.hidden && document.body.dataset.view === "edit") { redraw(); return; }
    if (!$("background-sim").checked && simulator) stopSimulation();
    if (sequence && !recording) stopSequence();
  }
  document.addEventListener("atlas:view", suspendInactive);
  document.addEventListener("visibilitychange", suspendInactive);
  click("play", toggleSimulation);
  click("step", () => { stopSimulation(); advanceSimulation(); });
  on("sim-seek", "input", () => {
    stopSimulation();
    const tick = clamp(Number($("sim-seek").value), 0, 5000);
    sim = A.simulation(project.routes);
    for (let i = 0; i < tick; i++) A.simulate(sim, project.routes);
    syncSimulation(); redraw();
  });

  function drawPad() {
    const pad = $("tile-art"), g = pad.getContext("2d");
    bitmapPixels.forEach((color, i) => {
      g.fillStyle = color || (i % 2 === Math.floor(i / 8) % 2 ? "#263747" : "#1b2836");
      g.fillRect(i % 8 * 16, Math.floor(i / 8) * 16, 16, 16);
    });
    g.strokeStyle = "#c2e8d5"; g.lineWidth = 2;
    g.strokeRect(padCursor % 8 * 16 + 1, Math.floor(padCursor / 8) * 16 + 1, 14, 14);
  }

  function padPaint() {
    bitmapPixels[padCursor] = erasePixels ? null : $("tile-color").value;
    drawPad();
  }

  on("tile-art", "pointerdown", e => {
    const rect = e.target.getBoundingClientRect();
    const x = clamp(Math.floor((e.clientX - rect.left) / rect.width * 8), 0, 7);
    const y = clamp(Math.floor((e.clientY - rect.top) / rect.height * 8), 0, 7);
    padCursor = x + 8 * y;
    padPaint();
  });
  on("tile-art", "keydown", e => {
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.key];
    if (move) { e.preventDefault(); padCursor = clamp(padCursor + move, 0, 63); drawPad(); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); padPaint(); }
  });
  click("tile-erase", () => {
    erasePixels = !erasePixels; $("tile-erase").setAttribute("aria-pressed", erasePixels);
  });

  function syncPack() {
    const list = $("tiles-list");
    list.replaceChildren(...pack.tiles.map((tile, index) => option(tile.name, index)));
    list.value = selectedTile;
    const tile = pack.tiles[selectedTile];
    bitmapPixels = tile.pixels?.slice() || Array(64).fill(null);
    drawPad();
    $("tile-name").value = tile.name; $("tile-color").value = tile.color;
    $("tile-weight").value = tile.weight; $("tile-edges").value = tile.edges.join(" ");
    $("edge-help").textContent = pack.grid === "hex" ?
      "Six labels, clockwise from east in axial order. Matching opposite edges connect." :
      "Four labels in east, south, west, north order. Matching opposite edges connect.";
    setEnabled("tile-remove", pack.tiles.length > 1);
    setEnabled("tile-add", pack.tiles.length < 64);
    setEnabled("tile-rotate", pack.tiles.length < 64);
  }

  function replacePack(next) {
    pack = A.validatePack(next);
    project.pack = A.copy(pack);
    selectedTile = Math.min(selectedTile, pack.tiles.length - 1);
    ruleResult = null; originalRules = null; ruleStep = 0;
    syncPack(); showEvent(); redraw();
  }
  function tileForm() {
    const name = $("tile-name").value.trim();
    if (!name) throw new Error("Give the tile a name.");
    return { name, color: $("tile-color").value, weight: Number($("tile-weight").value),
      edges: $("tile-edges").value.trim().split(/\s+/),
      pixels: bitmapPixels.some(Boolean) ? bitmapPixels.slice() : undefined };
  }
  on("tiles-list", "change", () => { selectedTile = Number($("tiles-list").value); syncPack(); });
  click("tile-update", () => {
    const tiles = pack.tiles.slice();
    const tile = tileForm(), previous = tiles[selectedTile];
    tiles[selectedTile] = tile;
    const keepLearning = tile.edges.every((edge, i) => edge === previous.edges[i]);
    replacePack({ ...pack, tiles, adjacency: keepLearning ? pack.adjacency : undefined });
    status(keepLearning ? "Tile updated." : "Tile updated. The pack now uses explicit connectors.");
  });
  click("tile-add", () => {
    const tiles = [...pack.tiles, tileForm()];
    replacePack({ ...pack, tiles, adjacency: undefined });
    selectedTile = tiles.length - 1; syncPack(); status("Tile added.");
  });
  click("tile-rotate", () => {
    const turns = [...pack.tiles, A.rotateTile(tileForm())];
    replacePack({ ...pack, tiles: turns, adjacency: undefined });
    selectedTile = turns.length - 1; syncPack(); status("Rotated tile added.");
  });
  click("tile-remove", () => {
    const tiles = pack.tiles.filter((_, i) => i !== selectedTile);
    replacePack({ ...pack, tiles, adjacency: undefined });
    status("Tile removed.");
  });
  click("pack-save", () => jsonFile(pack, "atlas-pack.json"));
  on("pack-open", "change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 4_000_000) throw new Error("The tile pack exceeds 4 MB.");
    const next = A.validatePack(JSON.parse(await file.text()));
    if (next.grid !== project.grid) throw new Error("Switch the map grid to match this pack before loading.");
    replacePack(next); status("Tile pack loaded.");
  });
  on("learn", "change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 12_000_000) throw new Error("Choose an image under 12 MB.");
    const bitmap = await createImageBitmap(file);
    try {
      const size = clamp(Number($("sample-size").value) | 0, 2, 12);
      const sample = Object.assign(document.createElement("canvas"), { width: size, height: size });
      const g = sample.getContext("2d", { willReadFrequently: true });
      g.imageSmoothingEnabled = false; g.drawImage(bitmap, 0, 0, size, size);
      const pixels = g.getImageData(0, 0, size, size).data;
      const colors = [];
      for (let i = 0; i < pixels.length; i += 4) {
        const rgb = Array.from(pixels.subarray(i, i + 3), c =>
          (Math.round(c / 51) * 51).toString(16).padStart(2, "0"));
        colors.push("#" + rgb.join(""));
      }
      replacePack(A.learnImage(colors, size, size, project.grid, $("symmetry").checked,
        Number($("patch-size").value)));
      status("Learned " + pack.tiles.length + " patterns from the image.");
      solveRules();
    } finally { bitmap.close(); e.target.value = ""; }
  });

  function showEvent() {
    const end = ruleResult?.events.length || 0, event = ruleResult?.events[ruleStep - 1];
    $("event-seek").max = end; $("event-seek").value = ruleStep;
    if (ruleResult?.failure && ruleStep === end) {
      const { cell, source, removed } = ruleResult.failure;
      $("event-text").textContent = "Conflict: cell " + source + " removes all " + removed.length +
        " remaining options at cell " + cell + ". Check their opposite connectors.";
    } else if (event) {
      $("event-text").textContent = event.type === "collapse" ?
        "Cell " + event.cell + " chose " + pack.tiles[event.selected].name +
          " from " + event.options.map(i => pack.tiles[i].name).join(", ") + "." :
        "Cell " + event.source + " reduced cell " + event.cell + " to " + event.options.length + " options.";
    } else $("event-text").textContent = ruleResult ? "Start: every cell contains all tile options." : "";
    if (event?.type === "propagate" && !(ruleResult.failure && ruleStep === end)) {
      const names = ids => ids.map(i => pack.tiles[i].name).join(", ");
      $("event-text").textContent = "Blue neighbor (" + (event.source % ruleResult.size) + ", " +
        Math.floor(event.source / ruleResult.size) + ") rules out " + names(event.removed) +
        " at the gold cell: their touching edges cannot connect. Still possible: " + names(event.options) + ".";
    }
    const alternatives = event?.type === "collapse" && !originalRules ? event.options.filter(t => t !== event.selected) : [];
    $("alternate-tools").hidden = !alternatives.length && !originalRules;
    $("alternate-tile").replaceChildren(...alternatives.map(i => option(pack.tiles[i].name, i)));
    $("alternate-run").disabled = !alternatives.length;
    $("alternate-back").hidden = !originalRules;
    setEnabled("next-event", ruleStep < end);
    setEnabled("next-neighbor", !!ruleResult?.events.slice(ruleStep).some(e => e.type === "propagate"));
    redraw();
  }

  function solveAlternative(step, tile) {
    if (!Number.isInteger(step) || !Number.isInteger(tile)) return null;
    const event = ruleResult?.events[step - 1];
    if (event?.type !== "collapse" || !event.options.includes(tile) || event.selected === tile) return null;
    return A.solvePack(pack, ruleSeed, ruleResult.size, { cell: event.cell, tile, prefix: ruleResult.events.slice(0, step - 1) });
  }
  click("alternate-run", () => {
    if (originalRules) return;
    const tile = Number($("alternate-tile").value), alternate = solveAlternative(ruleStep, tile);
    if (!alternate) return;
    const event = ruleResult.events[ruleStep - 1];
    originalRules = { result: ruleResult, step: ruleStep, tile };
    ruleResult = alternate;
    ruleStep = ruleResult.events.length; showEvent();
    status("Alternative: " + pack.tiles[tile].name + " at cell " + event.cell + (ruleResult.failure ? " · contradiction." : " · solved."));
  });
  click("alternate-back", () => {
    if (!originalRules) return;
    ruleResult = originalRules.result; ruleStep = originalRules.step; originalRules = null; showEvent();
  });
  function solveRules() {
    originalRules = null;
    ruleSeed = project.seed;
    ruleResult = A.solvePack(pack, ruleSeed);
    ruleStep = 0;
    layers.add("pack"); $("layers").querySelector('[value="pack"]').checked = true;
    showEvent();
    status(ruleResult.failure ? "The sample found a contradiction. Scrub to the end to inspect it." :
      "Rules sample ready · " + ruleResult.events.length + " collapse and propagation events.");
  }
  click("rule-riverbank", () => {
    const sides = project.grid === "hex" ? 6 : 4;
    const tile = (name, color, edges) => ({ name, color, edges, weight: 1 });
    const land = Array(sides).fill("land"), river = Array(sides).fill("water");
    const banks = Array.from({ length: sides }, (_, i) =>
      tile("Bank " + (i + 1), "#cdad75", land.map((edge, j) => j === i ? "water" : edge)));
    replacePack({ version: 1, grid: project.grid, tiles: [tile("Grass", "#5f946d", land), tile("River", "#387eb3", river), ...banks] });
    solveRules();
    status("Riverbank rules loaded. Follow a blue neighbor to see why an edge fits. Undo restores your pack.");
  });
  click("next-neighbor", () => {
    const next = ruleResult?.events.findIndex((e, i) => i >= ruleStep && e.type === "propagate") ?? -1;
    if (next >= 0) { ruleStep = next + 1; showEvent(); }
  });
  click("solve-rules", solveRules);
  click("next-event", () => { if (ruleResult) { ruleStep++; showEvent(); } });
  on("event-seek", "input", () => { ruleStep = Number($("event-seek").value); showEvent(); });

  function seekShot(seconds) {
    $("time").value = seconds;
    const shot = A.shotAt(project.shots, seconds, { ...view, volume: 0 });
    if (shot) Object.assign(view, { x: shot.x, y: shot.y, zoom: shot.zoom, light: shot.light });
    redraw();
    return shot;
  }

  function refreshShots() {
    $("duration").value = project.duration; $("time").max = project.duration;
    $("keyframes").replaceChildren(...project.shots.map(shot => {
      const item = document.createElement("li");
      item.append(button(shot.time.toFixed(2) + "s · " + (shot.track || "all") + " · " + shot.ease,
        () => seekShot(shot.time)),
        button("×", () => {
          project.shots = project.shots.filter(s => s !== shot); refreshShots();
        }, "Remove keyframe at " + shot.time + " seconds"));
      return item;
    }));
    setEnabled("play-shot", project.shots.length > 0);
    setEnabled("film", project.shots.length > 0 && typeof MediaRecorder === "function");
  }

  function mixer() {
    if (audio) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    audio = new Audio();
    oscillator = audio.createOscillator();
    gain = audio.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 110 + (project.seed % 9) * 3;
    oscillator.connect(gain);
    gain.gain.value = 0;
    oscillator.start();
  }

  function mix(value) {
    if (!audio || !gain) return;
    gain.gain.setTargetAtTime(clamp(value || 0, 0, .8) * .28, audio.currentTime, .04);
  }

  function stopSequence() {
    if (!sequence) return;
    cancelAnimationFrame(sequence.frame);
    if (gain && audio) { mix(0); safely(() => gain.disconnect(audio.destination)); }
    sequence = null;
    $("play-shot").textContent = "Play sequence";
    redraw();
  }

  function playSequence() {
    if (sequence) { stopSequence(); return; }
    if (!project.shots.length) return;
    mixer();
    if (audio && gain) { gain.connect(audio.destination); audio.resume().catch(() => {}); }
    const start = performance.now();
    sequence = { frame: 0 };
    $("play-shot").textContent = "Stop sequence";
    function frame(now) {
      if (!sequence) return;
      const seconds = Math.min(project.duration, (now - start) / 1000);
      const shot = seekShot(seconds);
      if (shot) mix(shot.volume);
      if (seconds >= project.duration) stopSequence();
      else sequence.frame = requestAnimationFrame(frame);
    }
    sequence.frame = requestAnimationFrame(frame);
  }

  on("duration", "change", () => {
    project.duration = clamp(Number($("duration").value) || 6, 2, 30);
    project.shots = project.shots.filter(shot => shot.time <= project.duration);
    refreshShots();
  });
  on("time", "input", () => { stopSequence(); seekShot(Number($("time").value)); });
  click("keyframe", () => {
    const time = Number($("time").value), track = $("shot-track").value;
    const at = shot => shot.time === time && (shot.track || "all") === track;
    if (project.shots.length >= 120 && !project.shots.some(at))
      throw new Error("This project already contains 120 keyframes.");
    project.shots = project.shots.filter(shot => !at(shot));
    project.shots.push({ time, track, x: view.x, y: view.y, zoom: view.zoom,
      light: $("light").value, volume: Number($("volume").value), ease: $("ease").value });
    project.shots.sort((a, b) => a.time - b.time);
    refreshShots(); status("Shot captured at " + time.toFixed(2) + "s.");
  });
  click("play-shot", playSequence);

  click("film", async () => {
    if (recording) return;
    stopSequence();
    const image = Object.assign(document.createElement("canvas"), { width: 960, height: 640 });
    if (!image.captureStream || typeof MediaRecorder !== "function")
      throw new Error("Video recording is unavailable here. Open the offline editor in a browser with MediaRecorder.");
    const format = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4", "video/webm"]
      .find(type => MediaRecorder.isTypeSupported(type));
    if (!format) throw new Error("This browser does not expose a supported video encoder.");
    recording = true; $("film").disabled = true;
    const shots = A.copy(project.shots), duration = project.duration, camera = { ...view, volume: 0 };
    const stream = image.captureStream(24);
    let sink;
    try {
      mixer();
      if (audio && gain) {
        await audio.resume();
        sink = audio.createMediaStreamDestination();
        gain.connect(sink);
        stream.addTrack(sink.stream.getAudioTracks()[0]);
      }
      const recorder = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 3_000_000 });
      const chunks = [];
      const result = new Promise((resolve, reject) => {
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => resolve(new Blob(chunks, { type: format }));
        recorder.onerror = () => reject(new Error("Video encoder stopped unexpectedly."));
      });
      const g = image.getContext("2d", { alpha: false }), start = performance.now();
      const playback = A.simulation(project.routes);
      let lastTick = 0;
      render(g, image.width, image.height, A.shotAt(shots, 0, camera), false, playback);
      recorder.start();
      let frame;
      function record(now) {
        const t = Math.min(duration, (now - start) / 1000);
        const shot = A.shotAt(shots, t, camera), target = Math.floor(t / .26);
        while (lastTick < target) { A.simulate(playback, project.routes); lastTick++; }
        mix(shot.volume); render(g, image.width, image.height, shot, false, playback);
        status("Recording sequence " + t.toFixed(1) + " / " + duration + "s");
        if (t >= duration) recorder.stop();
        else frame = requestAnimationFrame(record);
      }
      frame = requestAnimationFrame(record);
      try {
        const blob = await result;
        if (!blob.size) throw new Error("The encoder produced an empty video.");
        download(blob, "atlas-sequence." + (format.includes("mp4") ? "mp4" : "webm"));
        status("Director sequence exported.");
      } finally { cancelAnimationFrame(frame); }
    } finally {
      if (sink && gain) { mix(0); gain.disconnect(sink); }
      stream.getTracks().forEach(track => track.stop());
      recording = false; refreshShots(); redraw();
    }
  });

  function refreshBranches() {
    $("branches").replaceChildren(...project.branches.map(branch => {
      const item = document.createElement("li");
      item.append(document.createTextNode((branch.parent ? "↳ " : "") + branch.name +
          (branch.id === branchParent ? " (current) " : " ")),
        button("Open", () => {
          branchParent = branch.id;
          replaceProject({ ...A.copy(branch.state), branches: project.branches });
          status("Opened branch " + branch.name + ".");
        }),
        button("Compare", () => compareBranch(branch)));
      return item;
    }));
  }

  function compareBranch(branch) {
    const { cx, cy } = chunkAt(), ox = cx * A.SIZE, oy = cy * A.SIZE;
    const cells = [];
    for (let y = oy; y < oy + A.SIZE; y++) for (let x = ox; x < ox + A.SIZE; x++) {
      const a = A.cellAt(project, x, y), b = A.cellAt(branch.state, x, y);
      if (a.ground !== b.ground || a.settlement !== b.settlement ||
          JSON.stringify(a.mask) !== JSON.stringify(b.mask)) cells.push({ x, y });
    }
    const changes = ["seed", "grid", "density", "routes", "waypoints", "chunks", "shots", "pack"]
      .filter(field => JSON.stringify(project[field]) !== JSON.stringify(branch.state[field]));
    difference = { cells };
    $("comparison").hidden = false;
    const current = $("current-map"), saved = $("branch-map");
    $("comparison-name").textContent = branch.name;
    thumb(project.seed, { cx, cy }, current.getContext("2d"), 0, 0, 108, project);
    thumb(branch.state.seed, { cx, cy }, saved.getContext("2d"), 0, 0, 108, branch.state);
    $("diff").textContent = branch.name + " · " + cells.length + " changed cells here" +
      (changes.length ? " · Changed: " + changes.join(", ") : "");
    redraw();
  }

  click("branch-add", () => {
    const name = $("branch-name").value.trim();
    if (!name) throw new Error("Enter a name for the branch.");
    if (project.branches.length >= 16) throw new Error("This project already contains 16 branches.");
    const id = (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + project.branches.length);
    project.branches.push({ id, name, parent: branchParent, state: projectSnapshot() });
    branchParent = id;
    $("branch-name").value = "";
    refreshBranches(); lab?.refresh(); status("Branch saved: " + name);
  });

  function replaceProject(value) {
    const next = A.validateProject(value);
    const rules = next.pack ? A.validatePack(next.pack) : A.defaultPack(next.grid);
    if (next !== project) offerExample = false;
    project = next; pack = rules; originalRules = null;
    drawing = project.waypoints.length > 0 || project.routes.length === 0;
    guidePan = false;
    quickPreview = null;
    selectedTile = 0; ruleResult = null; ruleStep = 0; difference = null;
    $("seed").value = project.seed; $("grid").value = project.grid;
    $("density").value = project.density; $("diff").textContent = ""; $("comparison").hidden = true;
    stopSequence(); clearPreview(); resetSimulation();
    labOverlay = null;
    refreshRoutes(); refreshBranches(); refreshShots(); syncPack(); showEvent(); lab?.refresh(true);
    if (simple) previewGuide(); else redraw();
  }

  click("open-project", () => $("open").click());
  click("save", () => {
    jsonFile(project, "world.atlas"); fileBaseline = JSON.stringify(project);
    fileKind = "File copy requested"; showDraft(draftPresent ? "Local draft" : "Current map");
    status("Project file requested. Finish saving it in your browser or save dialog.");
  });
  on("open", "change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 32_000_000) throw new Error("Projects must be under 32 MB.");
    const value = JSON.parse(await file.text());
    if (value?.format === "wfc-atlas-source") {
      project.source = A.validateSource(value);
      offerExample = false;
      refreshGuide();
      layers.add("source");
      $("layers").querySelector('[value="source"]').checked = true;
      Object.assign(view, { x: value.width / 2, y: value.height / 2, zoom: 1 });
      redraw();
      status("Imported " + value.mode + " as a terminal reference layer.");
    } else {
      branchParent = null;
      replaceProject(value); fileBaseline = JSON.stringify(project); fileKind = "Opened file";
      status("Opened " + file.name + ".");
    }
    e.target.value = "";
  });
  click("fork", () => jsonFile({ ...projectSnapshot(), branches: [] }, "world-fork.atlas"));

  function exportHtml(includeGallery) {
    const root = document.documentElement.cloneNode(true);
    root.querySelector("body").dataset.workspace = "simple";
    const body = root.querySelector("body");
    body.dataset.view = "edit"; delete body.dataset.recovered; delete body.dataset.brief;
    root.querySelector("#restore-draft").hidden = true;
    root.querySelector("#switch-world").hidden = true;
    root.querySelector("#brief-actions").hidden = true;
    root.querySelector("#brief").open = false;
    root.querySelector("#draft-status").textContent = "";
    root.querySelector("#scene-list").replaceChildren(); // thumbnails are already in the optional catalog
    if (!includeGallery) root.querySelector("#world-catalog").textContent = "[]";
    const workspace = root.querySelector("#workspace");
    workspace.textContent = "Studio tools";
    workspace.setAttribute("aria-pressed", "false");
    const data = root.querySelector("#atlas-data");
    data.textContent = JSON.stringify({ project, view, layers: [...layers], tick: sim.tick,
      ruleStep: ruleResult ? ruleStep : null, ruleSeed: ruleResult ? ruleSeed : null,
      ruleBranch: ruleResult && originalRules ? { step: originalRules.step, tile: originalRules.tile } : null })
      .replace(/</g, "\\u003c");
    download(new Blob(["<!doctype html>\n" + root.outerHTML], { type: "text/html" }), "world-atlas.html");
    status((includeGallery ? "Full gallery HTML" : "Project-only HTML") + " is ready, with your map and replay.");
  }
  click("share-html", () => exportHtml(false));
  click("share-gallery", () => exportHtml(true));

  function thumb(seed, at, g, x, y, size, world = project) {
    const draft = { ...world, seed }, unit = size / A.SIZE;
    for (let row = 0; row < A.SIZE; row++) for (let col = 0; col < A.SIZE; col++) {
      g.fillStyle = A.PALETTE[A.cellAt(draft, at.cx * A.SIZE + col, at.cy * A.SIZE + row).ground];
      g.fillRect(x + col * unit, y + row * unit, unit + .2, unit + .2);
    }
  }

  let batchSource = null, batchChunk = null;
  click("batch", async () => {
    if ($("batch").disabled) return;
    $("batch").disabled = true;
    try {
      const count = clamp(Number($("batch-count").value) | 0, 2, 250);
      batchSource = A.copy(project); batchChunk = chunkAt();
      const { cx, cy } = batchChunk;
      status("Ranking " + count + " seeds…");
      benchmark = [];
      for (let start = 0; start < count; start += 4) {
        await new Promise(resolve => setTimeout(resolve, 0));
        benchmark.push(...A.batch(batchSource, Math.min(4, count - start), cx * A.SIZE, cy * A.SIZE, start, N.regenerate));
        status("Ranked " + Math.min(count, start + 4) + " / " + count + " seeds…");
      }
      benchmark.sort((a, b) => b.score - a.score || a.seed - b.seed);
      $("batch-results").replaceChildren(...benchmark.slice(0, 8).map(entry =>
        button(entry.seed + " · " + entry.score.toFixed(3), () => regenerate(entry.seed))));
      setEnabled("batch-save", benchmark.length > 0);
      setEnabled("contact-sheet", benchmark.length > 0);
      status(benchmark.length + " of " + count + " seeds passed saved route constraints.");
    } finally { $("batch").disabled = false; }
  });
  click("batch-save", () => jsonFile({ seed: batchSource.seed, chunk: batchChunk, ranked: benchmark }, "atlas-ranked.json"));
  click("contact-sheet", () => {
    const entries = benchmark.slice(0, 24);
    if (!entries.length) return;
    const image = Object.assign(document.createElement("canvas"), { width: 720, height: Math.ceil(entries.length / 4) * 185 });
    const g = image.getContext("2d");
    g.fillStyle = "#17202a"; g.fillRect(0, 0, image.width, image.height);
    entries.forEach((entry, i) => {
      const x = i % 4 * 180 + 10, y = Math.floor(i / 4) * 185 + 10;
      thumb(entry.seed, batchChunk, g, x, y, 160, batchSource);
      g.fillStyle = "#f3f3e8"; g.font = "13px monospace";
      g.fillText(entry.seed + " · " + entry.score.toFixed(3), x, y + 174);
    });
    image.toBlob(blob => { if (blob) download(blob, "atlas-contact-sheet.png"); }, "image/png");
  });

  // A store-only ZIP keeps the map and its relative tileset image together.
  function zip(files) {
    const encode = new TextEncoder(), sections = [], central = [];
    let offset = 0, centralSize = 0;
    function header(size, signature) {
      const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
      view.setUint32(0, signature, true);
      return { bytes, u16: (at, value) => view.setUint16(at, value, true),
        u32: (at, value) => view.setUint32(at, value >>> 0, true) };
    }
    for (const [name, data] of files) {
      const filename = encode.encode(name);
      let crc = -1;
      for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
      crc ^= -1;
      const entry = header(30, 0x04034b50);
      entry.u16(4, 20); entry.u16(12, 33); entry.u32(14, crc);
      entry.u32(18, data.length); entry.u32(22, data.length); entry.u16(26, filename.length);
      sections.push(entry.bytes, filename, data);
      const listing = header(46, 0x02014b50);
      listing.u16(4, 20); listing.u16(6, 20); listing.u16(14, 33); listing.u32(16, crc);
      listing.u32(20, data.length); listing.u32(24, data.length); listing.u16(28, filename.length);
      listing.u32(42, offset); central.push(listing.bytes, filename);
      offset += entry.bytes.length + filename.length + data.length;
      centralSize += listing.bytes.length + filename.length;
    }
    const end = header(22, 0x06054b50);
    end.u16(8, files.length); end.u16(10, files.length);
    end.u32(12, centralSize); end.u32(16, offset);
    return new Blob([...sections, ...central, end.bytes], { type: "application/zip" });
  }

  click("tiled", async () => {
    const { cx, cy } = chunkAt();
    const map = A.tiled(project, cx * A.SIZE, cy * A.SIZE);
    const tiles = Object.assign(document.createElement("canvas"), { width: 96, height: 16 });
    const g = tiles.getContext("2d");
    [...A.PALETTE, "#fa867c"].forEach((color, index) => {
      g.fillStyle = color;
      g.fillRect(index * 16, 0, 16, 16);
    });
    const png = await new Promise(resolve => tiles.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not encode the tileset.");
    download(zip([
      ["atlas-map.tmj", new TextEncoder().encode(JSON.stringify(map, null, 2))],
      ["atlas-tiles.png", new Uint8Array(await png.arrayBuffer())]
    ]), "atlas-tiled.zip");
    status("Tiled map and PNG tileset exported together.");
  });

  function tab(name) {
    document.body.dataset.panel = name;
    $("tabs").querySelectorAll("[data-tab]").forEach(b => {
      $(b.dataset.tab).hidden = b.dataset.tab !== name;
      b.setAttribute("aria-pressed", String(b.dataset.tab === name));
    });
    $("advanced-tabs").querySelectorAll("[data-advanced]").forEach(b => {
      const selected = name === "advanced-panel" && b.dataset.advanced === advancedPanel;
      $(b.dataset.advanced).hidden = !selected;
      b.setAttribute("aria-pressed", String(selected));
    });
    if (name === "route") {
      tool = "waypoint"; canvas.dataset.pan = "false";
      $("tools").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
    }
    redraw();
  }
  let advancedPanel = "tiles";
  on("tabs", "click", e => { const t = e.target.closest("[data-tab]"); if (t) tab(t.dataset.tab); });
  on("advanced-tabs", "click", e => {
    const t = e.target.closest("[data-advanced]"); if (t) { advancedPanel = t.dataset.advanced; tab("advanced-panel"); }
  });
  $("pin-tile").replaceChildren(...A.TERRAIN.map((tile, i) => option(tile, i)));
  new ResizeObserver(redraw).observe(canvas);
  lab = AtlasLabUI.attach({ $, on, click, button, status, redraw, routeOptions,
    project: () => project, replaceProject, setZoom, file: jsonFile,
    center: () => ({ x: Math.round(view.x), y: Math.round(view.y) }),
    origin: () => { const { cx, cy } = chunkAt(); return { x: cx * A.SIZE, y: cy * A.SIZE }; },
    focus: (x, y) => { view.x = x; view.y = y; redraw(); },
    overlay: value => { labOverlay = value; redraw(); },
    archive: (files, name) => download(zip(Object.entries(files).map(([path, contents]) =>
      [path, new TextEncoder().encode(contents)])), name)
  });
  // Reopen the visitor's own local working copy. Shared exports always open their embedded state first.
  let recovered = null;
  try {
    const text = localStorage.getItem(draftKey);
    if (text && embedded && text !== currentText) {
      offeredDraft = A.validateProject(JSON.parse(text)); $("restore-draft").hidden = false;
    } else if (text && !embedded) recovered = A.validateProject(JSON.parse(text));
  } catch { /* file URLs/private modes may not provide storage; manual save still works */ }
  if (recovered) {
    project = recovered; currentText = JSON.stringify(project); draftPresent = true;
    document.body.dataset.recovered = "true"; showDraft("Recovered your local draft");
  }
  if (!recovered) showDraft(embedded ? "Embedded map" : "New map");
  controls();
  replaceProject(project);
  if (embedded?.view && Number.isFinite(embedded.view.x) && Number.isFinite(embedded.view.y) &&
      Number.isFinite(embedded.view.zoom)) Object.assign(view, embedded.view);
  if (Array.isArray(embedded?.layers)) {
    layers.clear(); embedded.layers.forEach(layer => layers.add(layer));
    $("layers").querySelectorAll("input").forEach(input => { input.checked = layers.has(input.value); });
  }
  if (Number.isInteger(embedded?.ruleStep)) {
    ruleSeed = Number.isSafeInteger(embedded.ruleSeed) ? embedded.ruleSeed : project.seed;
    ruleResult = A.solvePack(pack, ruleSeed);
    const branch = embedded.ruleBranch, alternate = solveAlternative(branch?.step, branch?.tile);
    if (alternate) {
      originalRules = { result: ruleResult, step: branch.step, tile: branch.tile };
      ruleResult = alternate;
    }
    ruleStep = clamp(embedded.ruleStep, 0, ruleResult.events.length);
    showEvent();
  }
  if (Number.isInteger(embedded?.tick) && embedded.tick > 0) {
    for (let i = 0; i < Math.min(embedded.tick, 5000); i++) A.simulate(sim, project.routes);
    syncSimulation();
  }
  tab("route"); redraw();
})();
