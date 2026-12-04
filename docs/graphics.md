# 主相机光影（画质档位与后处理）

> 状态：现行
> 负责范围：主相机的色调映射、AO/泛光/阴影/体积光等后处理、画质档位与自动降档、后台光影配置接口及验证脚本。
> 代码入口：`web/src/look/post.ts`、`web/src/look/gfx-state.ts`、`web/src/look/sun-shadows.ts`、`web/src/look/quality-table.ts`、`web/src/look/taa.ts`、`web/src/look/clouds-volumetric.ts`、`lib/gfx.ts`
> 最后核对：2026-12-04

## Main-camera graphics

Scene materials apply native tone mapping (`neutral` by default) **before** the existing display-space atmosphere, including when rendering into the composer's FP16 target. Three r180 normally disables both native tone mapping and display conversion for offscreen draws. `DisplayScenePass` scopes Three's presentation-target flag (`isXRRenderTarget`) and output color space to the scene draw only. It does not start an XR session or change material hooks. The scene color is decoded back to linear for AO/bloom, or folded into grading when no intervening effect needs it. The last pass encodes to the display. SMAA stays off when the other effects and grading adjustments are off: even SMAA alone intentionally changes edge pixels. Mid/high still use the composer in that state.

After building, `node scripts/verify-gfx-parity.mjs` freezes each camera at DPR 1 and compares 800×450 canvas pixels against neutral low direct. A pixel differs when any RGB channel differs by more than 8; more than 1% fails. Captures include Elephant Trunk Hill at noon and night and a separate night street with effects on and with just AO disabled.

The first terrain frame does not wait for effects. Subsequent main-camera frames use N8AO, threshold bloom, the selected tone mapper and (except on low) SMAA. Offscreen callers still render directly. Desktop defaults to mid; strict touch-only devices (`isStrictMobileDevice()`: coarse pointer and no fine pointer) default to low and, unless a tier is pinned or stored, start in direct mode. The graphics selector in the range panel is independent of tile radius. `?gfx=low|mid|high` overrides `glol.gfx` at entry. A continuous three seconds of frames over 25 ms (below 40 FPS) lowers the tier; `?verify&gfx=…` pins the benchmark tier.

| Tier | AO | Bloom | Daytime sun shadows | Additional |
| --- | --- | --- | --- | --- |
| low | off; optional half-resolution, four samples | off | off | native tone mapping, single fullscreen grade only if needed |
| mid | half-resolution | threshold | single 2048² by default, PCF soft | SMAA |
| high | full-resolution | threshold | PCSS blocker search | godrays, depth of field, volumetric clouds, temporal AA (TAA) |

The per-tier costs are declared once in `web/src/look/quality-table.ts` (`qualityFor(tier)`): `renderResolution` caps the adaptive-DPR ceiling, `shadowDistance` caps `shadow.distance` in metres, `shadowQuality` selects `off`/`pcf`/`pcss`, `reflectionQuality` is the planar water-mirror render scale, `temporalAA` enables the high-tier resolve, `dof` carries the high-tier focus distance, circle-of-confusion band and aperture, and `clouds` switches the volumetric cloud layer on. The shared `lib/gfx.ts` schema and `/api/gfx` are unchanged: presets still own exposure, bloom, AO, shadow strength and tone mapping.

High resolves with temporal anti-aliasing instead of SMAA (`web/src/look/taa.ts`). The scene projection is jittered by a Halton (2,3) sub-pixel offset each frame; the resolve reprojects the previous image through the depth buffer with the previous view-projection, clamps the history to the 3x3 neighbourhood min/max of the current frame, and mixes with a 0.9 feedback factor. There are no motion vectors, so moving geometry is contained by the clamp rather than reprojected. History is the previous final image copied from the drawing buffer (8-bit sRGB, decoded to linear for the blend) and is dropped on a tier/AA change, buffer resize, camera teleport, and each day/dusk/night segment change. Mid keeps SMAA and low is unchanged; the pass is the last one, so it owns the display encode exactly as SMAA does on mid.

