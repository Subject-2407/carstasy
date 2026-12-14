/**
 * Combined WebGL camera PostFX pipeline for Pixel-Exact Occlusion-Aware Relative-Speed
 * Motion Blur + Adaptive Anti-Aliasing.
 *
 * Runs as a single GPU pass on `WorldScene`'s main camera (never touches the DOM HUD,
 * overlay scenes, or `StreetView`'s container/depth sorting):
 * - **Screen-space FXAA anti-aliasing**: smooths diagonal and downsampled edges when
 *   zoomed out (`zoom < 0.99`) or at fractional browser zoom (`90%`, `125%`, etc.).
 * - **Occlusion-aware relative-speed directional motion blur**: renders the focused car
 *   and up to 3 other visible moving vehicles into dedicated offscreen silhouette textures
 *   (`uCarSampler0`..`uCarSampler3`), shading each vehicle by its velocity relative to the
 *   camera (`v_cam - v_car`). The focused car and any vehicle pacing at nearly the same
 *   speed stay 100% sharp; slower/faster/oncoming vehicles blur proportionally to their
 *   relative speed; parked cars match the road blur without spending a mask slot.
 *   Opaque foreground occluders (palm trunks, poles, closer-lane parked cars) are erased
 *   from each slot's mask so they still receive motion blur when passing in front.
 */

import Phaser from 'phaser';
import type { MotionBlurQuality } from '../game/player-settings.js';
import type { StreakWindow } from './speed-streaks.js';
import {
  MAX_BLUR_MASK_VEHICLES,
  type CarMaskRectUv,
  computeCarMaskRectUv,
  computeEdgeSmoothingStrength,
  computeFocusUv,
  computeMotionBlurPx,
  computeRelativeMotionBlurPx,
  isCarRectVisible,
  isFractionalPresentationScale,
  layoutYToGlV,
  shouldMaskVehicle,
  shouldUseSmoothMinification,
} from './camera-postfx-math.js';
import { clampTileSpriteVerticalWrap, setTileSpriteFilter } from './tile-sprite-wrap.js';

export const CAMERA_POSTFX_KEY = 'CarstasyCameraPostFx';

