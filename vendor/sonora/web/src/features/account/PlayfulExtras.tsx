import { Button, Switch } from '../../design-system/components.js';
import type { UiPrefs } from '../../prefs.js';
import { previewSeason } from '../../studio/SeasonScene.js';
import { askForTilt, needsTiltPermission } from '../player/cover-depth.js';

export function PlayfulExtras({
  prefs,
  onChange,
}: {
  prefs: UiPrefs;
  onChange: (change: Partial<UiPrefs>) => void;
}) {
  return (
    <div className="space-y-5">
      <Switch
        checked={prefs.coverDepth}
        label="Cover mit Tiefe"
        description="Im großen Player kippt das Cover zum Mauszeiger oder mit dem Handy"
        onChange={(coverDepth) => {
          onChange({ coverDepth });
        }}
      />
      {prefs.coverDepth && needsTiltPermission() ? (
        <Switch
          checked={prefs.coverMotion}
          label="Beim Neigen mitgehen"
          description="Dein Gerät fragt einmal, ob Sonora den Bewegungssensor nutzen darf"
          onChange={(next) => {
            if (!next) {
              onChange({ coverMotion: false });
              return;
            }
            void askForTilt().then((coverMotion) => {
              onChange({ coverMotion });
            });
          }}
        />
      ) : null}
      <div>
        <Switch
          checked={prefs.seasonalEffects}
          label="Besondere Tage"
          description="Schnee zu Weihnachten, Feuerwerk im Takt zu Silvester"
          onChange={(seasonalEffects) => {
            onChange({ seasonalEffects });
          }}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              previewSeason('snow');
            }}
          >
            Schnee ansehen
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              previewSeason('fireworks');
            }}
          >
            Feuerwerk ansehen
          </Button>
        </div>
      </div>
      <Switch
        checked={prefs.needlePull}
        label="Nadel ziehen"
        description="Auf dem Handy die Seite nach unten ziehen, um die Nadel aufzulegen und neu zu laden"
        onChange={(needlePull) => {
          onChange({ needlePull });
        }}
      />
    </div>
  );
}