High keeps the depth-of-field pass enabled with the table's subject distance (5 m), CoC band (0.06 of it) and aperture (f/2.8). `post.ts` sets `focusDistance` to 5 m and `focusRange` to focus/band ≈ 83 m, so the subject stays sharp and the blur ramps in across the street and the skyline; `bokehScale` is the preset bokeh times the aperture. The `/api/gfx` dof switch still disables it, and mid/low never run the pass.

High also draws a low-cost volumetric cloud layer (`web/src/look/clouds-volumetric.ts`): a screen-space raymarch between 620 m and 1150 m, six jittered steps of three-octave value noise at half resolution on each axis (a quarter of the pixels), clipped against scene depth and composited before bloom. It protects the frame budget by itself: 30 cloud-less frames measure a baseline, then the layer disables itself for the session if 90 cloud frames run more than 5% slower. `?clouds=off` skips clouds; `?clouds=on` requests the trial without bypassing its safety check.

`GET /api/gfx` returns shared defaults or the last audited configuration. Verified admins use `GET/PUT /api/admin/gfx` or the 光影 form. Invalid payloads are rejected; clients fall back to local defaults when the public endpoint is unavailable. Changes apply on next entry. Presets can be sparse (e.g. `presets.dusk.bloom.intensity`); absent values inherit the global value. Numeric controls blend over the time system's hours. Map size, switches and the tone mapper change at segment midpoints. Exposure multiplies the existing environment exposure.

With `?debug`, use `window.gfx.set({shadow:{strength:0.4}})`, `window.gfx.toggle('bloom')`, or `window.gfx.select('high')`. Enable DOF in high only. Intensity and radius are independent. Tune AO first with bloom/shadows disabled, then compare shadows with identical camera and time, before enabling godrays.

Low uses `ao.lowEnabled` (default false); `window.gfx.set({ao:{enabled:true}})` while low enables it. Sustained frame times over 25 ms demote high → mid → low → direct. Direct bypasses global grading; manually selecting a tier re-enables it. Mid shadows refresh every `shadow.updateEvery` frames (default 3), or sooner when the target moves `shadow.moveThreshold` metres. `shadow.distance` is the shadow camera width (150 m default). Eligible opaque meshes intersecting that camera's frustum cast, including world-sized building and peak batches; the GPU clips their active triangles against the orthographic light volume.

N8AO consumes the composer's stable scene depth but does not render geometry itself. Its settings scene deliberately has no Three fog: the main scene's `Fog(0,1)` enables a custom atmosphere shader and is not a physical one-metre visibility limit. Passing that placeholder into N8AO makes its compositor remove ambient occlusion beyond one metre.

High-tier rays reconstruct the view to the first opaque surface and sample the directional shadow map at 32 positions with a Bayer-jittered start. Lit samples add density times step length; shaded and out-of-map samples contribute nothing. A forward phase weights the sum towards the sun, then the bounded light contribution is added to the scene colour.

`node scripts/verify-gfx-occlusion.mjs` checks midday shadow draws across two refresh cycles. At the frozen walk camera, AO at intensity 8 / radius 12 must change at least 3% of pixels by over 8 in any RGB channel. The same gate applies at the gatehouse wall foot at intensity 1 / radius 2 (the shipped defaults in `lib/gfx.ts` are now 1.5 / 2.5). The ray comparison checks the original backlit wall ROI and also captures a west-facing 16:00 view.

Build both projects with the same release world in `public/world`, then run `GFX_BASELINE=../baseline node scripts/verify-gfx.mjs`. `GFX_OUT` selects the capture directory. Three rounds cycle baseline/low/mid/high for each hour. Each measurement discards 30 warmup frames and averages 120 frames; the report gives the median and max-minus-min across rounds. GL draw commands (counting multi-draw subdraws), triangles and runs of draws to the same framebuffer include reflections on both builds. Casters counts eligible visible meshes rather than shadow-map refreshes. JS gzip covers scripts received before the first terrain frame only. `node scripts/verify-gfx-night.mjs` checks high-tier walk interactions and captures local simulated multiplayer participants; it does not log in to production.
