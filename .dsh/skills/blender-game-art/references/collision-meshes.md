# Collision meshes

- Gameplay collision is an asset↔code contract, not an automatic glTF feature. Agree whether proxies are exported as named nodes, kept source-only in `.blend`, or generated in code.
- Model simple proxies separately: boxes/capsules/convex hulls for characters/props; low-poly decomposition/hull for concave static pieces; thin boxes for walls/floors. Tens of triangles per proxy, not hundreds; exclude decorative bevels, foliage cards, antennae.
- Name `COL_<Asset>_<Part>`, keep out of render meshes/materials. If exported, loader must explicitly recognize them; never draw them as visuals or let them accidentally be picked as visible raycast targets.
- Place proxies at real contact boundaries; check wall thickness, step heights, slopes, headroom, gaps between modular pieces. Visible detail may exceed collision, but blocking volumes should match where it matters.
- Dynamic rigid bodies use convex shapes/verified constraints, not high-poly meshes. Character/sphere collision is often more stable as code shapes.
- Match gameplay scale/units; apply transforms and verify bounds after import. No negative scale/rotation on proxies.
- Test at real movement speeds/camera modes: high-speed crossings, slopes, corners, doorways, push-out recovery. An untested/unreferenced proxy isn't implemented.
- Document proxy ownership in the manifest and cover with an integration/unit check where practical.
