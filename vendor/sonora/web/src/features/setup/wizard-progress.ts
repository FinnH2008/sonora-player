/**
 * Merkt sich den Schritt der Ersteinrichtung, damit ein Neuladen nach dem
 * Anlegen des Kontos nicht auf einer leeren Startseite endet.
 */
const WIZARD_STEP_KEY = 'sonora.setup.step.v1';

export type ResumableWizardStep = 3 | 4 | 5 | 6;

type WizardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): WizardStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadWizardStep(
  storage: WizardStorage | null = browserStorage(),
): ResumableWizardStep | null {
  try {
    const value = Number(storage?.getItem(WIZARD_STEP_KEY));
    return value === 3 || value === 4 || value === 5 || value === 6
      ? value
      : null;
  } catch {
    return null;
  }
}

export function saveWizardStep(
  step: number,
  storage: WizardStorage | null = browserStorage(),
): void {
  try {
    storage?.setItem(WIZARD_STEP_KEY, String(step));
  } catch {
    // Ohne Speicher beginnt die Einrichtung nach einem Neuladen von vorn.
  }
}

export function clearWizardStep(
  storage: WizardStorage | null = browserStorage(),
): void {
  try {
    storage?.removeItem(WIZARD_STEP_KEY);
  } catch {
    // Siehe saveWizardStep.
  }
}
