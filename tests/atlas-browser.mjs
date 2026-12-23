// Optional real-browser release gate. npm install Playwright outside the repository;
// set PLAYWRIGHT_MODULE to its absolute index.mjs if not installed locally.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import N from "../atlas/network.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(".atlas-build/atlas.html");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-browser-"));
const results = [];
for (const [engine, width, height, touch] of [[chromium, 1280, 800, false], [webkit, 320, 568, true]]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch,
      offline: true, reducedMotion: "reduce", acceptDownloads: true });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => {
      let n = 0; window.countAtlasFrames = () => n; const actual = window.requestAnimationFrame;
      window.requestAnimationFrame = fn => actual.call(window, t => { n++; fn(t); });
    });
    const locator = s => page.locator(s), click = s => touch ? locator(s).tap() : locator(s).click();
    const text = s => locator(s).innerText(), frames = () => page.evaluate(() => window.countAtlasFrames());
    const actionDownload = async (selector, file) => {
      const pending = page.waitForEvent("download"); await click(selector);
      const target = path.join(temp, width + "-" + file);
      await (await pending).saveAs(target); return target;
    };
    const save = async () => JSON.parse(await fs.readFile(await actionDownload("#save", "draft.atlas"), "utf8"));
    const source = JSON.parse(await fs.readFile(".atlas-build/world-previews/rail-27183.json", "utf8"));
    await page.goto(pathToFileURL(root).href);
    await locator("#scene-seek:enabled").waitFor();
    assert.equal(await locator("#scene-list button").count(), 37);
    await page.waitForTimeout(120);
    const before = await frames(); await page.waitForTimeout(800);
    assert.equal(await frames() - before, 0, "paused player scheduled frames");
    if (touch) {
      const heights = await locator(".scene-controls button").evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
      assert.ok(heights.every(h => h >= 44), heights.join(","));
    }
    await locator("#scene-search").fill("rail"); await click("#scene-list button:first-child");
    await click("#scene-look"); await locator("#scene-seek:enabled").waitFor();
    await click("#open-editor");
    const initial = await save();
    assert.equal(initial.seed, 27183); assert.deepEqual(initial.source, source);
    const canvas = locator("#canvas"), box = await canvas.boundingBox();
    for (const fraction of [.38, .62]) {
      const pos = { position: { x: box.width * fraction, y: box.height * .5 } };
      if (touch) await canvas.tap(pos); else await canvas.click(pos);
    }
    await click("#guide-primary");
    assert.match(await text("#draft-status"), /Draft saved on this device.*Edits not in last file copy/);
    const route = await save(); assert.equal(route.routes.length, 1);
    assert.match(await text("#draft-status"), /File copy requested.*no newer edits/);
    await click("#history-back"); assert.equal((await save()).routes.length, 0);
    await click("#history-forward"); assert.deepEqual((await save()).routes, route.routes);
    await click("#guide-primary"); await page.waitForTimeout(350); await click("#open-watch");
    const frozen = await locator("#sim-seek").inputValue(); await page.waitForTimeout(900);
    assert.equal(await locator("#sim-seek").inputValue(), frozen);
    await click("#scene-look"); await locator("#scene-seek:enabled").waitFor();
    await click("#open-editor"); assert.equal(await locator("#switch-world").isVisible(), true);
    await click("#switch-dismiss"); assert.deepEqual((await save()).routes, route.routes);
    await page.reload(); await locator("#guide-title").waitFor();
    assert.match(await text("#draft-status"), /Recovered/);
    assert.deepEqual(await save(), route);
    await click("#brief summary"); await click("#brief-start"); await click("#brief-dispatch");
    assert.match(await text("#brief-result"), /0 of 40.*no connected line/);
    await click("#brief-detour"); await click("#brief-dispatch"); assert.match(await text("#brief-result"), /25-cell detour/);
    await click("#brief-bridge"); await click("#brief-dispatch"); assert.match(await text("#brief-result"), /40 of 40.*tick 14/);
    await click("#brief-leave"); assert.deepEqual(await save(), route);
    await click("#workspace"); await click('[data-tab="map-panel"]');
    await click('[data-tool="prefer"]');
    if (touch) await canvas.tap(); else await canvas.click();
    assert.ok(Object.keys((await save()).masks).length); await click("#history-back"); assert.deepEqual(await save(), route);
    let nextSeed = route.seed + 1;
    while (nextSeed < route.seed + 100 && N.regenerate(route, nextSeed).errors.length) nextSeed++;
    assert.ok(nextSeed < route.seed + 100);
    await locator("#seed").fill(String(nextSeed)); await click("#generate");
    assert.equal((await save()).seed, nextSeed); await click("#history-back"); assert.deepEqual(await save(), route);
    await click('[data-tab="advanced-panel"]'); await click('[data-advanced="tiles"]'); await click("#solve-rules");
    await click("#next-event"); const original = await text("#event-text"); await click("#alternate-run");
    assert.match(await text("#status"), /Alternative/); await click("#alternate-back"); assert.equal(await text("#event-text"), original);
    await click("#rule-riverbank"); await click("#next-neighbor"); assert.match(await text("#event-text"), /Blue neighbor.*rules out.*gold/);
    await click("#history-back"); assert.deepEqual(await save(), route);
    await click("#solve-rules"); await click("#next-event");
    const originalCollapse = await text("#event-text");
    await click("#alternate-run");
    const alternateFrame = await text("#event-text"), alternateStep = await locator("#event-seek").inputValue();
    assert.notEqual(alternateFrame, originalCollapse);
    await click('[data-tab="share"]');
    const small = await actionDownload("#share-html", "shared.html"), smallBytes = (await fs.stat(small)).size;
    const full = await actionDownload("#share-gallery", "gallery.html"), fullBytes = (await fs.stat(full)).size;
    assert.ok(smallBytes < 500000 && smallBytes < fullBytes / 20, [smallBytes, fullBytes]);
    for (const [file, gallery] of [[small, false], [full, true]]) {
      await page.goto(pathToFileURL(file).href); await locator("#save").waitFor();
      assert.deepEqual(await save(), route);
      assert.equal(await locator("#open-watch").isVisible(), gallery);
      await click("#workspace"); await click('[data-tab="advanced-panel"]'); await click('[data-advanced="tiles"]');
      assert.equal(await text("#event-text"), alternateFrame, "export changed the branched rule replay");
      assert.equal(await locator("#event-seek").inputValue(), alternateStep, "export changed the rule playhead");
      assert.equal(await locator("#alternate-back").isVisible(), true, "export lost the original solve");
      await click("#alternate-back"); assert.equal(await text("#event-text"), originalCollapse);
      if (!gallery) {
        await click('[data-tab="map-panel"]'); await click('[data-tool="prefer"]');
        if (touch) await canvas.tap(); else await canvas.click();
        const modified = await save(); assert.ok(Object.keys(modified.masks).length);
        await page.reload(); assert.deepEqual(await save(), route); // author's embedded state wins
        await click("#restore-draft"); assert.deepEqual(await save(), modified);
      }
      if (gallery) {
        await click("#open-watch"); await locator("#scene-seek:enabled").waitFor();
        assert.equal(await locator("#scene-list button").count(), 37);
      }
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.deepEqual(errors, []);
    results.push({ engine: engine.name(), width, routeCells: route.routes[0].path.length, smallBytes, fullBytes, frozen, idleCallbacks: 0 });
  } finally { await browser.close(); }
}
console.log(JSON.stringify(results));
