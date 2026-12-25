import { Sheet } from '../../design-system/Sheet.js';

export interface ShortcutsHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: readonly string[];
  description: string;
}

interface ShortcutGroup {
  title: string;
  items: readonly ShortcutRow[];
}

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Navigation & Studio',
    items: [
      {
        keys: ['⌘ K', 'Strg + K'],
        description:
          'Befehlspalette öffnen (Suche, Klangprofile, Navigation & Party-Code)',
      },
      {
        keys: ['?'],
        description: 'Diese Tastenkürzel-Übersicht anzeigen',
      },
      {
        keys: ['Esc'],
        description: 'Aktiven Dialog, Menü oder Vollbildplayer schließen',
      },
    ],
  },
  {
    title: 'Wiedergabe (außerhalb von Eingabefeldern)',
    items: [
      {
        keys: ['Leertaste'],
        description: 'Aktuellen Titel abspielen oder pausieren',
      },
      {
        keys: ['M'],
        description: 'Ton stummschalten oder wieder einschalten',
      },
      {
        keys: ['←', '→'],
        description: '5 Sekunden im Titel zurück- oder vorspulen',
      },
    ],
  },
  {
    title: 'Klang & Tab-Leisten',
    items: [
      {
        keys: ['↑', '↓', '←', '→'],
        description:
          'Klangpunkt auf dem Cover oder Punkt im Equalizer verschieben',
      },
      {
        keys: ['Pos1'],
        description: 'Klangpunkt oder Equalizer-Punkt zurücksetzen',
      },
      {
        keys: ['←', '→'],
        description: 'Zwischen fokussierten Tabs wechseln',
      },
    ],
  },
];

export function ShortcutsHelpDialog({
  open,
  onClose,
}: ShortcutsHelpDialogProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Tastenkürzel"
      subtitle="Schnelle Bedienung mit der Tastatur"
    >
      <div className="space-y-6">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} className="space-y-2.5">
            <h3 className="text-[17px] font-semibold">{group.title}</h3>
            <ul className="divide-y divide-[var(--st-hairline)]">
              {group.items.map((row) => (
                <li
                  key={row.description}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <span className="min-w-0 flex-1 text-[15px]">
                    {row.description}
                  </span>
                  <div className="flex max-w-[45%] shrink-0 flex-wrap justify-end gap-1.5">
                    {row.keys.map((keyLabel) => (
                      <kbd
                        key={keyLabel}
                        className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1 text-[13px] font-semibold text-[var(--sn-text-primary)]"
                      >
                        {keyLabel}
                      </kbd>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
