/**
 * Combined WebGL camera PostFX pipeline for Pixel-Exact Occlusion-Aware Car-Focused
 * Motion Blur + Adaptive Anti-Aliasing.
 *
 * Runs as a single GPU pass on `WorldScene`'s main camera (never touches the DOM HUD or
 * `StreetView`'s container/depth sorting):
 * - **Screen-space FXAA anti-aliasing**: smooths diagonal and downsampled edges when
 *   zoomed out (`zoom < 0.99`) or at fractional browser zoom (`90%`, `125%`, etc.).
 * - **Occlusion-aware car-focused directional motion blur**: renders only the active
 *   player car into a small car-sized offscreen `RenderTexture` (`uCarSampler`), keeping
 *   the exact pixel silhouette of the car 100% sharp while blurring everything around it
 *   right up to the car's outline (and rejecting car pixels from neighbour blur taps so
 *   the car never bleeds a halo onto the asphalt). Comparing `uMainSampler` against
 *   `uCarSampler` RGB automatically detects foreground occluders (palm trunks, poles,
 *   closer-lane cars) passing *in front* of the car so they still receive motion blur.
 */

import Phaser from 'phaser';
import type { MotionBlurQuality } from '../game/player-settings.js';
import type { StreakWindow } from './speed-streaks.js';
import {
  computeCarMaskRectUv,
  computeEdgeSmoothingStrength,
  computeFocusUv,
  computeMotionBlurPx,
  isFractionalPresentationScale,
  layoutYToGlV,
  shouldUpdateCarMask,
  shouldUseSmoothMinification,
} from './camera-postfx-math.js';
import { clampTileSpriteVerticalWrap, setTileSpriteFilter } from './tile-sprite-wrap.js';

export const CAMERA_POSTFX_KEY = 'CarstasyCameraPostFx';

