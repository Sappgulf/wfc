// WFC renders the sheets. The player schedules their frames and owns transport.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const scenes = JSON.parse($("world-catalog").textContent);
  if (!scenes.length) {
    $("open-watch").hidden = true;
    $("share-gallery").disabled = true;
    document.body.dataset.view = "edit";
    $("open-editor").setAttribute("aria-pressed", "true");
    return;
  }
  const canvas = $("scene-canvas");
  const context = canvas.getContext("2d", { alpha: false });
  const viewport = document.querySelector(".scene-viewport");
  const FRAME_COUNT = 32, FIRST_IDLE = 8, FRAME_MS = 84, AUTO_MS = 12_000;
  const decoded = new Map();
  let selected = Math.max(0, scenes.findIndex(scene => scene.name === "aurora"));
  let look = 0, frame = 0, playing = true, auto = false, active = false;
  let image = null, request = 0, tick = 0, accumulated = 0, timeInWorld = 0, previous = null;
  const renderer = window.webkit?.messageHandlers?.renderWorld;
  let pendingSeed = null, selectedSource = null;
  if (renderer) $("scene-look").textContent = "New seed";

  const title = name => name.charAt(0).toUpperCase() + name.slice(1);
  const families = { carve: "Labyrinth", connector: "Pattern", field: "Atmosphere" };
  const words = scene => (scene.name + " " + scene.description + " " + (families[scene.family] || scene.family)).toLowerCase();

  function draw(blend = 0) {
    if (!image) return;
    const { width, height } = canvas;
    function paint(index) {
      context.drawImage(image, index % 8 * width, Math.floor(index / 8) * height,
        width, height, 0, 0, width, height);
    }
    paint(frame);
    if (blend > 0) {
      context.globalAlpha = blend;
      paint(frame + 1 === FRAME_COUNT ? FIRST_IDLE : frame + 1);
      context.globalAlpha = 1;
    }
    if (Number($("scene-seek").value) !== frame) $("scene-seek").value = frame;
  }

  function installFrame(loaded) {
    image = loaded;
    schedule();
    canvas.width = loaded.naturalWidth / 8;
    canvas.height = loaded.naturalHeight / 4;
    frame = playing ? 0 : FIRST_IDLE;
    // Letterbox glow uses a color from the actual scene, not a generic filter.
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const sample = c.getContext("2d", { willReadFrequently: true });
    sample.drawImage(loaded, 0, canvas.height * 2, canvas.width, canvas.height, 0, 0, 1, 1);
    const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
    viewport.style.setProperty("--scene-tint", r + " " + g + " " + b);
    draw();
  }

  function source(scene, variant) {
    const key = scene.name + ":" + variant.seed;
    if (decoded.has(key)) {
      const cached = decoded.get(key);
      decoded.delete(key);
      decoded.set(key, cached);
      return cached;
    }
    const promise = new Promise((resolve, reject) => {
      const bitmap = new Image();
      bitmap.onload = () => resolve(bitmap);
      bitmap.onerror = reject;
      bitmap.src = "data:image/png;base64," + variant.png;
    });
    if (decoded.size >= 7) decoded.delete(decoded.keys().next().value);
    decoded.set(key, promise);
    promise.catch(() => decoded.delete(key));
    return promise;
  }

  function refreshSelected() {
    for (const button of $("scene-list").querySelectorAll("[data-world]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.world) === selected));
    }
  }

  async function choose(index, variant = 0) {
    selected = (index + scenes.length) % scenes.length;
    look = variant;
    const scene = scenes[selected], take = scene.looks[look], id = ++request;
    selectedSource = take.source;
    previous = null;
    accumulated = timeInWorld = 0;
    $("scene-name").textContent = title(scene.name);
    $("scene-description").textContent = title(scene.description);
    $("scene-seed").textContent = "Seed " + take.seed;
    $("scene-message").textContent = "Loading world…";
    $("scene-seek").disabled = true;
    pendingSeed = null;
    $("scene-look").disabled = !renderer && scene.looks.length < 2;
    refreshSelected();
    image = null;
    context.fillStyle = "#090e18";
    context.fillRect(0, 0, canvas.width, canvas.height);
    try {
      const loaded = await source(scene, take);
      if (id !== request) return;
      installFrame(loaded);
      $("scene-seek").disabled = false;
      $("scene-message").textContent = "";
      // Loading the next two sheets bounds the cache while keeping navigation quick.
      for (const offset of [1, -1]) {
        const neighbor = scenes[(selected + offset + scenes.length) % scenes.length];
        source(neighbor, neighbor.looks[0]).catch(() => {});
      }
    } catch {
      if (id === request) $("scene-message").textContent = "This world couldn’t load. Choose another from the list.";
    }
  }

  function listWorlds() {
    const query = $("scene-search").value.trim().toLowerCase();
    const list = $("scene-list");
    list.replaceChildren(...scenes.flatMap((scene, index) => {
      if (!words(scene).includes(query)) return [];
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.world = index;
      const name = document.createElement("strong");
      name.textContent = title(scene.name);
      const family = document.createElement("small");
      family.textContent = families[scene.family] || scene.family;
      family.setAttribute("aria-hidden", "true");
      const caption = document.createElement("span");
      caption.append(name, family);
      if (scene.thumb) {
        const thumb = document.createElement("img");
        thumb.alt = "";
        thumb.width = 64;
        thumb.height = 36;
        thumb.loading = "lazy";
        thumb.src = "data:image/png;base64," + scene.thumb;
        button.append(thumb);
      }
      button.append(caption);
      button.addEventListener("click", () => choose(index));
      return [button];
    }));
    $("scene-count").textContent = query ? list.childElementCount + " of " + scenes.length : scenes.length;
    $("scene-no-results").hidden = list.childElementCount !== 0;
    refreshSelected();
  }

  function play(value) {
    playing = value;
    schedule();
    previous = null;
    $("scene-play").textContent = value ? "Pause" : "Play";
  }

  function schedule() {
    cancelAnimationFrame(tick);
    tick = active && playing && image && !document.hidden ? requestAnimationFrame(advance) : 0;
    previous = null;
  }
  document.addEventListener("visibilitychange", schedule);
  function advance(now) {
    tick = 0;
    if (!active || !playing || document.hidden || !image) return;
    tick = requestAnimationFrame(advance);
    const delta = previous === null ? 0 : Math.min(180, now - previous);
    previous = now;
    if (!playing || !image) return;
    timeInWorld += delta;
    if (auto && pendingSeed === null && timeInWorld >= AUTO_MS) { choose(selected + 1); return; }
    accumulated += delta;
    const steps = Math.floor(accumulated / FRAME_MS);
    accumulated %= FRAME_MS;
    frame += steps;
    if (frame >= FRAME_COUNT) frame = FIRST_IDLE + (frame - FIRST_IDLE) % (FRAME_COUNT - FIRST_IDLE);
    draw(accumulated / FRAME_MS);
  }

  function setView(watch) {
    active = watch;
    document.body.dataset.view = watch ? "watch" : "edit";
    $("open-watch").setAttribute("aria-pressed", String(watch));
    $("open-editor").setAttribute("aria-pressed", String(!watch));
    schedule();
    document.dispatchEvent(new CustomEvent("atlas:view", { detail: watch ? "watch" : "edit" }));
  }

  $("open-watch").addEventListener("click", () => setView(true));
  $("open-editor").addEventListener("click", () => {
    if (active) {
      document.dispatchEvent(new CustomEvent("atlas:watch-edit", {detail: selectedSource}));
      setView(false);
    }
  });
  $("scene-search").addEventListener("input", listWorlds);
  $("scene-prev").addEventListener("click", () => choose(selected - 1));
  $("scene-next").addEventListener("click", () => choose(selected + 1));
  $("scene-play").addEventListener("click", () => play(!playing));
  $("scene-replay").addEventListener("click", () => {
    frame = 0;
    accumulated = timeInWorld = 0;
    play(true);
    draw();
  });
  $("scene-look").addEventListener("click", () => {
    if (!renderer) { choose(selected, (look + 1) % scenes[selected].looks.length); return; }
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    pendingSeed = seed;
    $("scene-look").disabled = true;
    $("scene-message").textContent = "Growing a new world…";
    renderer.postMessage({ mode: scenes[selected].name, seed: String(seed), request: String(++request) });
  });

  window.receiveWorldSheet = async (id, png, reference) => {
    if (id !== String(request) || pendingSeed === null) return;
    const seed = pendingSeed;
    try {
      if (!png) throw new Error("render failed");
      const verified = Atlas.validateSource(JSON.parse(reference));
      if (verified.mode !== scenes[selected].name || verified.seed !== String(seed)) throw new Error("Reference mismatch");
      const loaded = await source(scenes[selected], { seed, png });
      if (id !== String(request)) return;
      selectedSource = verified;
      installFrame(loaded);
      accumulated = timeInWorld = 0;
      $("scene-seed").textContent = "Seed " + seed;
      $("scene-seek").disabled = false;
      $("scene-message").textContent = "";
    } catch {
      if (id === String(request)) $("scene-message").textContent = "Couldn’t grow that seed. Try again.";
    } finally {
      if (id === String(request)) {
        pendingSeed = null;
        $("scene-look").disabled = false;
      }
    }
  };
  $("scene-shuffle").addEventListener("click", () => {
    if (scenes.length > 1) choose(selected + 1 + Math.floor(Math.random() * (scenes.length - 1)));
  });
  $("scene-auto").addEventListener("click", () => {
    auto = !auto;
    timeInWorld = 0;
    $("scene-auto").setAttribute("aria-pressed", String(auto));
  });
  $("scene-seek").addEventListener("input", () => {
    play(false);
    frame = Number($("scene-seek").value);
    accumulated = 0;
    draw();
  });
  document.addEventListener("keydown", event => {
    if (!active || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey ||
        event.target.closest?.("input, button, a, select, textarea")) return;
    if (event.code === "Space") play(!playing);
    else if (event.key === "ArrowRight") choose(selected + 1);
    else if (event.key === "ArrowLeft") choose(selected - 1);
    else return;
    event.preventDefault();
  });

  listWorlds();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) play(false);
  const startsInEditor = JSON.parse($("atlas-data").textContent) !== null || document.body.dataset.recovered === "true";
  setView(!startsInEditor);
  if (startsInEditor) $("open-watch").addEventListener("click", () => choose(selected), { once: true });
  else choose(selected);
})();
