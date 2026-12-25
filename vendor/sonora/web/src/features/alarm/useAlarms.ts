import type { Alarm, AlarmsResponse, SaveAlarmRequest } from '@sonora/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sonoraApi } from '../../client.js';
import { useToast } from '../../design-system/components.js';
import { nextAlarmPollMs } from './alarm-model.js';

export type AlarmAction =
  | { kind: 'save'; id: string | null; alarm: SaveAlarmRequest }
  | { kind: 'toggle'; id: string; isEnabled: boolean }
  | { kind: 'remove' | 'test' | 'snooze' | 'stop'; id: string };

function send(action: AlarmAction): Promise<AlarmsResponse> {
  switch (action.kind) {
    case 'save':
      return sonoraApi.saveAlarm(action.id, action.alarm);
    case 'toggle':
      return sonoraApi.toggleAlarm(action.id, action.isEnabled);
    case 'remove':
      return sonoraApi.deleteAlarm(action.id);
    default:
      return sonoraApi.controlAlarm(action.id, action.kind);
  }
}

const KEY = ['alarms'];

export function useAlarms() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => sonoraApi.listAlarms(),
    // Gestellt wird oft am Handy und nachgesehen am Rechner.
    staleTime: 3000,
    refetchInterval: (state) =>
      nextAlarmPollMs(state.state.data?.alarms, Date.now()),
  });
  const mutation = useMutation({
    mutationFn: send,
    onSuccess: (response) => {
      queryClient.setQueryData(KEY, response);
    },
    onError: (error) => {
      pushToast(
        error instanceof Error ? error.message : 'Das hat nicht geklappt.',
        'danger',
      );
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  });
  const alarms: Alarm[] = query.data?.alarms ?? [];
  return {
    alarms,
    query,
    act: mutation.mutateAsync,
    isBusy: mutation.isPending,
  };
}
