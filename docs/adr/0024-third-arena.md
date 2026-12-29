# ADR 0024 — Third arena: Reactor Containment (Реакторный контур)

- Status: accepted
- Date: 2026-12-29
- Scope: `src/features/arena/**`, `tests/v9.test.ts`, `tests/v11.test.ts`, the new
  map card `public/assets/maps/map-reactor.jpg` and its generated manifest entry.

## Context

Ridge ("Небесный рубеж") is a tall open-sky roof climb; Foundry Yard
("Литейный двор") is a wide, flat M-shaped casting mezzanine over a low central
court. G3 asks for a third full arena that is playable everywhere a level id
is accepted and clearly distinct from both in topology, height distribution and
art. `arena(scene)` already caches one group per visited level and switches
visibility + fog, so the third arena joins the same builder map rather than
introducing another cache or changing `ViewCombat.arena`.

## Decision

1. **Reactor Containment is the third `LevelConfig`**:
   `id: 'reactor'`, `name: 'Реакторный контур'`, `code: '31'`, accent
   `'#4fe3ff'`, `width: 4480` (narrower than ridge 4680 and foundry 5040).
   `levels = [ridge, foundry, reactor]`; ridge stays first/default and its FNV
   guard is unchanged, foundry is untouched.
   - **Convex crown / inverted-arch topology** in 31 slabs. A full-width base
     deck at `y=989` carries corner cover cells. Start decks at `y=840` (spawns
     `[166,840] [430,840] [300,989]`, mirrored for team 1) flank open wells
     `[760,970]` and `[3510,3720]`.
   - From each landing (`840`) a ramp rises to a side box at `y=706`
     (A at `x=1750`, C at `x=2730`, radius 88, rate 1), then a steep short ramp
     climbs to the central crown at `y=594` (B at `x=2240`, radius 100, rate 2).
     The profile is therefore `840 → 706 → 594 → 706 → 840`: the centre is the
     highest point, opposite foundry's sunken court and ridge's ascending
     objective order. All main-route surfaces stay in `[594, 840]`, which
     keeps the existing ridge-shaped bot navigation inside its generic branch.
   - **Side pockets and ring galleries**: two capsule `pocket` alcoves at
     `y=704` (x `120..400`, `4080..4360`) and two violet `ring` galleries at
     `y=470` (x `1580..1840`, `2640..2900`). Four powered magnetic pads at
     `[620,840] [3860,840] [1884,706] [2596,706]` throw fighters to pockets
     (start pads) and rings (pod pads). Rings can also be jumped to from the
     crown edges.
   - **Cover and crouch routes**: capacitor `cargo` cells on landings, boxes,
     crown edges, rings and base corners (10 total); two hanging coolant `vent`
     ducts under the landings (`x=1210..1280`, `3200..3270`, depth 57 from
     `y=882`, 50 units above the base) form crouch tunnels. Boundary walls and
     the roof match the shared collision envelope.
   - Landings, boxes and pockets keep clear footprints so crouching, cargo
     vaulting and pad launches never collide with a site margin.

2. **Own view builder** `view/reactor.ts` reuses `ironwork`, `cladding`, shared
   atlases and `halo`, adding only two in-memory data textures: a 1024×326
   navy/indigo/cool-cyan plasma-haze panorama and a 32 px hex-perforated blue
   steel deck tile. Palette: abyssal navy, slate blue, copper windings, ion
   cyan `#4fe3ff`, violet `#a27bff` and ice white — no ember orange or sunset
   vermilion as the dominant light. Landmarks: a layered containment sphere
   with pulsing core, static hoops and three slowly precessing gyro rings,
   26 orbiting ion motes, two flanking reactor pylons with copper conduits,
   a tall central control vault behind it, waisted far coolant towers with
   lit bands, antenna masts, geodesic domes and skybridges, cold ceiling
   lamps with light cones, copper coolant mains with sight-glasses, capsule
   side pockets with warm service lamps, violet ring galleries with trussed
   underbellies, cyan/violet-Ion cargo cells, hazard-lipped ducts, four
   coil pads and drifting ion dust / steam plumes. Scene budget in the Node
   fake-scene test stays well under ridge's (foundry-level meshes, ~33k
   triangles, about half ridge's sprites).

