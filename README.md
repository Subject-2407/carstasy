<p align="center">
  <img src="preview/carstasy_logo_transparent.png" alt="Carstasy" width="480" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Phaser_3-8B5CF6?style=for-the-badge&logo=javascript&logoColor=white" alt="Phaser 3" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/pnpm-F69220?style=for-the-badge&logo=pnpm&logoColor=white" alt="pnpm" />
  <img src="https://img.shields.io/badge/Turborepo-EF4444?style=for-the-badge&logo=turborepo&logoColor=white" alt="Turborepo" />
  <img src="https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest" />
  <img src="https://img.shields.io/badge/Node.js-22+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22+" />
  <img src="https://img.shields.io/badge/Status-Work_In_Progress-F59E0B?style=for-the-badge" alt="Work In Progress" />
</p>

# Carstasy

A 2D side-view pixel-art open-world driving game built with TypeScript, Phaser 3, and Web Audio. Drive, walk, own and customize modular vehicles, and explore stylized real-world regions running on their real local time and weather with manual transmission and clutch control as a core skill mechanic.

## Preview

<p align="center">
  <img src="preview/venice_1.png" alt="Venice, Los Angeles" width="100%" />
  <br />
  <sub><b>Venice, Los Angeles</b></sub>
</p>

<p align="center">
  <img src="preview/venice_3.png" alt="Venice, Los Angeles" width="49%" />
  &nbsp;
  <img src="preview/los_angeles_2.png" alt="Hollywood, Los Angeles" width="49%" />
  <br />
  <sub><b>Venice, Los Angeles</b> &nbsp;·&nbsp; <b>Hollywood, Los Angeles</b></sub>
</p>

## Workspace Layout

This repository is a `pnpm` + Turborepo monorepo:

```text
apps/
  client/                 Phaser 3 browser client (Vite)            @carstasy/client
  server/                 Colyseus realtime area servers            @carstasy/server
  api/                    Fastify REST API & persistence            @carstasy/api

packages/
  shared-types/           Canonical TS types & schemas              @carstasy/shared-types
  physics/                Headless deterministic 60 Hz vehicle sim  @carstasy/physics
  game-data/              Constants, palette, vehicles, 163 parts   @carstasy/game-data
  region-schema/          Region & area schema + validation         @carstasy/region-schema
  event-schema/           Data-driven event schema                  @carstasy/event-schema
  avatar-rig/             Procedural 3D mannequin avatar renderer   @carstasy/avatar-rig
  utilities/              Math, seeded RNG, fixed-step, time        @carstasy/utilities

tools/
  asset-forge/            Deterministic procedural pixel-art PNGs
  audio-forge/            Procedural engine & SFX WAV synthesis
  asset-validator/        Enforces canvas, origin, palette & naming rules
  region-builder/         Bakes region/area source definitions to JSON
  vehicle-forge/          CLI scaffolding for new vehicles & parts
  sprite-atlas-builder/   Sprite atlas packing
  version-info/           Build-time version generator

assets/                   Runtime sprites, audio, and baked regions (Git LFS)
```

## Architecture & Conventions

- **Dependency direction:** `apps/* -> packages/* -> packages/utilities`.
- **Headless deterministic physics:** `packages/physics` has zero Phaser, DOM, or Node dependencies and avoids wall-clock reads and `Math.random()`, so client prediction and server authority produce bit-identical results.
- **Canonical constants:** Live in `packages/game-data/src/constants.ts` (1920×1080 virtual canvas, 64 px/m world scale, 60 Hz fixed physics step, 20 Hz server tick, 128 m chunks).
- **Modular vehicle panels:** Vehicles have no single base body sprite — bodywork is sliced from one master drawing into modular panels sharing a common size-class canvas and ground-contact origin, with wheels on their own axle-centred square canvas.
- **Data-driven content:** Vehicles, parts, surfaces, lighting ramps, and areas are authored as data; art is palette-locked to `packages/game-data/src/palette.json` and lit at runtime rather than duplicated for day/night.

## Getting Started

Requires **Node.js >= 22** and **pnpm** (`corepack enable`).

```bash
pnpm install
pnpm --filter @carstasy/client dev
```

Open the URL printed by Vite (default `http://localhost:5173`).

## Common Commands

```bash
pnpm dev                  # Run dev servers across the workspace
pnpm build                # Build all packages and apps
pnpm typecheck            # Type-check all packages
pnpm test                 # Run unit & determinism test suites (Vitest)
pnpm check:arch           # Verify workspace dependency boundaries

pnpm assets:forge         # Regenerate procedural sprites and audio
pnpm assets:validate      # Validate canvas, origin, palette, and naming contracts
pnpm regions:build        # Bake region/area JSON packages
pnpm vehicle:new          # Scaffold a new vehicle model + prompt pack
pnpm part:new             # Scaffold a new part catalogue entry
```

## Default Controls

- **Driving:** `W` / `S` throttle & brake, `A` / `D` steer lanes, `Left Shift` clutch, `E` / `Q` shift up/down, `R` reverse, `Space` handbrake, `Alt + A/D` turnaround, `Left Ctrl` nitrous, `G` ignition/starter, `F` enter/exit vehicle.
- **On foot:** `WASD` or arrow keys to walk, `Left Shift` sprint, `F` interact/board.
- **Camera & UI:** `V` camera mode (`Default` / `Dynamic`), right-click + mouse wheel for free look/zoom, `H` toggle HUD, `C` avatar, `I` inventory, `B` spawn menu, `T` teleport, `F2` diagnostics, `F3` telemetry bar, `1–8` time of day (`9` live local clock).