const FRAG_SHADER = `
precision mediump float;

uniform sampler2D uMainSampler;
uniform sampler2D uCarSampler0;
uniform sampler2D uCarSampler1;
uniform sampler2D uCarSampler2;
uniform sampler2D uCarSampler3;
uniform vec2 uResolution;
uniform float uBlurPx;
uniform vec2 uFocusUv;
uniform float uFocusZoom;
uniform float uEdgeSmooth;
uniform float uHudCutoffV;
uniform float uHorizonV;
uniform float uGroundV;
uniform float uCarCount;
uniform vec4 uCarRect0;
uniform vec4 uCarRect1;
uniform vec4 uCarRect2;
uniform vec4 uCarRect3;
uniform vec4 uCarBlur;

varying vec2 outTexCoord;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec4 sampleSmoothed(vec2 uv, vec2 texel) {
  vec4 center = texture2D(uMainSampler, uv);
  if (uEdgeSmooth <= 0.001) return center;

  vec3 rgbNW = texture2D(uMainSampler, clamp(uv + vec2(-texel.x,  texel.y), 0.0, 1.0)).rgb;
  vec3 rgbNE = texture2D(uMainSampler, clamp(uv + vec2( texel.x,  texel.y), 0.0, 1.0)).rgb;
  vec3 rgbSW = texture2D(uMainSampler, clamp(uv + vec2(-texel.x, -texel.y), 0.0, 1.0)).rgb;
  vec3 rgbSE = texture2D(uMainSampler, clamp(uv + vec2( texel.x, -texel.y), 0.0, 1.0)).rgb;

  float lM  = luma(center.rgb);
  float lNW = luma(rgbNW);
  float lNE = luma(rgbNE);
  float lSW = luma(rgbSW);
  float lSE = luma(rgbSE);

  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.04, lMax * 0.1)) return center;

  vec2 dir = vec2(
    -((lNW + lNE) - (lSW + lSE)),
     ((lNW + lSW) - (lNE + lSE))
  );
  float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-4.0), vec2(4.0)) * texel;

  vec3 rgbA = 0.5 * (
    texture2D(uMainSampler, clamp(uv + dir * (1.0 / 3.0 - 0.5), 0.0, 1.0)).rgb +
    texture2D(uMainSampler, clamp(uv + dir * (2.0 / 3.0 - 0.5), 0.0, 1.0)).rgb
  );
  vec3 rgbB = rgbA * 0.5 + 0.25 * (
    texture2D(uMainSampler, clamp(uv + dir * -0.5, 0.0, 1.0)).rgb +
    texture2D(uMainSampler, clamp(uv + dir *  0.5, 0.0, 1.0)).rgb
  );
  float lB = luma(rgbB);
  vec3 smoothed = (lB < lMin || lB > lMax) ? rgbA : rgbB;
  return vec4(mix(center.rgb, smoothed, clamp(uEdgeSmooth, 0.0, 1.0)), center.a);
}

bool inRect(vec2 uv, vec4 r) {
  return uv.x >= r.x && uv.x <= r.z && uv.y >= r.y && uv.y <= r.w;
}

vec2 rectUv(vec2 uv, vec4 r) {
  return vec2(
    (uv.x - r.x) / max(1e-5, r.z - r.x),
    (uv.y - r.y) / max(1e-5, r.w - r.y)
  );
}

// Pure geometric alpha silhouette per vehicle: each slot has its own exact-size offscreen
// RenderTexture with opaque foreground occluders (palm trunks, poles, closer-lane parked
// cars) already erased out, so every unoccluded car pixel matches 100% without RGB guesswork.
int matchCarSlot(vec2 uv) {
  if (uCarCount < 0.5) return -1;
  if (inRect(uv, uCarRect0) && texture2D(uCarSampler0, rectUv(uv, uCarRect0)).a >= 0.08) return 0;
  if (uCarCount > 1.5 && inRect(uv, uCarRect1) && texture2D(uCarSampler1, rectUv(uv, uCarRect1)).a >= 0.08) return 1;
  if (uCarCount > 2.5 && inRect(uv, uCarRect2) && texture2D(uCarSampler2, rectUv(uv, uCarRect2)).a >= 0.08) return 2;
  if (uCarCount > 3.5 && inRect(uv, uCarRect3) && texture2D(uCarSampler3, rectUv(uv, uCarRect3)).a >= 0.08) return 3;
  return -1;
}

float carBlurForSlot(int slot) {
  if (slot == 0) return uCarBlur.x;
  if (slot == 1) return uCarBlur.y;
  if (slot == 2) return uCarBlur.z;
  return uCarBlur.w;
}

bool shouldRejectTap(vec2 tUv, int centerSlot, float centerAbsBlur, float depthWeight) {
  int tapSlot = matchCarSlot(tUv);
  if (tapSlot < 0 || tapSlot == centerSlot) return false;
  float tapAbsBlur = abs(carBlurForSlot(tapSlot) * depthWeight);
  return tapAbsBlur < centerAbsBlur * 0.75 || tapAbsBlur <= 0.25;
}

void main() {
  vec2 uv = outTexCoord;
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));

  // Below the visible game viewport (underneath the DOM HUD bar), skip extra taps.
  if (uv.y < uHudCutoffV) {
    gl_FragColor = texture2D(uMainSampler, uv);
    return;
  }

  vec4 base = sampleSmoothed(uv, texel);

  float absBlur = abs(uBlurPx);
  float maxCarBlur = max(
    max(abs(uCarBlur.x), abs(uCarBlur.y)),
    max(abs(uCarBlur.z), abs(uCarBlur.w))
  );
  if (absBlur <= 0.25 && (uCarCount < 0.5 || maxCarBlur <= 0.25)) {
    gl_FragColor = base;
    return;
  }

  // Depth-graded optical flow weight: sky/far parallax (~0), buildings (mid), road & near foreground (1.0).
  float upperSpan = max(0.05, uHorizonV - uGroundV);
  float lowerSpan = max(0.05, uGroundV - uHudCutoffV);
  float aboveGroundT = clamp((uHorizonV - uv.y) / upperSpan, 0.0, 1.0);
  float belowGroundT = clamp((uGroundV - uv.y) / lowerSpan, 0.0, 1.0);
  float depthWeight = uv.y >= uGroundV
    ? smoothstep(0.0, 1.0, aboveGroundT) * 0.55
    : 0.55 + smoothstep(0.0, 1.0, belowGroundT) * 0.45;

  // Pixel-exact per-vehicle relative-speed blur: focused car & pacing rivals get 0 blur,
  // slower/faster/oncoming cars blur proportionally to (v_cam - v_car).
  int centerSlot = matchCarSlot(uv);
  float effectiveBlur;
  if (centerSlot >= 0) {
    effectiveBlur = carBlurForSlot(centerSlot) * depthWeight;
  } else {
    // Fallback soft mask only if no vehicle mask texture is active this frame.
    float carMask = 1.0;
    if (uCarCount < 0.5) {
      float z = max(0.5, uFocusZoom);
      float ry = uv.y >= uFocusUv.y ? (0.12 * z) : (0.065 * z);
      vec2 delta = (uv - uFocusUv) / vec2(0.16 * z, ry);
      carMask = smoothstep(1.0, 2.2, length(delta));
    }
    effectiveBlur = uBlurPx * depthWeight * carMask;
  }

  float centerAbsBlur = abs(effectiveBlur);
  if (centerAbsBlur <= 0.2) {
    gl_FragColor = base;
    return;
  }

  // 9-tap Gaussian-weighted directional horizontal blur, rejecting sharper masked car taps
  // so crisp/pacing cars never bleed a ghost halo onto adjacent asphalt or passing vehicles.
  float stepU = (effectiveBlur * texel.x) * 0.25;
  vec3 acc = base.rgb * 0.227027;
  float wSum = 0.227027;

  vec2 tUv;

  tUv = clamp(uv + vec2(stepU * 1.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.1945946; wSum += 0.1945946; }
  tUv = clamp(uv - vec2(stepU * 1.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.1945946; wSum += 0.1945946; }

  tUv = clamp(uv + vec2(stepU * 2.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.1216216; wSum += 0.1216216; }
  tUv = clamp(uv - vec2(stepU * 2.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.1216216; wSum += 0.1216216; }

  tUv = clamp(uv + vec2(stepU * 3.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.054054; wSum += 0.054054; }
  tUv = clamp(uv - vec2(stepU * 3.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.054054; wSum += 0.054054; }

  tUv = clamp(uv + vec2(stepU * 4.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.016216; wSum += 0.016216; }
  tUv = clamp(uv - vec2(stepU * 4.0, 0.0), 0.0, 1.0);
  if (!shouldRejectTap(tUv, centerSlot, centerAbsBlur, depthWeight)) { acc += texture2D(uMainSampler, tUv).rgb * 0.016216; wSum += 0.016216; }

  gl_FragColor = vec4(acc / wSum, base.a);
}
`;

