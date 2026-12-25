import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useToast } from '../../design-system/components.js';

/**
 * Führt eine Verwaltungsaktion aus, lädt danach die betroffenen Daten neu und
 * meldet nur Fehler. Erfolg soll man an der Stelle selbst sehen.
 */
export function useAdminAction() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const run = useCallback(
    async (
      name: string,
      action: () => Promise<unknown>,
      refresh: readonly QueryKey[],
      onError?: (message: string) => void,
    ): Promise<boolean> => {
      setBusy(name);
      try {
        await action();
        await Promise.all(
          [...refresh, ['admin', 'audit']].map((queryKey) =>
            queryClient.invalidateQueries({ queryKey }),
          ),
        );
        return true;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Das hat nicht geklappt';
        if (onError) onError(message);
        else pushToast(message, 'danger');
        return false;
      } finally {
        setBusy(null);
      }
    },
    [pushToast, queryClient],
  );

  return { busy, run };
}
