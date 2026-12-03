# Dump one BB scene (Unity 3.5 level file) into OBJ meshes + textures + scene.json for a Blender top-down render.
# usage: py dump_scene.py <levelN> <outdir> [--list]
import sys, os, json
import numpy as np
import UnityPy

DATA = r"C:\Users\Jump\Desktop\12tails\12TailsOnline_Data"
lvl, out = sys.argv[1], os.path.abspath(sys.argv[2])
LIST = "--list" in sys.argv
n = lvl.replace("level", "")
os.makedirs(out, exist_ok=True)
os.chdir(DATA)
env = UnityPy.load(lvl, f"sharedassets{n}.assets")
objs = {o.path_id: o for o in env.objects if o.assets_file.name == lvl}

def tt(o):
    try: return o.read_typetree()
    except Exception: return None
def resolve(pptr):
    try: return pptr.deref()
    except Exception: return None

# Unity built-in meshes (library/unity default resources is not in the build). Written in the exporter's mirrored-X OBJ form.
BUILTIN = {10209: "g Plane_0\nv 5 0 -5\nv -5 0 -5\nv -5 0 5\nv 5 0 5\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 3/3/3 2/2/2 1/1/1\nf 4/4/4 3/3/3 1/1/1\n"}

# ---------------- shared exporters ----------------
texdone = {}
def save_tex(r):
    key = (r.assets_file.name, r.path_id)
    if key not in texdone:
        try:
            im = r.read().image; fn = f"t_{len(texdone)}.png"; im.save(os.path.join(out, fn))
            a = np.asarray(im.convert("RGBA"))[:, :, 3]
            texdone[key] = {"fn": fn, "cut": float((a < 128).mean())}  # share of see-through pixels
        except Exception as e:
            print("tex fail", e); texdone[key] = None
    return texdone[key]

meshdone = {}
tristats = []   # meshes that had plain-triangle submeshes (were broken before the topology fix)
def mesh_file(mf):
    r = resolve(mf.m_Mesh)
    if r is None:
        bid = mf.m_Mesh.m_PathID
        if bid not in BUILTIN: return None
        mk = ("builtin", bid)
        if mk not in meshdone:
            fn = f"m_builtin{bid}.obj"; open(os.path.join(out, fn), "w").write(BUILTIN[bid]); meshdone[mk] = (fn, f"builtin{bid}")
        return meshdone[mk]
    mk = (r.assets_file.name, r.path_id)
    if mk not in meshdone:
        try:
            m = r.read(); fn = f"m_{len(meshdone)}.obj"
            # Unity 3.x submeshes carry isTriStrip instead of topology; UnityPy then reads every submesh as a strip,
            # which turns plain-triangle submeshes (isTriStrip 0) into long stretched slivers. Set topology from the flag.
            bad = 0
            for sm in m.m_SubMeshes:
                if getattr(sm, "topology", None) is None and getattr(sm, "isTriStrip", None) is not None:
                    sm.topology = 1 if sm.isTriStrip else 0; bad += sm.isTriStrip == 0
            if bad: tristats.append(m.m_Name)
            open(os.path.join(out, fn), "w").write(m.export()); meshdone[mk] = (fn, m.m_Name)
            from UnityPy.helpers.MeshHelper import MeshHandler   # lightmap UVs (UV1) beside the OBJ
            hd = MeshHandler(m); hd.process()
            if hd.m_UV1: json.dump([list(u) for u in hd.m_UV1], open(os.path.join(out, fn + ".uv2.json"), "w"))
        except Exception as e:
            print("mesh fail", e); meshdone[mk] = None
    return meshdone[mk]

def mat_infos(mr):
    res = []
    for mp in mr.m_Materials:
        mo = resolve(mp)
        if mo is None: res.append(None); continue
        mat = mo.read()
        shn = ""
        try: shn = mat.m_Shader.deref().read().m_Name
        except Exception: pass
        info = {"name": mat.m_Name, "shader": shn}
        props = mat.m_SavedProperties
        for e in props.m_Floats:
            k, v = (e[0], e[1]) if isinstance(e, (list, tuple)) else (e.first, e.second)
            if getattr(k, "name", k) == "_Cutoff": info["cutoff"] = v
        for e in props.m_Colors:
            k, v = (e[0], e[1]) if isinstance(e, (list, tuple)) else (e.first, e.second)
            if getattr(k, "name", k) == "_Color": info["color"] = [v.r, v.g, v.b, v.a]
        for e in props.m_TexEnvs:
            k, v = (e[0], e[1]) if isinstance(e, (list, tuple)) else (e.first, e.second)
            if getattr(k, "name", k) != "_MainTex": continue
            tr_ = resolve(v.m_Texture)
            if tr_ is not None:
                s = save_tex(tr_)
                if s: info["tex"] = s["fn"]; info["cut"] = s["cut"]; info["scale"] = [v.m_Scale.x, v.m_Scale.y]; info["offset"] = [v.m_Offset.x, v.m_Offset.y]
        res.append(info)
    return res

