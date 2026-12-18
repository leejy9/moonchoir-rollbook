export const STUDIO_TOUR_STORAGE_KEY = 'moonchoir_studio_tour_v1';
export const SCORE_TOUR_STORAGE_KEY = 'moonchoir_score_tour_v1';

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function hasCompletedStudioTour(storageKey = STUDIO_TOUR_STORAGE_KEY): boolean {
  try {
    const storage = getLocalStorage();
    if (!storage) return true;
    return storage.getItem(storageKey) === '1';
  } catch {
    return true;
  }
}

export function markStudioTourCompleted(storageKey = STUDIO_TOUR_STORAGE_KEY): void {
  try {
    const storage = getLocalStorage();
    storage?.setItem(storageKey, '1');
  } catch (err) {
    console.warn('[StudioTour] Failed to save tour state:', err);
  }
}

export function resetStudioTour(storageKey = STUDIO_TOUR_STORAGE_KEY): void {
  try {
    const storage = getLocalStorage();
    storage?.removeItem(storageKey);
  } catch (err) {
    console.warn('[StudioTour] Failed to reset tour state:', err);
  }
}
