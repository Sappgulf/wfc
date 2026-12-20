// Six-face constraint propagation with bounded backtracking.
const AtlasVolume = ((A) => {
  "use strict";

  const TILES = [
    { name: "air", load: false, support: false, solid: false },
    { name: "foundation", load: false, support: true, solid: true },
    { name: "pillar", load: true, support: true, solid: true },
    { name: "floor", load: true, support: false, solid: true },
    { name: "span", load: false, support: false, solid: true, west: 1, east: 2 },
    { name: "west-abutment", load: true, support: false, solid: true, east: 1 },
    { name: "east-abutment", load: true, support: false, solid: true, west: 2 }
  ];
  const AIR = 0, FOUNDATION = 1, PILLAR = 2, FLOOR = 3, SPAN = 4, WEST = 5, EAST = 6;
  const DELTA = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const mask = (...tiles) => tiles.reduce((bits, t) => bits | 1 << t, 0);
  const each = bits => TILES.map((_, i) => i).filter(i => bits & (1 << i));

  function compatible(a, b, direction) {
    if (direction === 4) return !b.load || a.support;
    if (direction === 5) return !a.load || b.support;
    if (direction === 0) return (a.east || 0) === (b.west || 0);
    if (direction === 1) return (a.west || 0) === (b.east || 0);
    return true;
  }
  const COMPATIBLE = TILES.map(a => DELTA.map((_, direction) =>
    TILES.reduce((bits, b, i) => compatible(a, b, direction) ? bits | (1 << i) : bits, 0)));

  function solve(project, { mode = "station", width = 8, height = 8, depth = 4, ox = 0, oy = 0 } = {}) {
    if (![width, height, depth].every(Number.isInteger) ||
        width < 5 || width > 14 || height < 5 || height > 14 || depth < 3 || depth > 8 ||
        !["station", "bridge", "tower", "cave"].includes(mode))
      throw new Error("Use a 5–14 by 5–14 volume with 3–8 levels.");
    const plane = width * height, cells = plane * depth;
    const id = (x, y, z) => z * plane + y * width + x;
    const list = Uint8Array.from({ length: cells }, (_, i) => {
      const z = Math.floor(i / plane), x = i % width, y = Math.floor(i / width) % height;
      if (!z) return A.cellAt(project, ox + x, oy + y).ground === 0 ? mask(AIR) : mask(FOUNDATION);
      return mask(AIR, PILLAR, FLOOR);
    });
    const cx = Math.floor(width / 2), cy = Math.floor(height / 2);
    const fixed = (x, y, z, tile) => { list[id(x, y, z)] = mask(tile); };
    if (mode === "tower") {
      fixed(cx, cy, 0, FOUNDATION);
      fixed(cx, cy, depth - 1, FLOOR);
      fixed(cx + 1, cy, 0, FOUNDATION);
      fixed(cx + 1, cy, depth - 1, FLOOR);
    } else if (mode === "station") {
      for (let x = cx - 1; x <= cx + 1; x++) {
        fixed(x, cy, 0, FOUNDATION);
        fixed(x, cy, 2, FLOOR);
      }
    } else if (mode === "bridge") {
      fixed(cx - 1, cy, 0, FOUNDATION); fixed(cx + 1, cy, 0, FOUNDATION);
      fixed(cx - 1, cy, 1, WEST); fixed(cx, cy, 1, SPAN); fixed(cx + 1, cy, 1, EAST);
      fixed(cx, cy, 0, AIR);
    } else {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let x = cx - 1; x <= cx + 1; x++) {
          fixed(x, y, 0, FOUNDATION);
          fixed(x, y, 1, AIR); fixed(x, y, 2, AIR);
        }
      }
    }

    const neighbors = Array.from({ length: cells }, (_, index) => {
      const x = index % width, y = Math.floor(index / width) % height, z = Math.floor(index / plane);
      return DELTA.map(([dx, dy, dz]) => {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        return nx < 0 || ny < 0 || nz < 0 || nx >= width || ny >= height || nz >= depth ?
          -1 : id(nx, ny, nz);
      });
    });
    const stats = { decisions: 0, propagation: 0, peakDomains: cells };
    function propagate(domains, queue) {
      while (queue.length) {
        const index = queue.pop(), options = each(domains[index]);
        for (const [direction, next] of neighbors[index].entries()) {
          if (next < 0) continue;
          const possible = options.reduce((bits, tile) => bits | COMPATIBLE[tile][direction], 0);
          const intersect = domains[next] & possible;
          if (!intersect) return false;
          if (intersect === domains[next]) continue;
          domains[next] = intersect;
          queue.push(next); stats.propagation++;
        }
      }
      return true;
    }
    function decision(domains, depth) {
      let best = -1, score = Infinity;
      for (let i = 0; i < cells; i++) {
        if ((domains[i] & (domains[i] - 1)) === 0) continue;
        const rank = each(domains[i]).length + A.hash(project.seed, i, 7) * .25;
        if (rank < score) { best = i; score = rank; }
      }
      if (best < 0) return domains;
      const options = each(domains[best]);
      options.sort((a, b) => {
        const rank = tile => A.hash(project.seed + best, tile, depth) - (tile === AIR ? .75 : 0);
        return rank(a) - rank(b);
      });
      for (const tile of options) {
        if (++stats.decisions > 6 * cells) return null;
        const draft = domains.slice();
        stats.peakDomains = Math.max(stats.peakDomains, (depth + 2) * cells);
        draft[best] = 1 << tile;
        if (!propagate(draft, [best])) continue;
        const result = decision(draft, depth + 1);
        if (result) return result;
      }
      return null;
    }
    const solved = propagate(list, [...list.keys()]) && decision(list, 0);
    return { ok: !!solved, mode, width, height, depth, stats,
      tiles: solved ? Array.from(solved, bits => Math.log2(bits)) : [],
      reason: solved ? null : "The volume has conflicting support or connector constraints." };
  }

  function geometry(volume) {
    if (!volume.ok) throw new Error("Solve a volume before exporting it.");
    const { width, height, depth, tiles } = volume;
    const occupied = (x, y, z) => x >= 0 && y >= 0 && z >= 0 &&
      x < width && y < height && z < depth && TILES[tiles[(z * height + y) * width + x]].solid;
    const corners = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
    const faces = [[1,2,6,5],[0,4,7,3],[2,3,7,6],[0,1,5,4],[4,5,6,7],[0,3,2,1]];
    const out = ["# WFC Atlas volume", "o world"], collision = ["# WFC Atlas collision"];
    let visualVertex = 1, colliderVertex = 1;
    for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!occupied(x, y, z)) continue;
      const vertex = corner => "v " + [x + corner[0], z + corner[2], -(y + corner[1])].join(" ");
      // Closed, individually named boxes can be imported as convex colliders.
      collision.push("o collision_" + [x, y, z].join("_"), ...corners.map(vertex));
      for (const face of faces) collision.push("f " + face.map(i => colliderVertex + i).join(" "));
      colliderVertex += corners.length;
      for (const [side, face] of faces.entries()) {
        const [dx, dy, dz] = DELTA[side];
        if (occupied(x + dx, y + dy, z + dz)) continue;
        out.push(...face.map(i => vertex(corners[i])));
        out.push("f " + [0, 1, 2, 3].map(i => visualVertex + i).join(" "));
        visualVertex += face.length;
      }
    }
    return { mesh: out.join("\n") + "\n", collision: collision.join("\n") + "\n" };
  }

  return { solve, geometry, TILES, compatible, DELTA };
})(typeof module === "object" ? require("./engine.js") : Atlas);
if (typeof module === "object") module.exports = AtlasVolume;
