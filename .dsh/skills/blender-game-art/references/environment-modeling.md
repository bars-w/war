# Environment modeling

- Design the playable route/landmark first; classify hero, modular kit, reusable prop, or backdrop. The environment is a play space, not isolated models.
- Establish scale cues (door/step/rail heights). Export objects with origins at logical ground contact; placement belongs to the scene.
- Terrain/sky islands: build top walkable surface, edge/cliff profile, supporting underside, and distant masses in layers. Avoid a flat plane or noisy displaced ball.
- Architecture needs functional structure: foundations/supports, roofs/caps, thresholds, joints, a reason it stands/hangs. Repeat kit rhythm, then break it at hero junctions.
- Build modular kits on a consistent grid/trim system; hide seams with structural trims, footing, terrain overlap. Check assembled gaps, floaters, z-fighting.
- Model collision/walkable proxies deliberately; keep decorative rock/trim out. See [collision-meshes](collision-meshes.md).
- Use low-detail variants/chunks for distance; keep near-path silhouettes richer. Only rigid static pieces may merge for runtime batching.
- Name parts for assembly, apply transforms, preview the composed kit in final lighting and gameplay cameras—not only each asset in isolation. Budget the worst visible composition, not only unique files.
