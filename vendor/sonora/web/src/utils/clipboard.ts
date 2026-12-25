export interface ClipboardEnv {
  navigator?: {
    clipboard?: {
      writeText?: (text: string) => Promise<void>;
    };
  };
  document?: {
    body?: {
      appendChild: (node: ClipboardTextareaElement) => unknown;
      removeChild: (node: ClipboardTextareaElement) => unknown;
    } | null;
    createElement: (tag: 'textarea') => ClipboardTextareaElement;
    execCommand?: (commandId: 'copy') => boolean;
  };
}

export interface ClipboardTextareaElement {
  value: string;
  readOnly: boolean;
  style: {
    position: string;
    top: string;
    left: string;
    opacity: string;
  };
  setAttribute?: (name: string, value: string) => void;
  focus?: () => void;
  select: () => void;
  setSelectionRange?: (start: number, end: number) => void;
}

function legacyExecCopy(
  text: string,
  doc: NonNullable<ClipboardEnv['document']>,
): boolean {
  if (!doc.body || typeof doc.execCommand !== 'function') {
    return false;
  }

  const field = doc.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.setAttribute?.('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '0';
  field.style.opacity = '0';

  doc.body.appendChild(field);
  field.focus?.();
  field.select();
  field.setSelectionRange?.(0, text.length);

  try {
    return Boolean(doc.execCommand('copy'));
  } catch {
    return false;
  } finally {
    try {
      doc.body.removeChild(field);
    } catch {
      // Ignore cleanup errors if parent detached during unload
    }
  }
}

/**
 * Copies text using the Async Clipboard API when available in secure contexts,
 * falling back to synchronous textarea selection + `execCommand('copy')` on plain HTTP LANs.
 */
export async function copyTextToClipboard(
  text: string,
  env: ClipboardEnv = globalThis as unknown as ClipboardEnv,
): Promise<boolean> {
  if (!text) {
    return false;
  }

  const writeText = env.navigator?.clipboard?.writeText;
  if (typeof writeText === 'function') {
    try {
      await writeText.call(env.navigator?.clipboard, text);
      return true;
    } catch {
      // Permission denied or blocked on plain HTTP: try synchronous legacy fallback
    }
  }

  if (!env.document) {
    return false;
  }
  return legacyExecCopy(text, env.document);
}
