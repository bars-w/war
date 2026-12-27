# Performance checklist

Starting guides for browser games, not hardware facts. Agree target FPS, resolution, content density, and device tiers; calibrate by measurement.

| Tier | Calls/frame | Visible tris | Texture memory | Typical settings |
| --- | --- | --- | --- | --- |
| Low/older mobile | 60–100 | 80–150k | 32–48 MB | DPR/render scale ≤1, shadows off/one small, no post, fewer particles |
| Mid/mobile or entry desktop | 100–180 | 200–350k | 64–96 MB | DPR cap ~1–1.25, selective LOD, one 1024 shadow map, light/no post |
| High desktop | up to ~300 | 500–750k | 128–256 MB | DPR cap ~1.5–2, 1–2 shadows ≤2048, selective post |
| Ultra | up to ~500 | 0.8–1.2M | up to ~384–512 MB | Full effects only with measured headroom |

At 60 FPS total frame budget is 16.7 ms. A practical starting target is main-thread CPU work ≤~8 ms and GPU ≤~11 ms with headroom; at 30 FPS, 33.3 ms. Report median, p95, and worst hitches after warm-up.

## Profiling loop

1. Freeze camera, seed, state, viewport/DPR, tier, cache and build mode; use production unless measuring dev overhead.
2. Warm up assets/shaders. Capture 10–30 s including the densest view and heavy action.
3. Record frame times/long frames, JS CPU profile, GC, and renderer counters.
4. Classify: calls → batching/culling/tiny props; triangles/skinning → LOD/decimation; resolution sensitivity → pixels/post/overdraw; JS self-time → loops, allocations, physics, UI; hitches → compile/decode/lazy loads.
5. Change one thing and rerun identically. Keep only if frame cost and visual quality both hold.
6. Repeat on the lowest tier and a real target device class when possible. Headless/software output is not phone performance evidence.

## Draw-call and lifecycle audit

- [ ] Repeated identical assets use instancing; geometry/material shared; tiny hidden decor removed.
- [ ] Only rigid, static, non-animated meshes merged; skinned/morph/hinged/collectible/interactive nodes separate.
- [ ] Material count small/stable; no first-use or combat-time shader/material creation.
- [ ] LOD thresholds have hysteresis; bounds correct after geometry/skin changes; chunks cull off-screen sets.
- [ ] Every owned geometry/material/texture/render target/custom buffer is disposed at the right lifetime.
- [ ] Listeners, RAF, timers, observers unregistered; pools reset all state and cap size.
- [ ] Restarting levels several times leaves `renderer.info.memory.*` and JS heap stable; canvas count constant.
- [ ] Finished animation callbacks cannot touch pooled/reused actors; removed mixers/actions/listeners released.
- [ ] Context loss/visibility resume does not duplicate hooks or cause catch-up bursts.

## Lookdev cost audit

- [ ] Only key lights cast shadows; casters/receivers curated; shadow camera tight; map size/update frequency tiered.
- [ ] Static lighting/shadows baked/cached where practical; decorative glows are emissive rather than many realtime lights.
- [ ] Each post pass has a visual owner and lower-tier fallback; internal resolution intentional.
- [ ] Particle/overdraw/transparent area budgets set and checked; reduced-motion variants keep feedback.

## Report format

Build/mode; target tier/device or profile; viewport/DPR; fixed scene/state; warm-up and capture duration; before/after median, p95, worst; renderer counters; visual evidence path; unmeasured risks (e.g. no physical phone). Never report an unrun benchmark as proof.
