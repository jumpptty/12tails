# PVP map renders (วางกลยุทธ์ PVP)

Top-down pictures of the 9 BB PVP maps that the Bible's วางกลยุทธ์ PVP tool draws on (`TOOL_ART.PvpMap<id>` in `12t_projects/bible/assets.js`). They were made on 2026-12-03 from the BB client in `12TailsOnline_Data/` (Unity 3.5.7). These are the scripts and the steps to make them again.

## Scenes

The level file is the **build index − 1** (`mainData` BuildSettings lists the scenes; `level<N>` = scene N + 1).

| Map | Scene | Level file | Crop (Unity x0, z0, x1, z1 m) | Roof cut (`ceil`) |
|---|---|---|---|---|
| Fire Arena | M981_FireArena | level140 | -36, -36, 36, 36 (the main ring only, user 2026-12-03) | 64 |
| Battle Colosseum | M982_BattleColosseum | level141 | -42, -17, 42, 67 | |
| Crystal Defense | M983_CrystalDefense | level142 | -125, -170, 125, 215 | |
| Steel Chaos | M984_SteelChaos | level173 | -88, -88, 88, 88 | 62 |
| Desolate War | M985_DesolateWar | level174 | -75, -180, 75, 180 | |
| Fallen Shadow | M986_FallenShadow | level247 | -78, -79, 78, 75 | |
| Victory Bridge | M987_VictoryBridge | level263 (level175 is an older copy) | -60, -350, 60, 350 | 72 (removes the cave roof over both bases, user 2026-12-03) |
| Guild War | M988_GuildWar | level270 | -125, -205, 130, 205 | |
| Championship Arena | M991_ChampionshipArena | level208 | same scene as M982: the tool reuses M982's picture | |

## Steps

Needs Python with UnityPy 1.25 + numpy + Pillow, and Blender 5.1. Run them from a scratch folder, never from the repo.

```sh
py dump_scene.py level270 out/M988            # meshes (OBJ), textures, lightmaps, markers, terrain -> out/M988/scene.json
py compose_terrain.py out/M988 8              # blends the splat layers (8 px/m) and multiplies the terrain lightmap
blender -b --factory-startup -P render_top.py -- <abs>/out/M988 <abs>/out/M988.png 2048 box=-125,-205,130,205 [ceil=62]
```

Then save each PNG as WebP (quality 88) into `TOOL_ART` and run `node scripts/bible_assets.js stamp`. The objective markers (start / respawn / spawn points, altars, gates, switches, flags, turrets, mirrors, warps) are read from `scene.json` (`markers` + items under `SceneObjects/Icons`) and converted to 0..1 picture coordinates with the crop box; they live in `PVP_MAPS` in `index.html`. Key structures that are scenery rather than Icons (Victory Bridge towers by team and statues, Crystal Defense camp tower, Fire Arena totem) are added by hand from their transforms (`EXTRA` in the sync script of 2026-12-03).

## Traps found (all handled in the scripts)

- **Triangle strips:** Unity 3.x submeshes carry `isTriStrip` instead of `topology`, and UnityPy then reads every submesh as a strip, which turns plain-triangle submeshes into long stretched slivers. `dump_scene.py` sets `topology` from the flag before exporting.
- **Terrain heights are stored x-major** (`[x][z]`): transpose them. Checked against the water meshes of Crystal Defense and Guild War.
- **Static batching:** a `Combined Mesh (root: scene)` is already in world space; draw only the renderer's `m_SubsetIndices` submeshes with an identity matrix.
- **The exporter's OBJ** mirrors X and starts with an empty object-name `g` line; the renderer undoes the mirror and drops that line.
- **Built-in meshes** (`library/unity default resources`, path id 10209 = the 10 x 10 m Plane, used by water) are not in the build: written by hand.
- **Pillow premultiplies alpha** when resizing an RGBA splat map: resize each channel on its own.
- **Lightmaps** are RGBM (`rgb × a × 8`, gamma space). Only the brightness is used, because the decoded colour came out purple. The terrain lightmap is the one lightmap index no renderer uses (UV = terrain-normalised x / z).
- Characters / monsters (`CharacterController`, `SkinnedMeshRenderer`, anything under `Teams/`) are skipped; editor gizmos (`StartPoint_tri`, `SpawnPoint_tri`, `BorderLine_tri` …) become markers instead of geometry.
- Fallen Shadow's thin black arrows from the centre to the platforms are in the scene data (not a decoding fault).

## Walkable grid for the menu art (Guild War)

`colgrid.py` builds `PVP_ART_GRID` (159 x 256 cells of 8 px on the 2048 px picture, 1 = blocked) from the game's own **WarFortress mesh collider** in `level270`: upright faces that reach the floor (lowest point under 51.5 m, top over 51 m) are walls, fences and bridge rails; flat faces between 47.5 and 50.4 m are decks; water is the moat's colour in the render, minus decks. Gate colliders are separate boxes and are left out, so every doorway and archway is open. A cell is blocked when over 12 % of it is. It needs `out/M988.png` and `out/h_T.npy` (the terrain height render: `render_top.py ... mode=height only=terrain`, saved as metres) beside it, and prints whether every flag and switch can be reached from the bottom spawn. Paste the `grid.json` it writes into `PVP_ART_GRID` in `index.html`.

Tried and dropped: guessing walls from colours (shadowed grass looks like wall) or from a height render (the fences are low, the bridges are part of the fortress mesh, and the ditches in the fields sit below the water line).
