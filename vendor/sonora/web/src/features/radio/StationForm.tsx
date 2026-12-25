import type { InternetRadioStation, RadioStreamCodec } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  Disclosure,
  Input,
  Select,
  Sheet,
  useToast,
} from '../../design-system/components.js';

const CODEC_OPTIONS: readonly { value: RadioStreamCodec; label: string }[] = [
  { value: 'mp3', label: 'MP3' },
  { value: 'aac', label: 'AAC' },
  { value: 'ogg', label: 'Ogg Vorbis' },
  { value: 'opus', label: 'Opus' },
  { value: 'flac', label: 'FLAC (verlustfrei)' },
  { value: 'unknown', label: 'Weiß ich nicht' },
];

/** Blatt für einen eigenen Sender (`station: null`) oder zum Ändern. */
export function StationFormSheet({
  open,
  station,
  onClose,
  onSaved,
}: {
  open: boolean;
  station: InternetRadioStation | null;
  onClose: () => void;
  onSaved: (station: InternetRadioStation) => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={station ? 'Sender ändern' : 'Eigener Sender'}
    >
      <StationForm
        key={station?.id ?? 'neu'}
        station={station}
        onSaved={onSaved}
      />
    </Sheet>
  );
}

function StationForm({
  station,
  onSaved,
}: {
  station: InternetRadioStation | null;
  onSaved: (station: InternetRadioStation) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [codec, setCodec] = useState<RadioStreamCodec>(station?.codec ?? 'mp3');
  const [fields, setFields] = useState({
    name: station?.name ?? '',
    streamUrl: station?.streamUrl ?? '',
    genre: station?.genre ?? '',
    country: station?.country ?? '',
    language: station?.language ?? '',
    homepageUrl: station?.homepageUrl ?? '',
    faviconUrl: station?.faviconUrl ?? '',
    bitrateKbps: station?.bitrateKbps ? String(station.bitrateKbps) : '',
  });
  const bind = (key: keyof typeof fields) => ({
    value: fields[key],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setFields((prev) => ({ ...prev, [key]: value }));
    },
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const orNull = (key: keyof typeof fields) => fields[key].trim() || null;
    const body = {
      name: fields.name.trim(),
      streamUrl: fields.streamUrl.trim(),
      genre: orNull('genre'),
      country: orNull('country'),
      language: orNull('language'),
      homepageUrl: orNull('homepageUrl'),
      faviconUrl: orNull('faviconUrl'),
      codec,
      bitrateKbps: fields.bitrateKbps ? Number(fields.bitrateKbps) : null,
    };
    try {
      const saved = station
        ? await sonoraApi.updateRadioStation(station.id, body)
        : await sonoraApi.createRadioStation({ ...body, isFavorite: false });
      await queryClient.invalidateQueries({ queryKey: ['radio-stations'] });
      onSaved(saved.station);
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Der Sender konnte nicht gesichert werden',
        'danger',
      );
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
      className="space-y-5"
    >
      <Input label="Name" required maxLength={200} {...bind('name')} />
      <Input
        label="Stream-Adresse"
        hint="Der direkte Link zum Audio, oft auf .mp3 oder .aac endend."
        type="url"
        required
        placeholder="https://"
        {...bind('streamUrl')}
      />
      <Disclosure title="Weitere Angaben">
        <div className="space-y-4">
          <Input label="Genre" {...bind('genre')} />
          <Input label="Land" {...bind('country')} />
          <Input label="Sprache" {...bind('language')} />
          <Select
            label="Format"
            value={codec}
            options={CODEC_OPTIONS}
            onChange={setCodec}
          />
          <Input
            label="Bitrate in kbit/s"
            type="number"
            min={0}
            max={20000}
            {...bind('bitrateKbps')}
          />
          <Input label="Webseite" type="url" {...bind('homepageUrl')} />
          <Input label="Logo-Adresse" type="url" {...bind('faviconUrl')} />
        </div>
      </Disclosure>
      <Button
        type="submit"
        variant="primary"
        disabled={busy}
        className="w-full"
      >
        Sichern
      </Button>
    </form>
  );
}
