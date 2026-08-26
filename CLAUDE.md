# CLAUDE.md — Carstasy

Operating contract for AI-assisted work in this repository.
The authoritative product spec is [docs/SRS.md](docs/SRS.md). The delivery plan is [docs/ROADMAP.md](docs/ROADMAP.md).
**When this file and the SRS disagree, the SRS wins for *what* to build; this file wins for *how* to build it.**

---

## 1. What Carstasy is

Persistent multiplayer **2D side-view pixel-art open-world driving game** for the browser.
Players drive, walk, own and customize vehicles, and explore stylized real-world regions that run on their
own real local time and weather. Manual transmission is a core skill mechanic.

Stack: **TypeScript everywhere** — Phaser 3 + Web Audio (client), Colyseus (realtime), Fastify + PostgreSQL + Redis (persistence).

---

## 2. Repository map

Single monorepo, pnpm workspaces + Turborepo.

```
apps/client      Phaser game client (Vite)            @carstasy/client
apps/server      Colyseus realtime region servers     @carstasy/server
apps/api         Fastify REST API + persistence       @carstasy/api

packages/shared-types    Cross-cutting TS types + Colyseus schema    @carstasy/shared-types
packages/physics         Headless deterministic vehicle sim          @carstasy/physics
packages/game-data       Vehicle/part/palette/economy data + loaders @carstasy/game-data
packages/region-schema   Region definition schema + validation       @carstasy/region-schema
packages/event-schema    Event definition schema + validation        @carstasy/event-schema
packages/utilities       Math, seeded RNG, time, geo helpers         @carstasy/utilities

tools/asset-forge          Procedural pixel-art PNG generators
tools/audio-forge          Procedural audio (WAV/OGG) synthesis
tools/asset-validator      Enforces canvas/origin/palette/naming contracts
tools/sprite-atlas-builder Packs sprites into atlases
tools/region-builder       Bakes region source data into runtime region packages
tools/geographic-importer  OSM extraction
tools/map-processor        Geometry simplification + normalization

assets/          Runtime assets (Git LFS). Generated + hand/AI-authored.
source/          Editable source files (aseprite, audio projects). Never the only copy.
docs/            SRS, roadmap, architecture, guides, reference imagery.
infrastructure/  Docker compose, deployment, monitoring.
```

### Dependency direction — enforce strictly

```
apps/*  →  packages/*  →  (nothing but packages/utilities)
```

- `packages/*` must **never** import from `apps/*`.
- `packages/physics` must be **headless**: no Phaser, no DOM, no `window`, no Node-only APIs.
  It runs verbatim on the client (prediction) and the server (authority). This is non-negotiable —
  it is the mechanism by which client prediction and server authority stay in agreement.
- `packages/shared-types` must have **zero runtime dependencies** beyond `@colyseus/schema`.
- Client code must not import from `apps/server`; both import from `packages/*`.

---

## 3. Canonical constants — do not redefine locally

These live in `packages/game-data/src/constants.ts` and are the single source of truth.
Never hardcode these numbers in a feature file; import them.

| Constant | Value | Meaning |
|---|---:|---|
| `NATIVE_WIDTH` | 640 | Virtual render width in native pixels |
| `NATIVE_HEIGHT` | 360 | Virtual render height in native pixels |
| `PIXELS_PER_METER` | 16 | World scale. 1 metre = 16 native pixels |
| `PIXEL_SCALE` | 1 | Assets are authored 1:1. Upscaling is integer-only, at the viewport |
| `FIXED_TIMESTEP_HZ` | 60 | Physics tick rate (fixed, deterministic) |
| `SERVER_TICK_HZ` | 20 | Colyseus state broadcast rate |
| `CHUNK_WIDTH_M` | 128 | Region chunk width in metres |

Derived: the camera shows **40 m** of world at native resolution.

### Camera policy

**No dynamic zoom.** Zoom below 1.0 breaks integer pixel alignment and violates SRS §30A.5
(nearest-neighbour, no blurry interpolation). Speed is communicated instead by a
**speed-proportional forward look-ahead offset**, motion smear VFX, and audio.
Camera position snaps to integer native pixels before rendering; smoothing happens on the
pre-snap target, never on the final draw position.

### Vehicle sprite contract

Every vehicle and **every modular part for that vehicle** shares one canvas per size class:

| Class | Canvas (px) | Origin | Typical body length |
|---|---|---|---|
| `compact` | 112 × 56 | (56, 50) | ~4.2 m |
| `sedan` | 128 × 64 | (64, 56) | ~4.9 m |
| `suv` | 128 × 72 | (64, 64) | ~4.9 m |
| `truck` | 192 × 96 | (96, 86) | ~7.5 m |

Origin sits at the **ground-contact centreline** (x = canvas centre, y = tyre contact line).
Wheel centres, attachment points and the body baseline are declared in the vehicle's
`metadata/vehicle.json` and validated by `tools/asset-validator`. A part that does not align
is a **build failure**, not an art note.

---

## 4. Hard invariants

Violating any of these is a bug regardless of whether tests pass.

1. **Server is authoritative** for money, inventory, ownership, rewards, damage results, event
   completion, licenses, position and speed validation. Client input is *intent*, never truth. (SRS §46)
2. **Physics is deterministic and shared.** Fixed timestep, no `Math.random()` in the sim (use the
   seeded RNG from `packages/utilities`), no wall-clock reads. Same inputs produce same outputs, on both ends.