const ZERO_RECT: CarMaskRectUv = { uMin: 0, vBottom: 0, uMax: 0, vTop: 0 };

export class CameraPostFxPipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
  blurPx = 0;
  focusU = 0.5;
  focusV = 0.5;
  focusZoom = 1;
  edgeSmooth = 0;
  hudCutoffV = 0;
  horizonV = 0.75;
  groundV = 0.4;
  carCount = 0;
  readonly carRects: CarMaskRectUv[] = [ZERO_RECT, ZERO_RECT, ZERO_RECT, ZERO_RECT];
  readonly carBlurs: [number, number, number, number] = [0, 0, 0, 0];
  readonly carMaskTextures: Array<Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper | null> = [
    null,
    null,
    null,
    null,
  ];

  constructor(game: Phaser.Game) {
    super({
      game,
      name: CAMERA_POSTFX_KEY,
      fragShader: FRAG_SHADER,
    });
  }

  override onPreRender(): void {
    this.set2f('uResolution', this.renderer.width, this.renderer.height);
    this.set1f('uBlurPx', this.blurPx);
    this.set2f('uFocusUv', this.focusU, this.focusV);
    this.set1f('uFocusZoom', this.focusZoom);
    this.set1f('uEdgeSmooth', this.edgeSmooth);
    this.set1f('uHudCutoffV', this.hudCutoffV);
    this.set1f('uHorizonV', this.horizonV);
    this.set1f('uGroundV', this.groundV);
    this.set1f('uCarCount', this.carCount);
    const r0 = this.carRects[0] ?? ZERO_RECT;
    const r1 = this.carRects[1] ?? ZERO_RECT;
    const r2 = this.carRects[2] ?? ZERO_RECT;
    const r3 = this.carRects[3] ?? ZERO_RECT;
    this.set4f('uCarRect0', r0.uMin, r0.vBottom, r0.uMax, r0.vTop);
    this.set4f('uCarRect1', r1.uMin, r1.vBottom, r1.uMax, r1.vTop);
    this.set4f('uCarRect2', r2.uMin, r2.vBottom, r2.uMax, r2.vTop);
    this.set4f('uCarRect3', r3.uMin, r3.vBottom, r3.uMax, r3.vTop);
    this.set4f('uCarBlur', this.carBlurs[0], this.carBlurs[1], this.carBlurs[2], this.carBlurs[3]);
    this.set1i('uCarSampler0', 1);
    this.set1i('uCarSampler1', 2);
    this.set1i('uCarSampler2', 3);
    this.set1i('uCarSampler3', 4);
  }

  override onDraw(renderTarget: Phaser.Renderer.WebGL.RenderTarget): void {
    for (let i = 0; i < MAX_BLUR_MASK_VEHICLES; i++) {
      const slotTex = i < this.carCount ? this.carMaskTextures[i] : null;
      const maskTex = slotTex ?? renderTarget.texture;
      if (maskTex !== null && maskTex !== undefined) {
        this.bindTexture(maskTex, i + 1);
      }
    }
    this.bindAndDraw(renderTarget);
  }
}

