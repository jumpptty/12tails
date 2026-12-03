# Guild War walkable grid from the game's own colliders (user 2026-12-03: the height guess was too loose, doorways must stay open):
# the WarFortress mesh collider's upright faces above the floor = walls / fences / bridge rails (blocked lines), its flat low faces = decks;
# water = terrain below 47.4 m that no deck covers. Gate colliders (separate boxes) are left out, so every doorway is open.
import os, sys, json, base64, collections
import numpy as np, UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = HERE + "/out/"
os.chdir(r"C:\Users\Jump\Desktop\12tails\12TailsOnline_Data")
env = UnityPy.load("level270", "sharedassets270.assets")
objs = {o.path_id: o for o in env.objects if o.assets_file.name == "level270"}
go = {pid: o.read_typetree() for pid, o in objs.items() if o.type.name == "GameObject"}
tr = {pid: o.read_typetree() for pid, o in objs.items() if o.type.name == "Transform"}
tr_go = {pid: t["m_GameObject"]["m_PathID"] for pid, t in tr.items()}
def trs(t):
    q = t["m_LocalRotation"]; p = t["m_LocalPosition"]; s = t["m_LocalScale"]; x, y, z, w = q["x"], q["y"], q["z"], q["w"]
    R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
    M = np.eye(4); M[:3, :3] = R * [s["x"], s["y"], s["z"]]; M[:3, 3] = [p["x"], p["y"], p["z"]]; return M
def world(tp):
    t = tr[tp]; M = trs(t); f = t["m_Father"]["m_PathID"]
    return world(f) @ M if f in tr else M
x0, z0, x1, z1 = -125, -205, 130, 205; W, H = 1274, 2048
px = lambda p: ((p[0] - x0) / (x1 - x0) * W, (z1 - p[2]) / (z1 - z0) * H)
vert = Image.new("L", (W, H), 0); dv = ImageDraw.Draw(vert)
deck = Image.new("L", (W, H), 0); dd = ImageDraw.Draw(deck)
for pid, o in objs.items():
    if o.type.name != "MeshCollider": continue
    c = o.read()
    if go[c.m_GameObject.m_PathID]["m_Name"] != "WarFortress": continue
    tp = next(p for p, gg in tr_go.items() if gg == c.m_GameObject.m_PathID)
    m = c.m_Mesh.deref().read()
    for sm in m.m_SubMeshes:
        if getattr(sm, "topology", None) is None: sm.topology = 1 if sm.isTriStrip else 0
    hd = MeshHandler(m); hd.process()
    V = np.array(hd.m_Vertices).reshape(-1, 3)
    P = (world(tp) @ np.c_[V, np.ones(len(V))].T).T[:, :3]
    for tri in (t for s in hd.get_triangles() for t in s):
        a, b, cc = P[list(tri)]
        n = np.cross(b - a, cc - a); ln = np.linalg.norm(n)
        if ln < 1e-9: continue
        ny = abs(n[1]) / ln; ymax = max(a[1], b[1], cc[1]); ymin = min(a[1], b[1], cc[1])
        pts = [px(a), px(b), px(cc)]
        # upright faces that reach the floor block; arches and lintels overhead stay open
        if ny < 0.5 and ymax > 51.0 and ymin < 51.5: dv.polygon(pts, fill=255, outline=255); dv.line(pts + [pts[0]], fill=255, width=3)
        elif ny >= 0.5 and 47.5 <= ymax <= 50.4: dd.polygon(pts, fill=255)
V_ = np.asarray(vert) > 0; D_ = np.asarray(deck) > 0
T = np.load(OUT + "h_T.npy")
col = np.asarray(Image.open(OUT + "M988.png").convert("RGB")).astype(int)
water = (col[..., 2] > 150) & (col[..., 2] > col[..., 0] + 60) & ~D_   # the moat's own colour (low ditches in the fields are not water)
blocked = V_ | water
C = 8; gh, gw = H // C, W // C
bl = blocked[:gh * C, :gw * C].reshape(gh, C, gw, C).mean((1, 3)) > 0.12
dk = D_[:gh * C, :gw * C].reshape(gh, C, gw, C).mean((1, 3)) > 0.3
bl2 = bl.copy()   # no margin: doorways are only 2-3 cells wide
FLAG = [[0.1765,0.3868],[0.4902,0.2815],[0.6063,0.5683],[0.1812,0.6424],[0.8039,0.6132],[0.4902,0.7185],[0.7992,0.3576],[0.3741,0.4317]]
BR = [[0.4902,0.7854],[0.8902,0.6266],[0.4902,0.2146],[0.8165,0.2378],[0.0902,0.3734],[0.1639,0.7622]]
def bfs(grid, sx, sy):
    D = -np.ones(grid.shape, int); D[sy, sx] = 0; q = collections.deque([(sx, sy)])
    while q:
        x, y = q.popleft()
        for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)):
            X, Y = x + dx, y + dy
            if 0 <= X < grid.shape[1] and 0 <= Y < grid.shape[0] and not grid[Y, X] and D[Y, X] < 0: D[Y, X] = D[y, x] + 1; q.append((X, Y))
    return D
D = bfs(bl2, int(0.5 * gw), int(0.955 * gh))
for nm, pts in [("flag", FLAG), ("switch", BR)]:
    print(nm, [int(D[int(p[1] * gh), int(p[0] * gw)]) for p in pts], "blocked", [int(bl2[int(p[1] * gh), int(p[0] * gw)]) for p in pts])
print("reachable share", round(float((D >= 0).mean()), 3))
g = np.zeros((gh, gw, 4), np.uint8); g[bl2] = [255, 0, 255, 120]; g[D >= 0] = [40, 200, 60, 70]
m = Image.open(OUT + "M988.png").convert("RGBA"); m.alpha_composite(Image.fromarray(g).resize((W, H), Image.NEAREST)); m.resize((637, 1024)).save(OUT + "grid_over.png")
json.dump({"w": gw, "h": gh, "b64": base64.b64encode(np.packbits(bl2.astype(np.uint8).ravel()).tobytes()).decode()}, open(OUT + "grid.json", "w"))
