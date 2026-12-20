"""Write the offline Atlas workspace as a single self-contained HTML file."""
import argparse
from pathlib import Path


def build(output):
    root = Path(__file__).resolve().parent
    page = (root / "index.html").read_text()
    for marker, name in (
        ("ATLAS_CSS", "style.css"),
        ("ATLAS_ENGINE", "engine.js"),
        ("ATLAS_APP", "app.js"),
    ):
        page = page.replace(f"/* {marker} */", (root / name).read_text(), 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