export interface VehicleMaskSpec {
  readonly container: Phaser.GameObjects.Container;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly originX: number;
  readonly originY: number;
  /** Signed world velocity along the road, m/s. */
  readonly velocityMs: number;
  /** True for the currently focused / ridden vehicle (always stays 0 blur). */
  readonly isFocused: boolean;
}

export interface CameraPostFxUpdateInput {
  readonly view: StreakWindow;
  readonly surfaceW: number;
  readonly surfaceH: number;
  /** Physical-to-native presentation scale (`(displayWidth / surfaceWidth) * devicePixelRatio`). */
  readonly presentationScale: number;
  readonly hudTopPx: number;
  /** 1:1 layout row of the sky horizon (where far parallax meets the sky). */
  readonly horizonY: number;
  /** 1:1 layout row of the road ground plane (where street & foreground begin). */
  readonly groundY: number;
  readonly velocityMs: number;
  readonly carFocusX: number;
  readonly carFocusY: number;
  readonly motionBlur: MotionBlurQuality;
  readonly edgeSmoothing: boolean;
  readonly carstasyActive: boolean;
  readonly inside: boolean;
  /** Gameplay container carrying vehicle containers (used to map local positions to layout pixels). */
  readonly gameplayContainer?: Phaser.GameObjects.Container | null;
  /** Outdoor vehicles eligible for pixel-exact relative-speed motion blur masking. */
  readonly vehicles?: readonly VehicleMaskSpec[];
}

/**
 * Scene-owned controller managing the WebGL `CameraPostFxPipeline`, offscreen car
 * silhouette mask `RenderTexture`, and CSS presentation smoothing for fractional browser zoom.
 */
export class CameraPostFxController {
  private readonly isWebGL: boolean;
  private pipelineAttached = false;
  private smoothCssActive = false;
  private smoothFilterActive = false;
  private lastSyncedTextureCount = 0;
  private lastSyncedChildCount = 0;
  private readonly carMaskSlots: Array<{
    rt: Phaser.GameObjects.RenderTexture;
    w: number;
    h: number;
  } | null> = [null, null, null, null];

