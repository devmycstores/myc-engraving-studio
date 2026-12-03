"""Perspective planes for the toiletry bag photo (1434x950 px).
Each surface = 4 photo points (front-left, front-right, back-right, back-left of the flat panel)
+ its real size in cm. Each engraving = centre point on the photo + width in cm.
Outputs: corner pins (for After Effects) and an affine matrix per position (for the SVG preview)."""
import json, sys

def solve(A, b):
    n = len(A); M = [r[:] + [b[i]] for i, r in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c])); M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                M[r] = [x - f * y for x, y in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]

def homography(src, dst):
    A, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    h = solve(A, b) + [1]
    return [h[0:3], h[3:6], h[6:9]]

def apply(H, p):
    x, y = p; w = H[2][0] * x + H[2][1] * y + H[2][2]
    return ((H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w)

def inv(H):
    a, b, c = H[0]; d, e, f = H[1]; g, h, i = H[2]
    A = e * i - f * h; B = -(d * i - f * g); C = d * h - e * g
    det = a * A + b * B + c * C
    return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
            [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
            [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]]

def affine_fit(src, dst):
    # least squares: dst = [a c e; b d f] * [x y 1]
    rows = [[x, y, 1] for x, y in src]
    def ls(t):
        AtA = [[sum(r[i] * r[j] for r in rows) for j in range(3)] for i in range(3)]
        Atb = [sum(r[i] * t[k] for k, r in enumerate(rows)) for i in range(3)]
        return solve(AtA, Atb)
    a, c, e = ls([p[0] for p in dst]); b, d, f = ls([p[1] for p in dst])
    return [a, b, c, d, e, f]

# Flat panels: points in order front-left, front-right, back-right, back-left; size (cm) along / across
SURF = {
  "lid":   {"pts": [(520, 440), (1085, 300), (980, 165), (380, 270)], "cm": (21.0, 10.0)},
  "front": {"pts": [(455, 850), (1145, 600), (1165, 470), (460, 640)], "cm": (23.0, 8.0)},
  # passport holder photo (800x800): bottom-left, bottom-right, top-right, top-left of the front cover
  "cover": {"pts": [(240, 740), (670, 610), (525, 80), (115, 160)], "cm": (10.0, 14.0)},
}
# engraving positions: surface, centre on the photo, engraving width in cm
POS = {
  "lid":    {"surf": "lid",   "c": (768, 300), "wcm": 9.5},
  "front":  {"surf": "front", "c": (858, 655), "wcm": 8.5},
  "corner": {"surf": "front", "c": (1080, 600), "wcm": 3.5},
  "passport": {"surf": "cover", "c": (324, 365), "wcm": 5.5},
}
DW, DH = 260.0, 208.0   # design box units used by the web preview

out = {"surfaces": {}, "positions": {}}
for k, s in SURF.items():
    L, Wd = s["cm"]
    plane = [(0, 0), (L, 0), (L, Wd), (0, Wd)]   # cm; v grows towards the back
    H = homography(plane, s["pts"]); s["H"] = H; s["Hi"] = inv(H)
    out["surfaces"][k] = {"pts": s["pts"], "cm": s["cm"]}
for k, p in POS.items():
    s = SURF[p["surf"]]; u0, v0 = apply(s["Hi"], p["c"])
    w = p["wcm"]; h = w * DH / DW
    # design box corners: top-left, top-right, bottom-right, bottom-left (top of letters = towards the back)
    cm = [(u0 - w / 2, v0 + h / 2), (u0 + w / 2, v0 + h / 2), (u0 + w / 2, v0 - h / 2), (u0 - w / 2, v0 - h / 2)]
    img = [apply(s["H"], q) for q in cm]
    box = [(-DW / 2, -DH / 2), (DW / 2, -DH / 2), (DW / 2, DH / 2), (-DW / 2, DH / 2)]
    m = affine_fit(box, img)
    err = max(((m[0]*x+m[2]*y+m[4]-X)**2 + (m[1]*x+m[3]*y+m[5]-Y)**2) ** .5 for (x, y), (X, Y) in zip(box, img))
    out["positions"][k] = {"corners": [[round(a, 1), round(b, 1)] for a, b in img], "m": [round(v, 5) for v in m],
                           "centre": p["c"], "wcm": w, "uv": [round(u0, 2), round(v0, 2)], "affine_err_px": round(err, 2)}
json.dump(out, open(sys.argv[1], "w"), indent=1)
print(json.dumps(out["positions"], indent=1))
