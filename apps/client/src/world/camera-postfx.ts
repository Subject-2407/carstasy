/**
 * Combined WebGL camera PostFX pipeline for Car-Focused Motion Blur + Adaptive Anti-Aliasing.
 *
 * Runs as a single GPU pass on `WorldScene`'s main camera (never touches the DOM HUD):
 * - **Screen-space FXAA anti-aliasing**: smooths diagonal and downsampled edges when
 *   zoomed out (`zoom < 0.99`) or at fractional browser zoom (`90%`, `125%`, etc.) while
 *   keeping every world texture strictly `NEAREST` — preventing `TileSprite` wrap bleed
 *   (e.g. road lines bleeding across seams) and WebGL texture-unit state corruption.
 * - **Car-focused directional motion blur**: smoothly streaks passing scenery & road
 *   horizontally at speed while keeping a zoom-scaled clear zone around the car.
 * - **Stable FBO lifecycle**: attaches once when either setting is enabled (avoiding
 *   per-frame FBO thrashing across zoom/speed boundaries) and detaches cleanly when both
 *   settings are off.
 */

import Phaser from 'phaser';
import type { MotionBlurQuality } from '../game/player-settings.js';
import type { StreakWindow } from './speed-streaks.js';
import {
  computeEdgeSmoothingStrength,
  computeFocusUv,
  computeMotionBlurPx,
  isFractionalPresentationScale,
  layoutYToGlV,
  shouldUseSmoothMinification,
} from './camera-postfx-math.js';
import { clampTileSpriteVerticalWrap, setTileSpriteFilter } from './tile-sprite-wrap.js';

export const CAMERA_POSTFX_KEY = 'CarstasyCameraPostFx';

const FRAG_SHADER = `
precision mediump float;

uniform sampler2D uMainSampler;
uniform vec2 uResolution;
uniform float uBlurPx;
uniform vec2 uFocusUv;
uniform float uFocusZoom;
uniform float uEdgeSmooth;
uniform float uHudCutoffV;
uniform float uHorizonV;
uniform float uGroundV;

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
  if (absBlur <= 0.25) {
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

  // Asymmetric zoom-scaled clear zone centred on the car: covers roof/body cleanly while
  // cutting off tightly below the tyres so foreground road & objects underneath blur fully.
  float z = max(0.5, uFocusZoom);
  float ry = uv.y >= uFocusUv.y ? (0.12 * z) : (0.065 * z);
  vec2 delta = (uv - uFocusUv) / vec2(0.16 * z, ry);
  float dist = length(delta);
  float carMask = smoothstep(1.0, 2.2, dist);
  float effectiveBlur = uBlurPx * depthWeight * carMask;

  if (abs(effectiveBlur) <= 0.2) {
    gl_FragColor = base;
    return;
  }

  // 9-tap Gaussian-weighted directional horizontal blur.
  float stepU = (effectiveBlur * texel.x) * 0.25;
  vec3 acc = base.rgb * 0.227027;
  acc += texture2D(uMainSampler, clamp(uv + vec2(stepU * 1.0, 0.0), 0.0, 1.0)).rgb * 0.1945946;
  acc += texture2D(uMainSampler, clamp(uv - vec2(stepU * 1.0, 0.0), 0.0, 1.0)).rgb * 0.1945946;
  acc += texture2D(uMainSampler, clamp(uv + vec2(stepU * 2.0, 0.0), 0.0, 1.0)).rgb * 0.1216216;
  acc += texture2D(uMainSampler, clamp(uv - vec2(stepU * 2.0, 0.0), 0.0, 1.0)).rgb * 0.1216216;
  acc += texture2D(uMainSampler, clamp(uv + vec2(stepU * 3.0, 0.0), 0.0, 1.0)).rgb * 0.054054;
  acc += texture2D(uMainSampler, clamp(uv - vec2(stepU * 3.0, 0.0), 0.0, 1.0)).rgb * 0.054054;
  acc += texture2D(uMainSampler, clamp(uv + vec2(stepU * 4.0, 0.0), 0.0, 1.0)).rgb * 0.016216;
  acc += texture2D(uMainSampler, clamp(uv - vec2(stepU * 4.0, 0.0), 0.0, 1.0)).rgb * 0.016216;

  gl_FragColor = vec4(acc, base.a);
}
`;

export class CameraPostFxPipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
  blurPx = 0;
  focusU = 0.5;
  focusV = 0.5;
  focusZoom = 1;
  edgeSmooth = 0;
  hudCutoffV = 0;
  horizonV = 0.75;
  groundV = 0.4;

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
  }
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
}

/**
 * Scene-owned controller managing the WebGL `CameraPostFxPipeline` and CSS presentation
 * smoothing for fractional browser zoom / DPI.
 */
export class CameraPostFxController {
  private readonly isWebGL: boolean;
  private pipelineAttached = false;
  private smoothCssActive = false;
  private smoothFilterActive = false;
  private lastSyncedTextureCount = 0;
  private lastSyncedChildCount = 0;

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

    pipeline.blurPx = blurPx;
    pipeline.focusU = focus.u;
    pipeline.focusV = focus.v;
    pipeline.focusZoom = input.view.zoom;
    pipeline.edgeSmooth = edgeSmooth;
    pipeline.hudCutoffV = Math.max(0, Math.min(1, 1 - input.hudTopPx / Math.max(1, input.surfaceH)));
    pipeline.horizonV = layoutYToGlV(input.horizonY, input.view, input.surfaceH);
    pipeline.groundV = layoutYToGlV(input.groundY, input.view, input.surfaceH);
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