  constructor(private readonly scene: Phaser.Scene) {
    this.isWebGL = scene.renderer.type === Phaser.WEBGL;
    if (this.isWebGL) {
      const renderer = scene.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
      if (renderer.pipelines.getPostPipeline(CAMERA_POSTFX_KEY) === undefined) {
        renderer.pipelines.addPostPipeline(CAMERA_POSTFX_KEY, CameraPostFxPipeline);
      }
    }
  }

  update(input: CameraPostFxUpdateInput): void {
    // Override `image-rendering: pixelated` on the canvas whenever Anti-Aliasing is enabled
    // and the browser/OS is presenting at a fractional scale (e.g. 90% or 125% browser zoom).
    const wantSmoothCss =
      input.edgeSmoothing && isFractionalPresentationScale(input.presentationScale);
    this.syncCanvasImageRendering(wantSmoothCss);

    // Smooth bilinear minification when zoomed out (< 0.99x) so pixels don't drop/shimmer,
    // paired with `TEXTURE_WRAP_T = CLAMP_TO_EDGE` on TileSprites so edges never wrap-bleed.
    const wantSmoothMin = shouldUseSmoothMinification(
      input.view.zoom,
      input.edgeSmoothing,
      input.inside,
    );
    this.syncMinificationFilters(wantSmoothMin);

    if (!this.isWebGL) return;

    // Keep the pipeline attached whenever either setting is enabled (avoid FBO thrashing on zoom/speed crossings).
    const wantPipeline = input.motionBlur !== 'off' || input.edgeSmoothing;
    const camera = this.scene.cameras.main;
    if (!wantPipeline) {
      if (this.pipelineAttached) {
        camera.removePostPipeline(CAMERA_POSTFX_KEY);
        this.pipelineAttached = false;
      }
      return;
    }

    if (!this.pipelineAttached) {
      camera.setPostPipeline(CAMERA_POSTFX_KEY);
      this.pipelineAttached = true;
    }

    const found = camera.getPostPipeline(CAMERA_POSTFX_KEY);
    const pipeline = (Array.isArray(found) ? found[0] : found) as CameraPostFxPipeline | undefined;
    if (pipeline === undefined) return;

    const blurPx = computeMotionBlurPx(
      input.velocityMs,
      input.motionBlur,
      input.carstasyActive,
      input.inside,
    );
    const edgeSmooth = computeEdgeSmoothingStrength(
      input.view.zoom,
      input.edgeSmoothing,
      input.inside,
      input.presentationScale,
    );
    const focus = computeFocusUv(
      input.carFocusX,
      input.carFocusY,
      input.view,
      input.surfaceW,
      input.surfaceH,
    );

    const gameplay = input.gameplayContainer ?? null;
    const vehicles = input.vehicles ?? [];
    let carCount = 0;

    for (let i = 0; i < MAX_BLUR_MASK_VEHICLES; i++) {
      pipeline.carRects[i] = ZERO_RECT;
      pipeline.carBlurs[i] = 0;
      pipeline.carMaskTextures[i] = null;
    }

    if (gameplay !== null && !input.inside && input.motionBlur !== 'off' && vehicles.length > 0) {
      interface Candidate {
        readonly spec: VehicleMaskSpec;
        readonly screenRect: CarMaskRectUv;
        readonly blurPx: number;
        readonly priority: number;
      }
      const candidates: Candidate[] = [];
      for (const spec of vehicles) {
        if (!spec.container.visible) continue;
        const vehicleBlurPx = spec.isFocused
          ? 0
          : computeRelativeMotionBlurPx(
              input.velocityMs,
              spec.velocityMs,
              input.motionBlur,
              input.carstasyActive,
              input.inside,
            );
        if (!shouldMaskVehicle(spec.isFocused, blurPx, vehicleBlurPx, input.inside)) continue;
        const screenRect = computeCarMaskRectUv(
          gameplay.x + spec.container.x,
          gameplay.y + spec.container.y,
          spec.canvasWidth,
          spec.canvasHeight,
          spec.originX,
          spec.originY,
          input.view,
          input.surfaceW,
          input.surfaceH,
        );
        if (!isCarRectVisible(screenRect)) continue;
        candidates.push({
          spec,
          screenRect,
          blurPx: vehicleBlurPx,
          priority: spec.isFocused ? Number.POSITIVE_INFINITY : Math.abs(vehicleBlurPx - blurPx),
        });
      }

      if (candidates.length > MAX_BLUR_MASK_VEHICLES) {
        candidates.sort((a, b) => b.priority - a.priority);
        candidates.length = MAX_BLUR_MASK_VEHICLES;
      }

      if (candidates.length > 0) {
        // Sort front-to-back (highest depth first) so closer-lane vehicles win overlap tests.
        candidates.sort((a, b) => b.spec.container.depth - a.spec.container.depth);
        const maskedContainers = new Set<Phaser.GameObjects.GameObject>(
          candidates.map((c) => c.spec.container),
        );
        for (let i = 0; i < candidates.length; i++) {
          const item = candidates[i]!;
          const glTex = this.renderCarMaskSlot(i, item.spec, gameplay, maskedContainers);
          if (glTex === null) continue;
          pipeline.carRects[carCount] = item.screenRect;
          pipeline.carBlurs[carCount] = item.blurPx;
          pipeline.carMaskTextures[carCount] = glTex;
          carCount++;
        }
      }
    }

    pipeline.blurPx = blurPx;
    pipeline.focusU = focus.u;
    pipeline.focusV = focus.v;
    pipeline.focusZoom = input.view.zoom;
    pipeline.edgeSmooth = edgeSmooth;
    pipeline.hudCutoffV = Math.max(0, Math.min(1, 1 - input.hudTopPx / Math.max(1, input.surfaceH)));
    pipeline.horizonV = layoutYToGlV(input.horizonY, input.view, input.surfaceH);
    pipeline.groundV = layoutYToGlV(input.groundY, input.view, input.surfaceH);
    pipeline.carCount = carCount;
  }

