import './remote.css';
import type { UpnpRendererDevice } from '@sonora/core';
import { type CSSProperties, useEffect, useState } from 'react';
import { SPEAKER_STYLES } from './speaker-styles.js';

/** Schallwellen laufen einmal vom Cover weg, wenn die Musik umzieht. */
export function SpeakerArrival({
  speaker,
}: {
  speaker: UpnpRendererDevice | null;
}) {
  const [seenId, setSeenId] = useState(speaker?.id ?? null);
  const id = speaker?.id ?? null;
  const isNew = id !== null && id !== seenId;
  useEffect(() => {
    if (id === null) {
      setSeenId(null);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setSeenId(id);
    }, 2600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [id]);
  if (!isNew || !speaker) return null;
  return (
    <span
      key={id}
      aria-hidden="true"
      className="rm-arrival"
      style={
        { '--rm-light': SPEAKER_STYLES[speaker.profile].light } as CSSProperties
      }
    >
      <span />
      <span />
      <span />
    </span>
  );
}
