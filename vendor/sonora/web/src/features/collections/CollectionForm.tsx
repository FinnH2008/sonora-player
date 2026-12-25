import type { Collection } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  Input,
  Sheet,
  Switch,
  useToast,
} from '../../design-system/components.js';

/** Blatt zum Anlegen (`collection: null`) oder Umbenennen einer Sammlung. */
export function CollectionFormSheet({
  open,
  collection,
  onClose,
  onSaved,
}: {
  open: boolean;
  collection: Collection | null;
  onClose: () => void;
  onSaved: (collection: Collection) => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={collection ? 'Sammlung ändern' : 'Neue Sammlung'}
    >
      <CollectionForm collection={collection} onSaved={onSaved} />
    </Sheet>
  );
}

function CollectionForm({
  collection,
  onSaved,
}: {
  collection: Collection | null;
  onSaved: (collection: Collection) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [isPublic, setIsPublic] = useState(collection?.isPublic ?? true);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const body = {
      name: name.trim(),
      description: description.trim() || null,
      isPublic,
    };
    try {
      const saved = collection
        ? await sonoraApi.updateCollection(collection.id, body)
        : await sonoraApi.createCollection(body);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['collections'] }),
        queryClient.invalidateQueries({ queryKey: ['catalog', 'discover'] }),
      ]);
      onSaved(saved.collection);
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Die Sammlung konnte nicht gesichert werden',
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
      <Input
        label="Name"
        required
        placeholder="Zum Beispiel Regentage"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <Input
        label="Beschreibung"
        value={description}
        onChange={(event) => {
          setDescription(event.target.value);
        }}
      />
      <Switch
        checked={isPublic}
        onChange={setIsPublic}
        label="Für alle sichtbar"
        description="Erscheint bei allen auf der Startseite."
      />
      <Button
        type="submit"
        variant="primary"
        disabled={busy || name.trim() === ''}
        className="w-full"
      >
        {collection ? 'Sichern' : 'Anlegen'}
      </Button>
    </form>
  );
}
