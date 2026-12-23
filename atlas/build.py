"""Write the offline Atlas workspace as a single self-contained HTML file."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import tempfile

from player_assets import Sheet


def player_catalog(binary, output):
    modes = subprocess.check_output([binary, "--modes"], text=True)
    rows = [line.split(maxsplit=3) for line in modes.splitlines() if line.strip()]
    seeds = (4242, 27183)
    cache = output.parent / "world-previews"
    cache.mkdir(parents=True, exist_ok=True)
    binary_stamp = binary.stat().st_mtime_ns

    with tempfile.TemporaryDirectory(prefix="wfc-player-") as isolated:
        env = {**os.environ, "HOME": isolated}

        def scene(row):
            name, family, _, description = row
            looks = []
            thumb = ""
            for seed in seeds:
                target = cache / f"{name}-{seed}.png"
                reference = target.with_suffix(".json")
                if not reference.exists() or not target.exists() or target.stat().st_mtime_ns < binary_stamp:
                    subprocess.run(
                        [binary, "--mode", name, "--seed", str(seed), "--w", "28", "--h", "16",
                         "--watch-sheet", target, "--atlas-source", reference],
                        env=env, check=True, stdout=subprocess.DEVNULL, timeout=30,
                    )
                pixels = target.read_bytes()
                if not thumb:
                    thumb = base64.b64encode(Sheet(pixels).thumbnail()).decode("ascii")
                looks.append({"seed": seed, "source": json.loads(reference.read_text()), "png": base64.b64encode(pixels).decode("ascii")})
            return {"name": name, "family": family, "description": description, "looks": looks, "thumb": thumb}

        with ThreadPoolExecutor(max_workers=min(6, os.cpu_count() or 2)) as pool:
            return list(pool.map(scene, rows))


def build(output, binary):
    root = Path(__file__).resolve().parent
    page = (root / "index.html").read_text()
    for marker, name in (
        ("ATLAS_CSS", "style.css"),
        ("ATLAS_ENGINE", "engine.js"),
        ("ATLAS_NETWORK", "network.js"),
        ("ATLAS_VOLUME", "volume.js"),
        ("ATLAS_LAB", "lab.js"),
        ("ATLAS_LAB_UI", "lab-ui.js"),
        ("ATLAS_APP", "app.js"),
        ("ATLAS_PLAYER", "player.js"),
    ):
        token = f"/* {marker} */"
        if page.count(token) != 1:
            raise ValueError(f"Expected exactly one {marker} marker")
        page = page.replace(token, (root / name).read_text(), 1)
    catalog = json.dumps(player_catalog(binary.resolve(), output), separators=(",", ":"))
    page = page.replace("<!-- PLAYER_CATALOG -->", catalog.replace("<", "\\u003c"), 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False, mode="w") as file:
        file.write(page)
    Path(file.name).replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--binary", type=Path, default=Path(__file__).resolve().parent.parent / "wfc")
    args = parser.parse_args()
    build(args.output, args.binary)
