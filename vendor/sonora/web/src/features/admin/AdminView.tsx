import { useState } from 'react';
import type { PublicUserDto } from '../../client.js';
import {
  TabPanelTransition,
  type TransitionDirection,
} from '../../components/MotionPrimitives.js';
import { LibrarySegments } from '../../studio/LibrarySegments.js';
import { isStandalone } from '../../utils/app-features.js';
import { AiPanel } from './AiPanel.js';
import { DevicesPanel } from './DevicesPanel.js';
import { LogPanel } from './LogPanel.js';
import { MusicPanel } from './MusicPanel.js';
import { PeoplePanel } from './PeoplePanel.js';
import { SettingsPanel } from './SettingsPanel.js';

const SECTIONS = [
  { id: 'music', label: 'Musik' },
  { id: 'people', label: 'Personen' },
  { id: 'devices', label: 'Geräte & Apps' },
  { id: 'ai', label: 'KI' },
  { id: 'settings', label: 'Einstellungen' },
  { id: 'log', label: 'Protokoll' },
] as const;

type AdminSection = (typeof SECTIONS)[number]['id'];

const SHOWN_SECTIONS = SECTIONS.filter(
  ({ id }) => id !== 'people' || !isStandalone(),
);

const indexOf = (id: AdminSection) =>
  SECTIONS.findIndex((section) => section.id === id);

/** Verwaltung des Servers, nur für Administratoren. */
export function AdminView({ user }: { user: PublicUserDto }) {
  const [section, setSection] = useState<AdminSection>('music');
  const [direction, setDirection] = useState<TransitionDirection>('none');
  return (
    <div>
      <h1 className="sr-only">Verwaltung</h1>
      <LibrarySegments
        ariaLabel="Bereiche der Verwaltung"
        segments={SHOWN_SECTIONS}
        activeId={section}
        onSelect={(next) => {
          setDirection(indexOf(next) > indexOf(section) ? 'forward' : 'back');
          setSection(next);
        }}
      />
      <TabPanelTransition activeKey={section} direction={direction}>
        {section === 'music' ? (
          <MusicPanel />
        ) : section === 'people' ? (
          <PeoplePanel selfId={user.id} />
        ) : section === 'devices' ? (
          <DevicesPanel />
        ) : section === 'ai' ? (
          <AiPanel />
        ) : section === 'settings' ? (
          <SettingsPanel />
        ) : (
          <LogPanel />
        )}
      </TabPanelTransition>
    </div>
  );
}
