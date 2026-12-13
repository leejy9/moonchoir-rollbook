/**
 * Haversine formula: Calculates distance between two coordinates in meters.
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export const MAX_ACCURACY_BUFFER_METERS = 35;
export const ACCURACY_BUFFER_RATIO = 0.5;

export function computeEffectiveRadius(
  radiusMeters: number,
  accuracyMeters?: number
): number {
  if (
    typeof accuracyMeters !== 'number' ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0
  ) {
    return radiusMeters;
  }
  const buffer = Math.min(
    Math.round(accuracyMeters * ACCURACY_BUFFER_RATIO),
    MAX_ACCURACY_BUFFER_METERS
  );
  return radiusMeters + buffer;
}

export function isWithinRadius(
  userLat: number,
  userLon: number,
  targetLat: number,
  targetLon: number,
  radiusMeters: number,
  accuracyMeters?: number
): boolean {
  const distance = calculateDistanceMeters(userLat, userLon, targetLat, targetLon);
  return distance <= computeEffectiveRadius(radiusMeters, accuracyMeters);
}
