# Character modeling

- Start from turnaround silhouettes (front/side/three-quarter) and a gameplay-distance thumbnail. Fix height (meters), head-to-body ratio, pose, and one identifying shape before detail.
- Build designed primary masses; exaggerate hands/feet/signature props when they carry readability. Keep joints and costume layers purposeful with thickness/material zones.
- Place deformation loops at shoulders, elbows, hips, knees, neck; follow bending/twist and avoid visible poles. See [topology](topology.md).
- Simplify faces/hands to readable planes/forms (eye line, brow/visor, jaw; blocked fingers with thumb) unless close camera needs detail. Avoid tiny accessories that vanish or clip.
- Keep clean neutral rest pose, single connected armature without stray helpers, root at ground. Apply transforms/fix mirrored scale before export.
- Normalize skin weights; keep about four influences per vertex for WebGL. Test extreme bends, reach, crouch, twist; fix unweighted verts, collapse, clipping. Put rigid attachments on one bone/material; only merge when no removal is needed.
- Export only intended meshes, armature, materials, named actions. Inspect skeleton, bounds, skin and clip names in the GLB; verify poses in Three.js. Pair with [game-animation](../../game-animation/SKILL.md).
- Budget skinned triangles, bones, material slots, and textures at gameplay camera, not just a beauty render.
