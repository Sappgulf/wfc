#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const readline = require("node:readline/promises");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const A = require("./engine");
const N = require("./network");
const V = require("./volume");
const L = require("./lab");

const ROOT = path.resolve(__dirname, "..");
const HELP = `WFC Atlas terminal
  map [x y size]                 display the current world
  stats                         report project and saved network status
  open FILE.atlas | save FILE.atlas
  import FILE.geojson [x y]      fit local geography into a chunk
  waypoint X Y [X Y ...]        place or replace ordered stations
  mask X Y TOOL [TILE]          block, reserve, prefer, pin, erase, gradient,
                                sketch-coast, sketch-street, sketch-district
  solve [rail|road] [surface|bridge|tunnel] [double]
  seed NUMBER                  regenerate and verify all saved goals
  timetable [interval]         dispatch rail services and show capacity
  event flood|closure|development X Y [radius] [apply]
  scenario dungeon|dispatch|flood
  pipeline [recipe.json]       run the project recipe
  volume station|tower|bridge|cave FILE.obj
  benchmark                    compare A* and Dijkstra on current waypoints
  desktop                      open this exact project in the macOS editor
  help | quit

Run directly with ./wfc --atlas [FILE.atlas] [--command "stats"].
Quote paths containing spaces.`;

function readJSON(file, max = 32_000_000) {
  if (fs.statSync(file).size > max) throw new Error("File exceeds the input size limit.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function atomic(file, content) {
  const destination = path.resolve(file);
  const temp = path.join(path.dirname(destination), "." + path.basename(destination) + "." + randomUUID());
  try {
    fs.writeFileSync(temp, content, { mode: 0o600, flag: "wx" });
    fs.renameSync(temp, destination);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function parse(line) {
  const args = [];
  let word = "", quote = null, started = false;
  for (let offset = 0; offset < line.length; offset++) {
    const c = line[offset];
    if (c === "\\" && quote !== "'") {
      if (++offset >= line.length) throw new Error("Incomplete escape.");
      word += line[offset]; started = true; continue;
    }
    if (quote) {
      if (quote === c) quote = null; else word += c;
    } else if (c === "'" || c === '"') { quote = c; started = true; }
    else if (/\s/.test(c)) {
      if (started) args.push(word);
      word = ""; started = false;
    } else { word += c; started = true; }
  }
  if (quote) throw new Error("Unclosed quote.");
  if (started) args.push(word);
  return args;
}

function integer(text, note, min = -10000, max = 10000) {
  const value = Number(text);
  if (!text?.trim() || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error("Expected " + note + " between " + min + " and " + max + ".");
  return value;
}

function desktop(world) {
  if (process.platform !== "darwin") throw new Error("Build the browser editor with make atlas on this platform.");
  const build = path.join(ROOT, ".atlas-build");
  const template = path.join(build, "atlas.html"), executable = path.join(build, "wfc-atlas");
  if (!fs.existsSync(template) || !fs.existsSync(executable))
    throw new Error("Build the desktop editor with make atlas .atlas-build/wfc-atlas first.");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "wfc-atlas-desktop-"));
  const target = path.join(directory, "project.html"), source = fs.readFileSync(template, "utf8");
  const embedded = JSON.stringify({ project: world }).replace(/</g, "\\u003c");
  const marker = '<script id="atlas-data" type="application/json">null</script>';
  if (!source.includes(marker)) throw new Error("Rebuild Atlas before opening the desktop project.");
  atomic(target, source.replace(marker, () => marker.replace("null", () => embedded)));
  const child = spawn(executable, [target, path.join(ROOT, "wfc")], { stdio: "ignore" });
  child.once("error", error => { console.error(error.message); fs.rmSync(directory, { recursive: true, force: true }); });
  child.once("exit", () => fs.rmSync(directory, { recursive: true, force: true }));
  child.unref();
  console.log("Opened editable Atlas snapshot. Save to a .atlas file to carry changes between interfaces.");
}

function worldMap(project, x, y, size) {
  const markers = new Map();
  for (const route of project.routes) for (const p of route.path)
    markers.set(A.key(p.x, p.y), route.kind === "rail" ? "=" : "+");
  project.waypoints.forEach((p, i) => markers.set(A.key(p.x, p.y), (i + 1).toString(36)));
  const lines = [];
  for (let row = y; row < y + size; row++) {
    let line = project.grid === "hex" && row % 2 ? " " : "";
    for (let col = x; col < x + size; col++) {
      const p = A.cellAt(project, col, row);
      line += markers.get(A.key(col, row)) || (p.mask.block ? "X" : p.settlement ? "^" : "~,.T#"[p.ground]);
    }
    lines.push(line);
  }
  return lines.join("\n");
}

async function main(args) {
  let savePath, world = A.newProject(), live = true;
  const commands = [];
  if (args[0] && !args[0].startsWith("-")) {
    savePath = args.shift();
    world = A.validateProject(readJSON(savePath));
  }
  while (args.length) {
    const flag = args.shift();
    if (flag === "--command" && args.length) commands.push(args.shift());
    else if (flag === "--desktop") commands.push("desktop");
    else if (flag === "--help") { console.log(HELP); return; }
    else throw new Error("Unknown argument: " + flag);
  }
  const pipelineCache = new Map();
  function dispatch(line) {
    const [command, ...parts] = parse(line);
    const coord = (index, otherwise = 0) => parts[index] === undefined ? otherwise : integer(parts[index], "coordinate");
    if (!command) return;
    switch (command) {
      case "help": console.log(HELP); return;
      case "quit": case "q": live = false; return;
      case "map": console.log(worldMap(world, coord(0), coord(1),
        parts[2] === undefined ? 24 : integer(parts[2], "size", 4, 60))); return;
      case "stats": {
        const verified = world.goal && N.verify(world.routes, world.goal);
        console.log(JSON.stringify({ version: world.version, seed: world.seed,
          grid: world.grid, pins: Object.values(world.masks).filter(m => Number.isInteger(m.tile)).length,
          routes: world.routes.length, services: world.services?.length || 0,
          goal: verified ? verified.ok ? "verified" : "broken" : "none" }));
        return;
      }
      case "open": {
        if (!parts[0]) throw new Error("Choose an Atlas project file.");
        const next = A.validateProject(readJSON(parts[0]));
        world = next; savePath = parts[0]; console.log("Opened " + savePath); return;
      }
      case "save": {
        const destination = parts[0] || savePath;
        if (!destination) throw new Error("Choose a destination.");
        atomic(destination, JSON.stringify(A.validateProject(world), null, 2) + "\n");
        savePath = destination; console.log("Saved " + savePath); return;
      }
      case "import": {
        if (!parts[0]) throw new Error("Choose a GeoJSON file.");
        const loaded = L.geography(world, readJSON(parts[0], 8_000_000), coord(1), coord(2));
        const next = N.regenerate(loaded.project, world.seed);
        if (next.errors.length) throw new Error("Geography would break a saved route.");
        world = next.project; console.log("Imported " + loaded.painted + " cells."); return;
      }
      case "waypoint": {
        if (!parts.length || parts.length % 2 || parts.length > 64) throw new Error("Supply pairs of x and y coordinates.");
        const values = parts.map(p => integer(p, "coordinate")), points = [];
        for (let i = 0; i < values.length; i += 2) points.push({ x: values[i], y: values[i + 1] });
        world = { ...world, waypoints: points }; console.log(points.length + " waypoints."); return;
      }
      case "mask": {
        const tool = parts[2];
        if (!["block", "reserve", "prefer", "pin", "erase", "gradient",
          "sketch-coast", "sketch-street", "sketch-district"].includes(tool))
          throw new Error("Choose a brush from help.");
        const draft = { ...world, masks: A.copy(world.masks) };
        A.paint(draft, coord(0), coord(1), 0, tool, tool === "pin" ? integer(parts[3], "tile", 0, 4) : 0, 1);
        const next = N.regenerate(draft, world.seed);
        if (next.errors.length) throw new Error("Mask would break a saved route.");
        world = next.project; console.log("Mask applied."); return;
      }
      case "solve": {
        const goal = { kind: parts[0] || "rail", level: parts[1] || "bridge",
          stations: world.waypoints, redundant: parts[2] === "double" };
        const result = N.solve(world, goal);
        if (!result.ok) throw new Error(result.reason);
        const routes = [...world.routes.filter(r => !r.goal), ...result.routes];
        world = A.validateProject(N.rebindServices({ ...world, goal, routes }, world.routes));
        console.log("Verified " + result.routes.length + " routes connecting " + goal.stations.length + " stations."); return;
      }
      case "seed": {
        const seed = integer(parts[0], "seed", -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
        const result = N.regenerate(world, seed);
        if (result.errors.length) throw new Error(result.errors[0].result.reason || "Seed violates the saved route goal.");
        world = result.project; console.log("Regenerated seed " + world.seed); return;
      }
      case "timetable": {
        const interval = parts.length ? integer(parts[0], "interval", 1, 500) : 20;
        const configured = !parts.length && world.services?.length ? world.services :
          world.routes.flatMap((r, i) => r.kind === "rail" ?
            [{ route: i, interval, start: i % 4, capacity: 40 }] : []).slice(0, 24);
        const report = N.timetable(world.routes, configured);
        world = { ...world, services: configured };
        console.log(report.complete + " trips · " + report.missed + " missed · " +
          report.delay + " delay ticks · " + report.capacity + " seats"); return;
      }
      case "event": {
        const r = N.disruption(world, parts[0], { x: coord(1), y: coord(2) }, coord(3, 2));
        if (!r.ok) throw new Error(r.failures.map(f => f.reason).join("; "));
        if (parts[4] === "apply") world = N.rebindServices(r.project, world.routes);
        console.log(r.affected.length + " affected · repair available"); return;
      }
      case "scenario": {
        const result = L.scenario(world, parts[0], 0, 0);
        if (!result.ok) throw new Error(result.reason);
        console.log(JSON.stringify(result)); return;
      }
      case "pipeline": {
        const recipe = parts[0] ? readJSON(parts[0]) : world.recipe || L.defaultRecipe();
        const result = L.pipeline(world, recipe, { x: 0, y: 0 }, pipelineCache);
        world = { ...world, recipe };
        console.log(JSON.stringify({ trace: result.trace, routes: result.map.routes.length })); return;
      }
      case "volume": {
        if (!parts[1]?.endsWith(".obj")) throw new Error("Choose a .obj destination.");
        const result = V.solve(world, { mode: parts[0] });
        const model = V.geometry(result);
        atomic(parts[1], model.mesh); atomic(parts[1].slice(0, -4) + "-collision.obj", model.collision);
        console.log("Exported geometry and collision."); return;
      }
      case "benchmark":
        if (world.waypoints.length < 2) throw new Error("Place at least two waypoints.");
        console.table(L.benchmark(world, world.waypoints, { kind: "rail", level: "bridge" })); return;
      case "desktop": desktop(world); return;
      default: throw new Error("Unknown command. Type help.");
    }
  }
  if (commands.length) {
    for (const command of commands) { if (!live) break; dispatch(command); }
  }
  if (commands.length && !process.stdin.isTTY || !live) return;
  if (process.stdin.isTTY) {
    console.log("WFC Atlas · " + (savePath || "new project"));
    if (!commands.includes("desktop")) console.log("Type desktop to open the map editor.");
    console.log("Type map for a terminal preview, help for commands, or quit to exit.");
  }
  const input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  try {
    if (process.stdin.isTTY) {
      input.setPrompt("atlas> "); input.prompt();
    }
    for await (const line of input) {
      try { dispatch(line); }
      catch (error) {
        console.error(error.message);
        if (!process.stdin.isTTY) process.exitCode = 1;
      }
      if (!live) break;
      if (process.stdin.isTTY) input.prompt();
    }
  } finally { input.close(); }
}

main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
