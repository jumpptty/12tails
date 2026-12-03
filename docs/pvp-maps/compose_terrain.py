# Blend a dumped terrain's splat layers into one texture (row 0 = max z = map top). usage: py compose_terrain.py <outdir> [px_per_m]
import sys, os, json, numpy as np
from PIL import Image
out = sys.argv[1]; ppm = float(sys.argv[2]) if len(sys.argv) > 2 else 8
d = json.load(open(os.path.join(out, "scene.json"))); T = d["terrain"]
sx, _, sz = T["size"]
OW = min(4096, int(sx * ppm)); OH = min(4096, int(sz * ppm))
# world-local coords of pixel centres; row 0 = top (z = sz)
xs = (np.arange(OW) + .5) / OW * sx
zs = sz - (np.arange(OH) + .5) / OH * sz
X, Z = np.meshgrid(xs, zs)
W = []
for a in T["alphas"]:
    im = Image.open(os.path.join(out, a)).convert("RGBA")
    # PIL row 0 = Unity v top = max z, so the image already matches our orientation
    # per channel: resizing RGBA in PIL premultiplies alpha and wipes the RGB weights where A = 0
    W.append(np.stack([np.asarray(ch.resize((OW, OH), Image.BILINEAR), dtype=np.float32) / 255 for ch in im.split()], axis=2))
W = np.concatenate(W, axis=2)
acc = np.zeros((OH, OW, 3), np.float32)
for li, L in enumerate(T["layers"]):
    if li >= W.shape[2] or not L["tex"]: continue
    tex = np.asarray(Image.open(os.path.join(out, L["tex"])).convert("RGB"), dtype=np.float32)
    th, tw = tex.shape[:2]
    u = ((X + L["off"][0]) / L["tile"][0]) % 1; v = ((Z + L["off"][1]) / L["tile"][1]) % 1
    px = (u * tw).astype(int) % tw; py = ((1 - v) * th).astype(int) % th
    acc += tex[py, px] * W[:, :, li:li + 1]
Image.fromarray(np.clip(acc, 0, 255).astype(np.uint8)).save(os.path.join(out, "terrain_tex.png"))
print("terrain_tex", OW, OH)

# terrain lightmap: the one lightmap no renderer uses (Unity 3.5 terrain lightmap UV = terrain-normalised xz)
used = {i["lm"] for i in d["items"]}
free = [i for i, f in enumerate(d["lightmaps"]) if f and i not in used]
if len(free) == 1:
    a = np.asarray(Image.open(os.path.join(out, d["lightmaps"][free[0]])).convert("RGBA"), dtype=np.float32) / 255
    L = (a[..., 0] * .299 + a[..., 1] * .587 + a[..., 2] * .114) * a[..., 3] * 8
    L = np.asarray(Image.fromarray(L.astype(np.float32), mode="F").resize((OW, OH), Image.BILINEAR))
    Image.fromarray(np.clip(acc * L[..., None], 0, 255).astype(np.uint8)).save(os.path.join(out, "terrain_lit.png"))
    print("terrain lightmap", d["lightmaps"][free[0]])
