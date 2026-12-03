"""Builds demo.html (offline demo) from App.html + Assets.html. Run from the repo root."""
import pathlib
root = pathlib.Path(__file__).resolve().parent.parent
app = (root / "App.html").read_text()
tag = "<!-- ASSETS -->"
assert app.count(tag) == 1, "App.html must contain <!-- ASSETS --> exactly once"
(root / "demo.html").write_text(app.replace(tag, (root / "Assets.html").read_text()))
print("demo.html written")
