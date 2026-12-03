"""Builds Assets.html (product photos, template thumbnails, frame artwork, perspective matrices).
Usage (repo root):  python3 tools/build_assets.py Assets.html      needs Pillow (pip install pillow)"""
import base64, io, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
subprocess.run([sys.executable, os.path.join(HERE, "planes.py"), os.path.join(HERE, "planes.json")], check=True, stdout=subprocess.DEVNULL)
PL = json.load(open(os.path.join(HERE, "planes.json")))["positions"]
from PIL import Image, ImageOps

SRC = os.path.join(HERE, "source", "designs") + "/"
EX = os.path.join(HERE, "source") + "/"
SP = os.path.join(HERE, "source") + "/"
OUT = sys.argv[1]

def webp_uri(im, q=80):
    b = io.BytesIO(); im.save(b, "WEBP", quality=q, method=6)
    return "data:image/webp;base64," + base64.b64encode(b.getvalue()).decode()

def product(photo, mask, maxw, positions):
    ph = Image.open(EX + photo).convert("RGB")
    mk = Image.open(EX + mask).convert("L").resize(ph.size)
    box = mk.point(lambda v: 255 if v > 20 else 0).getbbox()
    pad = 12
    box = (max(0, box[0]-pad), max(0, box[1]-pad), min(ph.width, box[2]+pad), min(ph.height, box[3]+pad))
    rgba = ph.copy(); rgba.putalpha(mk)
    rgba = rgba.crop(box)
    k = min(1, maxw / rgba.width)
    rgba = rgba.resize((round(rgba.width*k), round(rgba.height*k)), Image.LANCZOS)
    # average luminance of the product (for recolouring)
    px = [(r, g, b) for (r, g, b, a) in rgba.getdata() if a > 200]
    lum = sum(.2126*r + .7152*g + .0722*b for r, g, b in px) / len(px) / 255
    pos = [dict(p, x=round((p["x"]-box[0])*k, 1), y=round((p["y"]-box[1])*k, 1), w=round(p["w"]*k, 1)) for p in positions]
    for p in pos:   # perspective (affine) matrix: design box -> cropped/scaled photo
        if "m" in p:
            a, b, c, d, e, f = p["m"]
            p["m"] = [round(a*k, 4), round(b*k, 4), round(c*k, 4), round(d*k, 4), round((e-box[0])*k, 1), round((f-box[1])*k, 1)]
    return {"img": webp_uri(rgba, 82), "w": rgba.width, "h": rgba.height, "lum": round(lum, 3), "positions": pos}

def thumb(n):
    im = Image.open(f"{SRC}Design #{n}.png").convert("L")
    top = im.crop((0, 0, im.width, 1150))           # leave out the label under the art
    box = ImageOps.invert(top).point(lambda v: 255 if v > 30 else 0).getbbox()
    pad = 40
    box = (max(0, box[0]-pad), max(0, box[1]-pad), min(im.width, box[2]+pad), min(1150, box[3]+pad))
    art = im.crop(box)
    art.thumbnail((360, 240), Image.LANCZOS)
    return webp_uri(art.convert("RGB"), 78)

def frame(fn):
    s = open(SP + fn).read()
    s = re.sub(r"(\d+\.\d)\d+", r"\1", s)            # 1-decimal precision is plenty on screen
    s = re.sub(r"\.0(?=[\s,A-Za-z\"])", "", s)
    m = re.search(r'd="([^"]+)"', s)
    t = re.search(r'transform="([^"]+)"', s)
    return {"d": m.group(1), "t": t.group(1) if t else ""}

A = {
  "products": {
    "passport": product("Passport_Holder_Positions_1.png", "Passport_Holder_Positions_0.png", 1100, [
        {"id": "front", "name": "Front cover · centre", "x": 324, "y": 365, "w": 227, "rot": -13.4, "m": PL["passport"]["m"]}]),
    "toiletry": product("Toiletry_Bag_Positions_3.png", "Toiletry_Bag_Positions_0.png", 1100, [
        {"id": "lid", "name": "Top Lid", "x": 768, "y": 290, "w": 297, "rot": -20.4, "m": PL["lid"]["m"]},
        {"id": "front", "name": "Front Centre", "x": 873, "y": 617, "w": 290, "rot": -15.7, "m": PL["front"]["m"]},
        {"id": "corner", "name": "Bottom Right Corner", "x": 1077, "y": 583, "w": 122, "rot": -18, "m": PL["corner"]["m"]}]),
  },
  "thumbs": {f"t{n}": thumb(n) for n in range(1, 9)},
  "frames": {"crest": frame("frame_d6.svgfrag"), "oval": frame("frame_d7.svgfrag")},
}
js = json.dumps(A, separators=(",", ":")).replace("<", "\\u003c")
open(OUT, "w").write("<script>window.MYC_ASSETS=" + js + ";</script>\n")
print("bytes", len(js), {k: len(v["img"]) for k, v in A["products"].items()}, "lum", {k: v["lum"] for k, v in A["products"].items()},
      "thumbs", sum(len(v) for v in A["thumbs"].values()), "frames", {k: len(v["d"]) for k, v in A["frames"].items()})
