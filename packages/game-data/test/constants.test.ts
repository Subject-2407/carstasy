import { describe, expect, it } from 'vitest';
import { VEHICLE_SIZE_CLASSES } from '@carstasy/shared-types';
import {
  CAMERA_DYNAMIC_REST_ZOOM,
  CAMERA_ZOOM,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  CHUNK_WIDTH_M,
  CHUNK_WIDTH_PX,
  FIXED_TIMESTEP_HZ,
  FIXED_TIMESTEP_SECONDS,
  NATIVE_HEIGHT,
  NATIVE_WIDTH,
  PIXELS_PER_METER,
  PIXEL_SCALE,
  SERVER_TICK_HZ,
  TICKS_PER_SERVER_BROADCAST,
  VEHICLE_SPRITE_CONTRACTS,
  VIEW_HEIGHT_M,
  VIEW_WIDTH_M,
  getVehicleSpriteContract,
  metresToPixels,
  pixelsToMetres,
} from '../src/constants.js';

describe('canonical constants', () => {
  it('matches the values CLAUDE.md declares authoritative', () => {
    // These are contract, not preference. Changing one changes the whole game's
    // scale and the client/server agreement, and requires sign-off.
    expect(NATIVE_WIDTH).toBe(1920);
    expect(NATIVE_HEIGHT).toBe(1080);
    expect(PIXELS_PER_METER).toBe(64);
    expect(PIXEL_SCALE).toBe(1);
    expect(FIXED_TIMESTEP_HZ).toBe(60);
    expect(SERVER_TICK_HZ).toBe(20);
    expect(CHUNK_WIDTH_M).toBe(128);
  });

  it('derives a 30 m camera view', () => {
    expect(VIEW_WIDTH_M).toBe(30);
    expect(VIEW_HEIGHT_M).toBe(16.875);
  });

  it('keeps the server tick a whole number of physics ticks', () => {
    // Otherwise a broadcast would land mid-tick and reconciliation would have to
    // interpolate the authoritative state, which defeats the point.
    expect(TICKS_PER_SERVER_BROADCAST).toBe(3);
    expect(Number.isInteger(TICKS_PER_SERVER_BROADCAST)).toBe(true);
  });

  it('keeps the default camera at 1:1 and the zoom range around it', () => {
    expect(CAMERA_ZOOM).toBe(1);
    expect(CAMERA_ZOOM_MIN).toBeGreaterThan(0);
    expect(CAMERA_ZOOM_MIN).toBeLessThan(CAMERA_ZOOM);
    expect(CAMERA_ZOOM_MAX).toBeGreaterThan(CAMERA_ZOOM);
    expect(CAMERA_DYNAMIC_REST_ZOOM).toBeLessThanOrEqual(CAMERA_ZOOM_MAX);
  });

  it('converts between metres and pixels reversibly', () => {
    expect(metresToPixels(1)).toBe(64);
    expect(pixelsToMetres(64)).toBe(1);
    expect(pixelsToMetres(metresToPixels(3.75))).toBe(3.75);
  });

  it('makes a chunk a whole number of pixels', () => {
    expect(CHUNK_WIDTH_PX).toBe(8192);
    expect(Number.isInteger(CHUNK_WIDTH_PX)).toBe(true);
  });

  it('gives an exact fixed timestep', () => {
    expect(FIXED_TIMESTEP_SECONDS).toBeCloseTo(1 / 60, 15);
  });
});

describe('vehicle sprite contract', () => {
  it('defines every size class', () => {
    for (const sizeClass of VEHICLE_SIZE_CLASSES) {
      expect(VEHICLE_SPRITE_CONTRACTS[sizeClass], sizeClass).toBeDefined();
    }
  });

  it('matches the CLAUDE.md canvas and origin table', () => {
    expect(getVehicleSpriteContract('compact')).toMatchObject({
      canvasWidth: 448,
      canvasHeight: 224,
      originX: 224,
      originY: 200,
    });
    expect(getVehicleSpriteContract('sedan')).toMatchObject({
      canvasWidth: 512,
      canvasHeight: 256,
      originX: 256,
      originY: 224,
    });
    expect(getVehicleSpriteContract('suv')).toMatchObject({
      canvasWidth: 512,
      canvasHeight: 288,
      originX: 256,
      originY: 256,
    });
    expect(getVehicleSpriteContract('truck')).toMatchObject({
      canvasWidth: 768,
      canvasHeight: 384,
      originX: 384,
      originY: 344,
    });
  });

  it('places every origin x at the canvas centre', () => {
    // The origin is the ground-contact centreline; parts align to it.
    for (const sizeClass of VEHICLE_SIZE_CLASSES) {
      const contract = getVehicleSpriteContract(sizeClass);
      expect(contract.originX, sizeClass).toBe(contract.canvasWidth / 2);
    }
  });

  it('keeps every origin inside its canvas', () => {
    for (const sizeClass of VEHICLE_SIZE_CLASSES) {
      const contract = getVehicleSpriteContract(sizeClass);
      expect(contract.originY, sizeClass).toBeLessThan(contract.canvasHeight);
      expect(contract.originY, sizeClass).toBeGreaterThan(0);
    }
  });

  it('sizes canvases generously enough for the typical body length', () => {
    for (const sizeClass of VEHICLE_SIZE_CLASSES) {
      const contract = getVehicleSpriteContract(sizeClass);
      const bodyPx = contract.typicalBodyLengthM * PIXELS_PER_METER;
      expect(bodyPx, sizeClass).toBeLessThanOrEqual(contract.canvasWidth);
      // Leave room for bumpers, spoilers and mirrors within the shared canvas.
      expect(contract.canvasWidth - bodyPx, sizeClass).toBeGreaterThanOrEqual(8);
    }
  });
});
