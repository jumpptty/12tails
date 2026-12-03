# Blender headless: build a dumped scene and render it straight down (orthographic).
# blender -b --factory-startup -P render_top.py -- <outdir> <png> <px> [x0 z0 x1 z1 in Unity world m]
import bpy, sys, os, json, math
import numpy as np
argv = sys.argv[sys.argv.index("--") + 1:]
out, png, PX = argv[0], argv[1], int(argv[2])
kw = dict(a.split("=", 1) for a in argv[3:] if "=" in a)
box = list(map(float, kw["box"].split(","))) if "box" in kw else None   # x0,z0,x1,z1 Unity metres
CEIL = float(kw["ceil"]) if "ceil" in kw else None                        # Unity y: hide everything above (roofs of indoor maps)
d = json.load(open(os.path.join(out, "scene.json")))
sc = bpy.context.scene
for o in list(bpy.data.objects): bpy.data.objects.remove(o)

imgs = {}
def img(fn):
    if fn not in imgs:
        imgs[fn] = bpy.data.images.load(os.path.join(out, fn)); imgs[fn].colorspace_settings.name = "Non-Color"  # gamma maths, raw output
        imgs[fn].alpha_mode = "CHANNEL_PACKED"
    return imgs[fn]

def make_mat(name, tex, lm=None, alpha=False, color=None, scale=None, offset=None, cutoff=0.5):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    col = None
    if tex:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = img(tex); t.interpolation = "Linear"
        if (scale and list(scale) != [1, 1]) or (offset and list(offset) != [0, 0]):
            uvn = nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map = "UV"
            mp = nt.nodes.new("ShaderNodeMapping")
            mp.inputs["Scale"].default_value = (scale[0], scale[1], 1); mp.inputs["Location"].default_value = (offset[0], offset[1], 0)
            nt.links.new(uvn.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], t.inputs[0])
        col = t.outputs["Color"]
        if lm is not None:
            uv2 = nt.nodes.new("ShaderNodeUVMap"); uv2.uv_map = "UV2"
            lt = nt.nodes.new("ShaderNodeTexImage"); lt.image = img(lm); nt.links.new(uv2.outputs[0], lt.inputs[0])
            bw = nt.nodes.new("ShaderNodeRGBToBW"); nt.links.new(lt.outputs["Color"], bw.inputs[0])
            m1 = nt.nodes.new("ShaderNodeMath"); m1.operation = "MULTIPLY"; nt.links.new(bw.outputs[0], m1.inputs[0]); nt.links.new(lt.outputs["Alpha"], m1.inputs[1])
            m2 = nt.nodes.new("ShaderNodeMath"); m2.operation = "MULTIPLY"; m2.inputs[1].default_value = 8; nt.links.new(m1.outputs[0], m2.inputs[0])
            mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs[0].default_value = 1
            nt.links.new(col, mul.inputs[6]); nt.links.new(m2.outputs[0], mul.inputs[7]); col = mul.outputs[2]
    if col is not None: nt.links.new(col, em.inputs["Color"])
    elif color: em.inputs["Color"].default_value = (color[0], color[1], color[2], 1)
    if alpha and tex:
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        mix = nt.nodes.new("ShaderNodeMixShader")
        # cutout: hard threshold at 0.5
        gt = nt.nodes.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = cutoff
        nt.links.new(t.outputs["Alpha"], gt.inputs[0])
        nt.links.new(gt.outputs[0], mix.inputs[0]); nt.links.new(tr.outputs[0], mix.inputs[1]); nt.links.new(em.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], o.inputs[0])
    else:
        nt.links.new(em.outputs[0], o.inputs[0])
    return m

# Unity (x, y, z) -> Blender (x, z, y)
def U2B(p): return (p[0], p[2], p[1])

meshcache = {}
def load_obj(fn):
    if fn in meshcache: return meshcache[fn]
    V, VT, groups = [], [], []
    for line in open(os.path.join(out, fn)):
        if line.startswith("v "): x, y, z = map(float, line.split()[1:4]); V.append((-x, y, z))  # undo the exporter's X mirror
        elif line.startswith("vt "): VT.append(tuple(map(float, line.split()[1:3])))
        elif line.startswith("g "): groups.append([])
        elif line.startswith("f "):
            groups[-1].append([int(t.split("/")[0]) - 1 for t in line.split()[1:4]])
    if len(groups) > 1 and not groups[0]: groups = groups[1:]   # the exporter's leading object-name "g" line, not a submesh
    meshcache[fn] = (V, VT, groups); return meshcache[fn]