3. **Switch/dispose** adds `reactor` to the existing `builders` map and a cool
   fog colour `0x0c1a33` (ridge `0xa699ab`, foundry `0x27171a`). Each visited
   arena still owns one lazily built `arena:<id>` group; only the active group
   is visible and updated. Cycles `reactor → foundry → ridge → reactor` reuse
   the same three groups, and `disposeRoom(scene)` releases owned resources of
   all three; the stale-parent detection rebuilds fresh groups if the host
   clears the scene and calls the closure again. No changes to `GameView`,
   UI or the online projection were needed.

4. **Map card, selection and assets**: an original procedural 1280×720 JPEG
   `public/assets/maps/map-reactor.jpg` was generated from the same arena
   design (crown profile, pockets, rings, core, coolant towers). The standard
   `npm run assets:sync` added only the `maps/map-reactor` entry to both
   manifests. Because `src/ui/hangar/modes.ts` iterates `levels` dynamically,
   the existing map picker shows all three cards; in Chromium the card image
   loads, selection persists as `levelId: 'reactor'`, a match starts on the
   reactor, and switching reactor → foundry → ridge → reactor in one page
   session produces no page/console errors. `tests/resources.test.ts` (foreign
   WIP) passes unmodified because every level now has a complete asset group
   in the manifest.

5. **Tests**:
   - `arena.test.ts`: three levels, ridge FNV guard and all foundry checks
     verbatim, plus reactor metadata/uniqueness, 31-slab format/kinds, width &
     height profile versus both arenas, enclosure, supported spawns/pads/
     centre, convex site heights and full site-band walkability, open wells,
     50-unit vent clearance and ring headroom over boxes.
   - `gameplay.test.ts`: real `createMatchKernel` on foundry **and** reactor in
     domination / artifact / crystal / survival (360 ticks each) with objective
     placement per level; online `projectRemoteSnapshot` for both; all four
     heroes run the full reactor crown arch (A→B→C) and the foundry mezzanine,
     steer both start pads into both pockets, both pod pads onto both rings,
     and every hero launches safely off all six pads across the two arenas.
   - `view/arena.test.ts`: foundry and reactor builders built without WebGL
     against ridge budgets, data textures, finite transforms, animation of
     three gyro rings / sky / plumes / chevrons; switching reuses three groups
     across ridge/foundry/reactor cycles with per-arena fog and visibility;
     dispose covers owned resources of foundry + reactor and rebuilds cleanly.
   - `tests/levels.test.ts` now exercises reactor automatically: open wells,
     vent crouch tunnels, slab integrity/end caps, spawn margins and every bot
     path to all three sites; `tests/v9.test.ts` loops 3 arenas × 9 modes;
     `tests/v11.test.ts` expects `[ridge, foundry, reactor]` and keeps all
     ridge/foundry assertions while adding the convex reactor invariant.

## Consequences

- Reactor is selectable in the hangar map picker and accepted by every mode,
  trial/run and own-server `levelId` path through `getLevel`, with no kernel,
  server or UI edits.
- RU name only until an EN i18n slice lands; campaign missions remain on ridge.
- `battle/ai/routes.ts` is still ridge-shaped. Reactor's main route was kept in
  the generic height window so existing bots reach all three sites in the
  legacy path test, but bots do not deliberately use the pockets, ring
  galleries or pads; a generic navigation ADR is still desirable.
- Visiting all three arenas in one `GameView` keeps three bounded scene groups
  resident until view disposal; this is the intentional trade-off for instant
  switching. A fourth arena must join the same map/cache.
- This closes 3/3 arenas only. G3 is **not** finished: remaining missions/acts,
  three new boss types, EN localization and real-device QA are still open.