  destroy(): void {
    this.syncCanvasImageRendering(false);
    if (this.smoothFilterActive) {
      this.applyFilters(Phaser.Textures.FilterMode.NEAREST);
      this.smoothFilterActive = false;
    }
    if (this.isWebGL && this.pipelineAttached) {
      this.scene.cameras?.main?.removePostPipeline(CAMERA_POSTFX_KEY);
      this.pipelineAttached = false;
    }
    for (let i = 0; i < this.carMaskSlots.length; i++) {
      this.carMaskSlots[i]?.rt.destroy();
      this.carMaskSlots[i] = null;
    }
  }

  /**
   * Render one vehicle into its dedicated exact-size offscreen `RenderTexture` slot.
   *
   * Note: Phaser 3.90's `DynamicTexture` constructs its `RenderTarget` with
   * `autoResize = false`, so calling `rt.resize(w, h)` silently leaves the underlying
   * WebGL FBO at its original dimensions. Giving each slot its own fixed-size RT (and
   * recreating only if a different vehicle size class lands in that slot) avoids `resize`
   * altogether and guarantees every vehicle gets a 1:1 exact silhouette texture.
   */
  private renderCarMaskSlot(
    slotIndex: number,
    spec: VehicleMaskSpec,
    gameplay: Phaser.GameObjects.Container,
    maskedContainers: ReadonlySet<Phaser.GameObjects.GameObject>,
  ): Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper | null {
    const w = Math.max(2, Math.round(spec.canvasWidth));
    const h = Math.max(2, Math.round(spec.canvasHeight));
    let slot = this.carMaskSlots[slotIndex] ?? null;
    if (slot !== null && (slot.w !== w || slot.h !== h)) {
      slot.rt.destroy();
      slot = null;
      this.carMaskSlots[slotIndex] = null;
    }
    if (slot === null) {
      const rt = this.scene.make.renderTexture({ width: w, height: h }, false);
      // Keep bottom-up WebGL FBO orientation matching `uMainSampler` (do not flip for sprites).
      (rt.texture as Phaser.Textures.DynamicTexture).setIsSpriteTexture(false);
      rt.texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
      slot = { rt, w, h };
      this.carMaskSlots[slotIndex] = slot;
    }

    const rt = slot.rt;
    rt.clear();
    rt.draw(spec.container, spec.originX, spec.originY);
    this.eraseForegroundOccluders(rt, spec, gameplay, maskedContainers);

    return rt.texture.source[0]?.glTexture ?? null;
  }

