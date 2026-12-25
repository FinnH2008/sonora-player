import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../design-system/components.js';

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  resetKey?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

function isStaleChunkLoadError(message: string | null): boolean {
  if (!message) return false;
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|not a valid javascript mime type|chunkloaderror/i.test(
    message,
  );
}

/**
 * Catches unexpected rendering or lazy-chunk load errors inside views/roots so
 * a single view crash never leaves the user on a blank white screen.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : 'Unbekannter Darstellungsfehler';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      prevProps.resetKey !== undefined &&
      this.props.resetKey !== prevProps.resetKey
    ) {
      this.setState({ hasError: false, errorMessage: null });
    }
  }

  override componentDidCatch(error: unknown, _info: ErrorInfo): void {
    const msg = error instanceof Error ? error.message : String(error ?? '');
    if (isStaleChunkLoadError(msg) && typeof window !== 'undefined') {
      try {
        const key = 'sonora:chunk-reload-ts';
        const last = Number(window.sessionStorage.getItem(key) ?? '0');
        const now = Date.now();
        if (!Number.isFinite(last) || now - last > 15_000) {
          window.sessionStorage.setItem(key, String(now));
          window.location.reload();
        }
      } catch {
        // Ignore sessionStorage restrictions in private mode
      }
    }
  }

  private handleReset = (): void => {
    if (
      isStaleChunkLoadError(this.state.errorMessage) &&
      typeof window !== 'undefined'
    ) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="px-4 py-8">
        <section
          role="alert"
          className="sn-surface mx-auto max-w-xl space-y-4 p-6"
        >
          <div className="space-y-1">
            <p className="sn-text-danger text-xs font-semibold">
              Ansichtsfehler
            </p>
            <h2 className="text-lg font-bold">
              {this.props.fallbackTitle ??
                'Diese Ansicht konnte nicht geladen werden'}
            </h2>
            <p className="sn-text-secondary text-xs">
              Bei der Darstellung ist ein unerwarteter Fehler aufgetreten. Du
              kannst die Ansicht zurücksetzen oder die Seite neu laden.
            </p>
          </div>

          {this.state.errorMessage ? (
            <details className="rounded-xl border border-[var(--sn-border-subtle)] bg-[var(--sn-bg-grouped)] px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-[var(--sn-text-secondary)] hover:text-[var(--sn-text-primary)]">
                Technische Details anzeigen
              </summary>
              <code className="mt-2 block break-words rounded-lg bg-[var(--sn-bg-canvas)] p-3 text-xs text-[var(--sn-danger)]">
                {this.state.errorMessage}
              </code>
            </details>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={this.handleReset}>
              Ansicht erneut laden
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.location.reload();
                }
              }}
            >
              Seite neu laden
            </Button>
          </div>
        </section>
      </div>
    );
  }
}