3. **Region state is region-specific.** Local time, weather, lighting, audio and surface state come from
   the *destination region*, never the player's real-world GPS. (SRS §63.1–2)
4. **Vehicles face either direction.** Never assume right-facing. Never require front/rear artwork.
   Direction changes use mirrored sprites plus a transition animation. (SRS §11.3–11.4)
5. **Lanes are data, not paint.** Roads, lanes and pedestrian paths are structured region data with
   semantics. Do not infer navigation from graphics. (SRS §63.4)
6. **One world state drives everything.** Weather → surface → grip → tyre audio → lighting → ambience
   flows from a single `RegionState`. Systems must not independently guess environmental conditions. (SRS §51)
7. **No day/night asset duplicates.** Author neutral base assets; apply lighting at runtime. (SRS §20.1, §43.2)
8. **Pixel art stays crisp.** Nearest-neighbour sampling, integer position snapping, no anti-aliasing,
   no arbitrary sprite rotation that degrades pixels. (SRS §30A.5, §11.4)
9. **Parallax is visual only.** It never redefines gameplay coordinates. Collision, lanes and entity
   positions live in ordinary world space. (SRS §30A.13)
10. **Assets are data-driven.** No hardcoded asset relationships — use metadata. Prefer runtime tint,
    mask or composition over a duplicate file. (SRS §43)

---

## 5. Asset pipeline

Assets are **generated as code first, swappable by file second.**

```
tools/asset-forge  ──generate───►  assets/**        ──validate──►  tools/asset-validator
tools/audio-forge  ──synthesize─►  assets/audio/**                        │
                                                                   pass ──┴──►  sprite-atlas-builder
```

- Generators are **deterministic**: seeded, no wall-clock, same input produces byte-identical output.
- Every asset slot is **swappable**. Dropping a hand-drawn or AI-generated PNG into the same path with the
  same canvas and origin must work with zero engine changes. Prompt packs for external generation live in
  `docs/AI-generation-guide.md`.
- **Run `pnpm assets:validate` before committing any asset change.** It enforces canvas size, origin,
  palette conformance, transparency, naming and attachment-point alignment.
- Palette: all pixel art draws from `packages/game-data/src/palette.json`. Off-palette colours fail validation.
  Lighting and weather variation is a runtime operation, not a new palette entry.

### Naming convention (SRS §39) — enforced by the validator

```
<category>_<region>_<type>_<variant>_<state>.<ext>      region-specific
<category>_<type>_<variant>_<state>.<ext>               reusable/global
```

Examples: `vehicle_sedan_001_body_right.png`, `building_losangeles_shop_003.png`,
`road_asphalt_lane_03.png`, `sfx_vehicle_sedan_001_engine_high_01.ogg`.
Lowercase, underscores, no spaces, no ambiguity.

### Audio rules

- OGG for runtime, WAV for source masters.
- **Mono** whenever the engine positions the sound spatially. Stereo only for intentionally-stereo beds.
- Engine audio is **layered loops** (idle / low / mid / high / redline) crossfaded by RPM — never one long file.
- Loops must be seamless, with zero-crossing start and end points, and survive pitch and volume modulation.
- Never instantiate unbounded Web Audio nodes; pool them. (SRS §45)

---

## 6. Commands

```bash
pnpm install              # once, at repo root
pnpm dev                  # run all dev servers (turbo, persistent)
pnpm build                # build everything
pnpm typecheck            # tsc across the workspace
pnpm test                 # vitest across the workspace
pnpm lint

pnpm assets:forge         # regenerate procedural sprites + audio
pnpm assets:validate      # enforce asset contracts  <- run before committing assets
pnpm assets:atlas         # pack atlases

# scoped work
pnpm --filter @carstasy/client dev
pnpm --filter @carstasy/physics test
```

Infrastructure (from Phase 8 onward): `docker compose -f infrastructure/docker/compose.yml up -d`

---

## 7. Working conventions

- **Read `docs/ROADMAP.md` before starting a task.** Work is organised as `P<phase>-T<n>` tasks with
  explicit deliverables and exit criteria. Reference the task ID in commit messages.
- **Physics and shared packages need tests.** `packages/physics` in particular: determinism tests,
  gear and RPM math, grip curves. Rendering and UI do not need unit tests.
- **Do not add a second representation of an existing concept.** There is one Player, one Vehicle, one
  Region, one WeatherState, one RegionState. Extend the canonical type in `packages/shared-types`.
- **Data over code.** New vehicles, parts, regions and events should be additive *data*, not new systems.
  If adding content requires touching engine code, the system design is wrong — flag it.
- **Ask before**: changing canonical constants, changing the sprite contract, adding a runtime dependency
  to `packages/physics` or `packages/shared-types`, or introducing a new external service.
- Commit style: `P3-T2: add vehicle state interpolation for remote players`.

---

## 8. Current status

**Phase 0 — Foundation.** Monorepo scaffolded; workspace tooling in place.

- First region target: **Los Angeles** (`region_id: losangeles`, `America/Los_Angeles`).
- First vehicle target: a sedan modelled on `docs/references/ref_vehicle_sedan_2019camry_side.png`.
- Skyline reference: `docs/references/ref_region_losangeles_skyline_sunset.jpg`.
- Backend timing follows SRS §55: client-only through Phase 2, Colyseus at Phase 3, Postgres and Redis at Phase 8.