  /**
   * Punch out opaque foreground objects in `gameplay` (palm trunks, poles, signs, closer-lane
   * parked cars) that sort strictly in front of `spec.container`, so they still receive
   * motion blur when passing in front of a sharp/pacing vehicle. Semi-transparent VFX
   * (smoke puffs, shadows, Carstasy afterimages) and additive light glows are skipped.
   */
  private eraseForegroundOccluders(
    targetRt: Phaser.GameObjects.RenderTexture,
    spec: VehicleMaskSpec,
    gameplay: Phaser.GameObjects.Container,
    maskedContainers: ReadonlySet<Phaser.GameObjects.GameObject>,
  ): void {
    const list = gameplay.list;
    const carIdx = list.indexOf(spec.container);
    if (carIdx < 0) return;

    const carDepth = spec.container.depth;
    const carX = spec.container.x;
    const carY = spec.container.y;
    const halfCarW = spec.canvasWidth * 0.5;

    for (let i = carIdx + 1; i < list.length; i++) {
      const child = list[i];
      if (child === undefined || maskedContainers.has(child)) continue;

      if (child instanceof Phaser.GameObjects.Image || child instanceof Phaser.GameObjects.Sprite) {
        if (!child.visible || child.alpha < 0.72 || child.depth <= carDepth) continue;
        if (child.blendMode !== Phaser.BlendModes.NORMAL) continue;
        const reach = halfCarW + (child.displayWidth || 256);
        if (Math.abs(child.x - carX) > reach) continue;
        targetRt.erase(child, spec.originX + (child.x - carX), spec.originY + (child.y - carY));
      } else if (child instanceof Phaser.GameObjects.Container) {
        if (!child.visible || child.alpha < 0.72 || child.depth <= carDepth) continue;
        if (Math.abs(child.x - carX) > spec.canvasWidth + 256) continue;
        targetRt.erase(child, spec.originX + (child.x - carX), spec.originY + (child.y - carY));
      }
    }
  }

  private syncMinificationFilters(wantSmooth: boolean): void {
    if (!this.isWebGL) return;
    const textureCount = this.scene.textures.getTextureKeys().length;
    const childCount = this.scene.children.length;
    const contentChanged =
      wantSmooth &&
      (textureCount !== this.lastSyncedTextureCount || childCount !== this.lastSyncedChildCount);
    if (wantSmooth === this.smoothFilterActive && !contentChanged) return;

    this.smoothFilterActive = wantSmooth;
    this.lastSyncedTextureCount = textureCount;
    this.lastSyncedChildCount = childCount;
    this.applyFilters(
      wantSmooth ? Phaser.Textures.FilterMode.LINEAR : Phaser.Textures.FilterMode.NEAREST,
    );
  }

  private applyFilters(mode: Phaser.Textures.FilterMode): void {
    const manager = this.scene.textures;
    for (const key of manager.getTextureKeys()) {
      // Never mutate Phaser's internal sentinel textures.
      if (key.startsWith('__')) continue;
      const tex = manager.get(key);
      if (tex !== undefined) tex.setFilter(mode);
    }

    // Walk top-level display objects and containers so TileSprite private `fillPattern`
    // textures get the same filter AND guaranteed vertical `CLAMP_TO_EDGE`.
    const visit = (obj: Phaser.GameObjects.GameObject): void => {
      if (obj instanceof Phaser.GameObjects.TileSprite) {
        clampTileSpriteVerticalWrap(obj);
        setTileSpriteFilter(obj, mode);
      } else if (obj instanceof Phaser.GameObjects.Container) {
        for (const child of obj.list) visit(child);
      }
    };
    for (const child of this.scene.children.list) visit(child);
  }

  private syncCanvasImageRendering(wantSmooth: boolean): void {
    if (wantSmooth === this.smoothCssActive) return;
    this.smoothCssActive = wantSmooth;
    const canvas = this.scene.game?.canvas as HTMLCanvasElement | null | undefined;
    if (canvas !== null && canvas !== undefined) {
      canvas.style.imageRendering = wantSmooth ? 'auto' : '';
    }
  }
}
