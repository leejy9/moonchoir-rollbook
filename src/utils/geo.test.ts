import { describe, it, expect } from 'vitest';
import {
  ACCURACY_BUFFER_RATIO,
  MAX_ACCURACY_BUFFER_METERS,
  calculateDistanceMeters,
  computeEffectiveRadius,
  isWithinRadius,
} from './geo';

describe('Geolocation Haversine Utility', () => {
  it('calculates 0 meters for identical coordinates', () => {
    expect(calculateDistanceMeters(37.5665, 126.9780, 37.5665, 126.9780)).toBe(0);
  });

  it('determines if user is within radius', () => {
    // 100m radius check
    expect(isWithinRadius(37.5665, 126.9780, 37.5665, 126.9780, 100)).toBe(true);
    // Far away location (Seoul vs Busan)
    expect(isWithinRadius(37.5665, 126.9780, 35.1796, 129.0756, 100)).toBe(false);
  });

  it('computes capped effective radius from GPS accuracy', () => {
    expect(ACCURACY_BUFFER_RATIO).toBe(0.5);
    expect(MAX_ACCURACY_BUFFER_METERS).toBe(35);
    // Indoor accuracy ±24m -> +12m buffer
    expect(computeEffectiveRadius(100, 24)).toBe(112);
    // Indoor accuracy ±30m -> +15m buffer
    expect(computeEffectiveRadius(100, 30)).toBe(115);
    // Coarse cell-tower accuracy ±500m -> capped at +35m
    expect(computeEffectiveRadius(100, 500)).toBe(135);
    // Missing or invalid accuracy -> unchanged radius
    expect(computeEffectiveRadius(100, undefined)).toBe(100);
    expect(computeEffectiveRadius(100, 0)).toBe(100);
    expect(computeEffectiveRadius(100, -20)).toBe(100);
    expect(computeEffectiveRadius(100, Number.NaN)).toBe(100);
  });

  it('allows indoor boundary within accuracy buffer but rejects far locations even with huge accuracy', () => {
    const targetLat = 37.5665;
    const targetLon = 126.9780;

    // ~108m north of target
    const indoorLat = targetLat + 0.00097;
    const indoorDist = calculateDistanceMeters(indoorLat, targetLon, targetLat, targetLon);
    expect(indoorDist).toBe(108);
    expect(isWithinRadius(indoorLat, targetLon, targetLat, targetLon, 100, 24)).toBe(true);
    expect(isWithinRadius(indoorLat, targetLon, targetLat, targetLon, 100)).toBe(false);

    // ~200m north of target with ±500m accuracy (effective radius capped at 135m)
    const farLat = targetLat + 0.0018;
    const farDist = calculateDistanceMeters(farLat, targetLon, targetLat, targetLon);
    expect(farDist).toBe(200);
    expect(isWithinRadius(farLat, targetLon, targetLat, targetLon, 100, 500)).toBe(false);

    // ~101m north of target without accuracyMeters (strict backward compatibility)
    const edgeLat = targetLat + 0.00091;
    const edgeDist = calculateDistanceMeters(edgeLat, targetLon, targetLat, targetLon);
    expect(edgeDist).toBe(101);
    expect(isWithinRadius(edgeLat, targetLon, targetLat, targetLon, 100)).toBe(false);
  });
});