# ---------------- scene graph ----------------
go = {pid: tt(o) for pid, o in objs.items() if o.type.name == "GameObject"}
tr = {pid: tt(o) for pid, o in objs.items() if o.type.name == "Transform"}
go_comp = {}
for gpid, g in go.items():
    d = {}
    for c in g["m_Component"]:
        ref = c[1] if isinstance(c, (list, tuple)) else c.get("component", c.get("second", c))
        p = ref["m_PathID"]
        if p in objs: d.setdefault(objs[p].type.name, []).append(p)
    go_comp[gpid] = d
tr_go = {pid: t["m_GameObject"]["m_PathID"] for pid, t in tr.items()}

def trs(p, q, s):
    x, y, z, w = q
    R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                  [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                  [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
    M = np.eye(4); M[:3, :3] = R * np.array(s); M[:3, 3] = p; return M
def local_m(t):
    q = t["m_LocalRotation"]; p = t["m_LocalPosition"]; s = t["m_LocalScale"]
    return trs([p["x"], p["y"], p["z"]], [q["x"], q["y"], q["z"], q["w"]], [s["x"], s["y"], s["z"]])
wcache = {}
def world(tpid):
    if tpid not in wcache:
        t = tr[tpid]; M = local_m(t); par = t["m_Father"]["m_PathID"]
        wcache[tpid] = world(par) @ M if par and par in tr else M
    return wcache[tpid]
def chain(tpid):
    while tpid and tpid in tr:
        yield tpid; tpid = tr[tpid]["m_Father"]["m_PathID"]
def active(tpid): return all(go[tr_go[t]]["m_IsActive"] for t in chain(tpid))
def path(tpid): return "/".join(reversed([go[tr_go[t]]["m_Name"] for t in chain(tpid)]))
DYN = {"CharacterController", "SkinnedMeshRenderer"}  # characters / monsters (animated gates, flags, turrets stay: they are map structure)
def dynamic(tpid): return path(tpid).startswith("Teams/") or any(DYN & set(go_comp[tr_go[t]]) for t in chain(tpid))

import re
GIZMO = re.compile(r"(Start|Spawn|Respawn|Way|Warp)Point|BorderLine|Colision|Collision", re.I)
items, markers = [], []
for tpid in tr:
    gpid = tr_go[tpid]; comps = go_comp[gpid]; p = path(tpid)
    if "MeshFilter" in comps and "MeshRenderer" in comps:
        mr = objs[comps["MeshRenderer"][0]].read(); mf = objs[comps["MeshFilter"][0]].read()
        ok = getattr(mr, "m_Enabled", True) and active(tpid) and not dynamic(tpid)
        if LIST: print("OK " if ok else "-- ", p); continue
        if not ok: continue
        mfile = mesh_file(mf)
        if not mfile: print("no mesh", p); continue
        if GIZMO.search(mfile[1]):   # editor gizmos (start / spawn / way points, border lines, collision helpers): markers only
            markers.append({"path": p, "pos": world(tpid)[:3, 3].tolist(), "comps": sorted(comps), "icon": True, "mesh": mfile[1]}); continue
        lmst = getattr(mr, "m_LightmapTilingOffset", None)
        # static batching: the "Combined Mesh" is already in world space and each renderer draws only its own submeshes
        sub = list(getattr(mr, "m_SubsetIndices", None) or []) if mfile[1].startswith("Combined Mesh") else None
        items.append({"path": p, "mesh": mfile[0], "meshName": mfile[1], "m": (np.eye(4) if sub else world(tpid)).tolist(), "sub": sub, "mats": mat_infos(mr),
                      "lm": getattr(mr, "m_LightmapIndex", 255), "lmst": [lmst.x, lmst.y, lmst.z, lmst.w] if lmst is not None else None})
    elif not LIST:
        markers.append({"path": p, "pos": world(tpid)[:3, 3].tolist(), "comps": sorted(comps), "active": active(tpid)})
if LIST: sys.exit()

# ---------------- prefab (tree prototypes) ----------------
def prefab_parts(go_r):
    """[(mesh file, mats, local 4x4)] for every MeshFilter+MeshRenderer under a prefab GameObject."""
    parts = []
    def comps_of(g):
        d = {}
        for c in g.m_Component:
            ref = c[1] if isinstance(c, (list, tuple)) else getattr(c, "component", c)
            r = resolve(ref)
            if r is not None: d[r.type.name] = r
        return d
    def walk(g_r, M):
        g = g_r.read(); cs = comps_of(g)
        t = cs["Transform"].read()
        L = trs([t.m_LocalPosition.x, t.m_LocalPosition.y, t.m_LocalPosition.z],
                [t.m_LocalRotation.x, t.m_LocalRotation.y, t.m_LocalRotation.z, t.m_LocalRotation.w],
                [t.m_LocalScale.x, t.m_LocalScale.y, t.m_LocalScale.z])
        M2 = M @ L if M is not None else np.diag([t.m_LocalScale.x, t.m_LocalScale.y, t.m_LocalScale.z, 1.0])  # root: drop its position / rotation
        if "MeshFilter" in cs and "MeshRenderer" in cs:
            mfile = mesh_file(cs["MeshFilter"].read())
            if mfile: parts.append((mfile, mat_infos(cs["MeshRenderer"].read()), M2))
        for ch in t.m_Children:
            cr = resolve(ch)
            if cr is not None: walk(cr.read().m_GameObject.deref(), M2)
    walk(go_r, None)
    return parts

# ---------------- terrain ----------------
terrain = None
for pid, o in objs.items():
    if o.type.name != "TerrainCollider": continue
    c = o.read(); tdo = c.m_TerrainData.deref(); t = tdo.read_typetree(); tdr = tdo.read()
    tpid = next(p for p, g in tr_go.items() if g == c.m_GameObject.m_PathID)
    H = t["m_Heightmap"]; w, h = H["m_Width"], H["m_Height"]; sc = H["m_Scale"]
    # m_Heights is stored x-major ([x][z]); transpose to [z][x] (row = z), checked against the water meshes of M983 / M988
    hts = np.array(H["m_Heights"], dtype=np.float32).reshape(w, h).T / 32766.0 * sc["y"]
    np.save(os.path.join(out, "heights.npy"), hts)
    alphas = []
    for a in tdr.m_SplatDatabase.m_AlphaTextures:
        fn = f"splat_{len(alphas)}.png"; a.deref().read().image.save(os.path.join(out, fn)); alphas.append(fn)
    layers = []
    for sp in tdr.m_SplatDatabase.m_Splats:
        r = resolve(sp.texture); s = save_tex(r) if r is not None else None
        layers.append({"tex": s["fn"] if s else None, "tile": [sp.tileSize.x, sp.tileSize.y], "off": [sp.tileOffset.x, sp.tileOffset.y]})
    tpos = world(tpid)[:3, 3]
    size = [sc["x"] * (w - 1), sc["y"], sc["z"] * (h - 1)]
    terrain = {"pos": tpos.tolist(), "res": [w, h], "size": size, "alphas": alphas, "layers": layers}
    protos = []
    for pr in tdr.m_DetailDatabase.m_TreePrototypes:
        try: g = pr.prefab.deref(); protos.append({"name": g.read().m_Name, "parts": prefab_parts(g)})
        except Exception as e: print("tree proto fail", e); protos.append(None)
    for ti in t["m_DetailDatabase"].get("m_TreeInstances", []):
        P = protos[ti["index"]] if ti["index"] < len(protos) else None
        if not P: continue
        pos = tpos + np.array([ti["position"]["x"] * size[0], ti["position"]["y"] * size[1], ti["position"]["z"] * size[2]])
        S = np.diag([ti["widthScale"], ti["heightScale"], ti["widthScale"], 1.0]); S[:3, 3] = pos
        for mfile, mats, L in P["parts"]:
            items.append({"path": "Tree/" + P["name"], "mesh": mfile[0], "meshName": mfile[1], "m": (S @ L).tolist(), "mats": mats, "lm": 255, "lmst": None})
    terrain["trees"] = len(t["m_DetailDatabase"].get("m_TreeInstances", []))

lms = []
for o in objs.values():
    if o.type.name == "LightmapSettings":
        for i, lm in enumerate(o.read().m_Lightmaps):
            try: fn = f"lm_{i}.png"; lm.m_Lightmap.deref().read().image.save(os.path.join(out, fn)); lms.append(fn)
            except Exception as e: lms.append(None); print("lm fail", e)

json.dump({"level": lvl, "items": items, "markers": markers, "terrain": terrain, "lightmaps": lms}, open(os.path.join(out, "scene.json"), "w"), indent=1)
print("plain-triangle meshes:", sorted(set(tristats)))
print(f"{lvl}: {len(items)} items, {len(meshdone)} meshes, {len(texdone)} textures, {len(markers)} markers, terrain={'yes' if terrain else 'no'}, lightmaps={len(lms)}")
