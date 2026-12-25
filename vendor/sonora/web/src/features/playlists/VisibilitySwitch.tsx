import { Switch } from '../../design-system/components.js';
import { isStandalone } from '../../utils/app-features.js';

/** Teilt eine Playlist mit allen Konten; ohne andere Konten zeigt er nichts. */
export function VisibilitySwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (isPublic: boolean) => void;
}) {
  if (isStandalone()) return null;
  return (
    <Switch
      checked={checked}
      onChange={onChange}
      label="Für alle sichtbar"
      description="Alle mit einem Konto auf diesem Server können sie hören."
    />
  );
}