const FRAG_SHADER = `
precision mediump float;

uniform sampler2D uMainSampler;
uniform sampler2D uCarSampler;
uniform vec2 uResolution;
uniform float uBlurPx;
uniform vec2 uFocusUv;
uniform float uFocusZoom;
uniform float uEdgeSmooth;
uniform float uHudCutoffV;
uniform float uHorizonV;
uniform float uGroundV;
uniform vec4 uCarRect;
uniform float uHasCarMask;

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

bool isUnoccludedCarPixel(vec2 uv, vec3 sceneRgb) {
  if (uHasCarMask < 0.5) return false;
  if (uv.x < uCarRect.x || uv.x > uCarRect.z || uv.y < uCarRect.y || uv.y > uCarRect.w) {
    return false;
  }
  vec2 carUv = vec2(
    (uv.x - uCarRect.x) / max(1e-5, uCarRect.z - uCarRect.x),
    (uv.y - uCarRect.y) / max(1e-5, uCarRect.w - uCarRect.y)
  );
  vec4 car = texture2D(uCarSampler, carUv);
  if (car.a < 0.35) return false;
  float tol = 0.16 + 0.08 * uEdgeSmooth;
  return length(sceneRgb - car.rgb) <= tol;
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

  // Pixel-exact car focus: unoccluded player-car pixels stay 100% sharp.
  if (isUnoccludedCarPixel(uv, base.rgb)) {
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

  // Fallback soft mask only if no car mask texture is active this frame.
  float carMask = 1.0;
  if (uHasCarMask < 0.5) {
    float z = max(0.5, uFocusZoom);
    float ry = uv.y >= uFocusUv.y ? (0.12 * z) : (0.065 * z);
    vec2 delta = (uv - uFocusUv) / vec2(0.16 * z, ry);
    carMask = smoothstep(1.0, 2.2, length(delta));
  }
  float effectiveBlur = uBlurPx * depthWeight * carMask;

  if (abs(effectiveBlur) <= 0.2) {
    gl_FragColor = base;
    return;
  }

  // 9-tap Gaussian-weighted directional horizontal blur, rejecting unoccluded car taps
  // so the crisp car never bleeds a ghost halo onto adjacent asphalt or background.
  float stepU = (effectiveBlur * texel.x) * 0.25;
  vec3 acc = base.rgb * 0.227027;
  float wSum = 0.227027;

  vec2 tUv;
  vec3 tRgb;

  tUv = clamp(uv + vec2(stepU * 1.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.1945946; wSum += 0.1945946; }
  tUv = clamp(uv - vec2(stepU * 1.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.1945946; wSum += 0.1945946; }

  tUv = clamp(uv + vec2(stepU * 2.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.1216216; wSum += 0.1216216; }
  tUv = clamp(uv - vec2(stepU * 2.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.1216216; wSum += 0.1216216; }

  tUv = clamp(uv + vec2(stepU * 3.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.054054; wSum += 0.054054; }
  tUv = clamp(uv - vec2(stepU * 3.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.054054; wSum += 0.054054; }

  tUv = clamp(uv + vec2(stepU * 4.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.016216; wSum += 0.016216; }
  tUv = clamp(uv - vec2(stepU * 4.0, 0.0), 0.0, 1.0); tRgb = texture2D(uMainSampler, tUv).rgb;
  if (!isUnoccludedCarPixel(tUv, tRgb)) { acc += tRgb * 0.016216; wSum += 0.016216; }

  gl_FragColor = vec4(acc / wSum, base.a);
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
  carRectUMin = 0;
  carRectVBottom = 0;
  carRectUMax = 0;
  carRectVTop = 0;
  hasCarMask = false;
  carMaskTexture: Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper | null = null;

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
    this.set4f(
      'uCarRect',
      this.carRectUMin,
      this.carRectVBottom,
      this.carRectUMax,
      this.carRectVTop,
    );
    this.set1f('uHasCarMask', this.hasCarMask ? 1 : 0);
    this.set1i('uCarSampler', 1);
  }

  override onDraw(renderTarget: Phaser.Renderer.WebGL.RenderTarget): void {
    const maskTex = this.hasCarMask && this.carMaskTexture !== null
      ? this.carMaskTexture
      : renderTarget.texture;
    if (maskTex !== null && maskTex !== undefined) {
      this.bindTexture(maskTex, 1);
    }
    this.bindAndDraw(renderTarget);
  }
}

export interface FocusCarMaskSpec {
  readonly container: Phaser.GameObjects.Container;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly originX: number;
  readonly originY: number;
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
  /** Gameplay container carrying `focusCar.container` (used to map its local position to layout pixels). */
  readonly gameplayContainer?: Phaser.GameObjects.Container | null;
  /** Active player car container & sprite canvas contract for pixel-exact occlusion-aware masking. */
  readonly focusCar?: FocusCarMaskSpec | null;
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
  private carMaskRt: Phaser.GameObjects.RenderTexture | null = null;
  private carMaskW = 0;
  private carMaskH = 0;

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
    const focusCar = input.focusCar ?? null;
    const wantMask =
      gameplay !== null &&
      focusCar !== null &&
      shouldUpdateCarMask(blurPx, input.inside, true);

    let hasMask = false;
    if (wantMask) {
      const glTex = this.renderCarMask(focusCar);
      if (glTex !== null) {
        const rect = computeCarMaskRectUv(
          gameplay.x + focusCar.container.x,
          gameplay.y + focusCar.container.y,
          focusCar.canvasWidth,
          focusCar.canvasHeight,
          focusCar.originX,
          focusCar.originY,
          input.view,
          input.surfaceW,
          input.surfaceH,
        );
        pipeline.carRectUMin = rect.uMin;
        pipeline.carRectVBottom = rect.vBottom;
        pipeline.carRectUMax = rect.uMax;
        pipeline.carRectVTop = rect.vTop;
        pipeline.carMaskTexture = glTex;
        hasMask = true;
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
    pipeline.hasCarMask = hasMask;
    if (!hasMask) {
      pipeline.carMaskTexture = null;
    }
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
    this.carMaskRt?.destroy();
    this.carMaskRt = null;
    this.carMaskW = 0;
    this.carMaskH = 0;
  }

  private renderCarMask(
    spec: FocusCarMaskSpec,
  ): Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper | null {
    const w = Math.max(2, Math.round(spec.canvasWidth));
    const h = Math.max(2, Math.round(spec.canvasHeight));
    if (this.carMaskRt === null) {
      this.carMaskRt = this.scene.make.renderTexture({ width: w, height: h }, false);
      // Keep bottom-up WebGL FBO orientation matching `uMainSampler` (do not flip for sprites).
      (this.carMaskRt.texture as Phaser.Textures.DynamicTexture).setIsSpriteTexture(false);
      this.carMaskRt.texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.carMaskW = w;
      this.carMaskH = h;
    } else if (this.carMaskW !== w || this.carMaskH !== h) {
      this.carMaskRt.resize(w, h);
      (this.carMaskRt.texture as Phaser.Textures.DynamicTexture).setIsSpriteTexture(false);
      this.carMaskW = w;
      this.carMaskH = h;
    }

    const rt = this.carMaskRt;
    rt.clear();
    // `draw(container, x, y)` temporarily places `container` at `(x, y)` inside the RT and
    // restores its world position immediately after drawing.
    rt.draw(spec.container, spec.originX, spec.originY);

    const glTex = rt.texture.source[0]?.glTexture ?? null;
    return glTex;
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
