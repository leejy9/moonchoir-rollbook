export const STUDIO_TOUR_STORAGE_KEY = 'moonchoir_studio_tour_v1';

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

export function hasCompletedStudioTour(): boolean {
  try {
    const storage = getLocalStorage();
    if (!storage) return true;
    return storage.getItem(STUDIO_TOUR_STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

export function markStudioTourCompleted(): void {
  try {
    const storage = getLocalStorage();
    storage?.setItem(STUDIO_TOUR_STORAGE_KEY, '1');
  } catch (err) {
    console.warn('[StudioTour] Failed to save tour state:', err);
  }
}

export function resetStudioTour(): void {
  try {
    const storage = getLocalStorage();
    storage?.removeItem(STUDIO_TOUR_STORAGE_KEY);
  } catch (err) {
    console.warn('[StudioTour] Failed to reset tour state:', err);
  }
}
