"""Exercise every bundled WFC animation without depending on a GUI."""
import base64
import json
from pathlib import Path
import re
import subprocess
import unittest

from atlas.player_assets import GROW_FRAMES, Sheet


ROOT = Path(__file__).resolve().parents[1]


def mean_delta(a, b):
    return sum(abs(x - y) for x, y in zip(a[::7], b[::7])) / len(a[::7])


class WorldPlayerVisualTests(unittest.TestCase):
    def test_each_registered_world_and_seed_has_visible_motion(self):
        page = (ROOT / ".atlas-build" / "atlas.html").read_text()
        match = re.search(r'<script id="world-catalog" type="application/json">(.*?)</script>', page, re.S)
        self.assertIsNotNone(match)
        worlds = json.loads(match[1])
        registered = subprocess.check_output([ROOT / "wfc", "--list-modes"], text=True).split()
        self.assertEqual([world["name"] for world in worlds], registered)
        failures = []
        for world in worlds:
            self.assertEqual(len(world["looks"]), 2, world["name"])
            self.assertTrue(base64.b64decode(world["thumb"]).startswith(b"\x89PNG\r\n\x1a\n"))
            for look in world["looks"]:
                name = "%s seed %s" % (world["name"], look["seed"])
                source = look["source"]
                self.assertEqual((source["mode"], source["seed"]), (world["name"], str(look["seed"])))
                self.assertEqual(len(source["cells"]), source["width"] * source["height"])
                sheet = Sheet(base64.b64decode(look["png"]))
                if (sheet.width, sheet.height) != (256, 144):
                    failures.append(name + " has the wrong geometry")
                    continue
                start, middle = sheet.frame(GROW_FRAMES), sheet.frame(20)
                if mean_delta(start, middle) < .65:
                    failures.append(name + " has too little ambient movement")
                if mean_delta(sheet.frame(0), middle) < 2.0:
                    failures.append(name + " omits visible collapse progress")
                if len(set(zip(middle[::3], middle[1::3], middle[2::3]))) < 20:
                    failures.append(name + " lost its color range")
                if mean_delta(sheet.frame(31), start) > 9.0:
                    failures.append(name + " has a visible hard wrap")
        self.assertEqual(failures, [], "\n".join(failures))


if __name__ == "__main__":
    unittest.main()