col = bpy.data.collections.new("scene"); sc.collection.children.link(col)
matcache = {}
for it in d["items"]:
    V, VT, groups = load_obj(it["mesh"])
    M = np.array(it["m"])
    P = (M @ np.c_[np.array(V), np.ones(len(V))].T).T[:, :3]
    verts = [U2B(p) for p in P]
    faces, fmat = [], []
    sub = it.get("sub")
    use = list(enumerate(sub)) if sub else list(enumerate(range(len(groups))))   # (material slot, submesh)
    for mi, gi in use:
        if gi < len(groups):
            for f in groups[gi]: faces.append(f); fmat.append(mi)
    me = bpy.data.meshes.new(it["meshName"]); me.from_pydata(verts, [], faces); me.update()
    if VT:
        uv = me.uv_layers.new(name="UV")
        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index; uv.data[li].uv = VT[vi] if vi < len(VT) else (0, 0)
    lmfile = None
    if it.get("lm") is not None and it["lm"] < len(d["lightmaps"]) and d["lightmaps"][it["lm"]] and os.path.exists(os.path.join(out, it["mesh"] + ".uv2.json")):
        U2 = json.load(open(os.path.join(out, it["mesh"] + ".uv2.json"))); sx_, sy_, ox_, oy_ = it["lmst"]
        uvl = me.uv_layers.new(name="UV2")
        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index; u = U2[vi] if vi < len(U2) else (0, 0)
                uvl.data[li].uv = (u[0] * sx_ + ox_, u[1] * sy_ + oy_)
        lmfile = d["lightmaps"][it["lm"]]
    for gi in range(len(use)):
        info = it["mats"][gi] if gi < len(it["mats"]) else (it["mats"][-1] if it["mats"] else None)
        tex = info.get("tex") if info else None
        alpha = bool(info and info.get("cut", 0) > 0.02)
        cutoff = (info or {}).get("cutoff", 0.5)
        key = json.dumps([tex, alpha, info and info.get("color"), info and info.get("scale"), info and info.get("offset"), cutoff, lmfile])
        if key not in matcache: matcache[key] = make_mat(f"m{len(matcache)}", tex, lmfile, alpha, info.get("color") if info else None, info.get("scale") if info else None, info.get("offset") if info else None, cutoff)
        me.materials.append(matcache[key])
    for p, mi in zip(me.polygons, fmat): p.material_index = mi
    ob = bpy.data.objects.new(it["path"].split("/")[-1], me); col.objects.link(ob)

T = d["terrain"]
if T:
    hts = np.load(os.path.join(out, "heights.npy"))
    step = max(1, (hts.shape[0] - 1) // 256)
    h = hts[::step, ::step]; nz, nx = h.shape
    sx, _, sz = T["size"]; px0, py0, pz0 = T["pos"]
    verts = [(px0 + i / (nx - 1) * sx, pz0 + j / (nz - 1) * sz, py0 + h[j, i]) for j in range(nz) for i in range(nx)]
    faces = [(j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i) for j in range(nz - 1) for i in range(nx - 1)]
    me = bpy.data.meshes.new("terrain"); me.from_pydata(verts, [], faces); me.update()
    uv = me.uv_layers.new(name="UV")
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index; j, i = divmod(vi, nx); uv.data[li].uv = (i / (nx - 1), j / (nz - 1))
    me.materials.append(make_mat("terrain", "terrain_lit.png" if os.path.exists(os.path.join(out, "terrain_lit.png")) else "terrain_tex.png"))
    ob = bpy.data.objects.new("terrain", me); col.objects.link(ob)

if kw.get("mode") == "height":   # every surface shows its world height (Unity y) as a raw value: (y - 30) / 60
    hm = bpy.data.materials.new("height"); hm.use_nodes = True; nt = hm.node_tree; nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial"); em = nt.nodes.new("ShaderNodeEmission"); geo = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ"); mr = nt.nodes.new("ShaderNodeMapRange"); mr.inputs[1].default_value = 30; mr.inputs[2].default_value = 90
    nt.links.new(geo.outputs["Position"], sep.inputs[0]); nt.links.new(sep.outputs[2], mr.inputs[0]); nt.links.new(mr.outputs[0], em.inputs["Color"]); nt.links.new(em.outputs[0], o.inputs[0])
    for ob in col.objects:
        if ob.name.startswith("Tree") or ob.type != "MESH": continue
        ob.data.materials.clear(); ob.data.materials.append(hm)
    for ob in list(col.objects):
        if ob.data.name.startswith(("MapleTree", "CarrotTree", "CoconutTree", "Plain_Fern")): bpy.data.objects.remove(ob)
    if "only" in kw:   # keep only meshes whose name has one of these words (terrain = "terrain")
        keep = kw["only"].split("+")
        for ob in list(col.objects):
            if not any(w in ob.name or w in ob.data.name for w in keep): bpy.data.objects.remove(ob)
# camera straight down
if box is None:
    xs = []; zs = []
    if T: xs += [T["pos"][0], T["pos"][0] + T["size"][0]]; zs += [T["pos"][2], T["pos"][2] + T["size"][2]]
    for ob in col.objects:
        for c in ob.bound_box: pass
    for ob in col.objects:
        if ob.name == "terrain": continue
        for v in ob.data.vertices: xs.append(v.co.x); zs.append(v.co.y)
    box = [min(xs), min(zs), max(xs), max(zs)]
x0, z0, x1, z1 = box
w, hgt = x1 - x0, z1 - z0
cam = bpy.data.cameras.new("cam"); cam.type = "ORTHO"; cam.ortho_scale = max(w, hgt); cam.clip_end = 5000
co = bpy.data.objects.new("cam", cam); sc.collection.objects.link(co)
top = CEIL if CEIL is not None else 1000
co.location = ((x0 + x1) / 2, (z0 + z1) / 2, top); co.rotation_euler = (0, 0, 0); cam.clip_start = 0.01
sc.camera = co
r = sc.render
if w >= hgt: r.resolution_x = PX; r.resolution_y = round(PX * hgt / w)
else: r.resolution_y = PX; r.resolution_x = round(PX * w / hgt)
r.resolution_percentage = 100
for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
    try: r.engine = eng; break
    except TypeError: pass
r.film_transparent = True
try: sc.view_settings.view_transform = "Raw"
except TypeError: sc.display_settings.display_device = "None"
r.filepath = png; r.image_settings.file_format = "PNG"; r.image_settings.color_mode = "RGBA"
if kw.get("mode") == "height": r.image_settings.color_mode = "BW"; r.image_settings.color_depth = "16"; r.film_transparent = False; sc.world = sc.world or bpy.data.worlds.new("w"); sc.world.use_nodes = False; sc.world.color = (0, 0, 0)
bpy.ops.render.render(write_still=True)
print("RENDERED", png, r.resolution_x, r.resolution_y, box)
