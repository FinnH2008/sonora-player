import fs from 'node:fs';
import path from 'node:path';
import type { SonoraRuntime } from '../../vendor/sonora/server/src/runtime.js';

type Library = ReturnType<
  SonoraRuntime['repos']['libraries']['listLibraries']
>[number];

export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function freeName(libraries: readonly Library[], folder: string): string {
  const base = path.basename(folder) || folder;
  const taken = new Set(libraries.map(({ name }) => name));
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} ${String(n)}`;
  return name;
}

/**
 * Nimmt einen Ordner auf und gibt die Mediathek zurück, in der er steckt.
 * Kommt ein übergeordneter Ordner dazu, ziehen die Titel der inneren um,
 * damit Favoriten, Playlists und Verlauf erhalten bleiben.
 */
export function addFolder(
  { db, repos: { libraries } }: SonoraRuntime,
  picked: string,
): string {
  const folder = fs.realpathSync(picked);
  const all = libraries.listLibraries();
  const outer = all.find(({ rootPath }) => isInside(rootPath, folder));
  if (outer) return outer.id;

  const inner = all.filter(({ rootPath }) => isInside(folder, rootPath));
  return db.transaction(() => {
    const { id } = libraries.createLibrary({
      name: freeName(all, folder),
      rootPath: folder,
      isEnabled: true,
    });
    for (const library of inner) {
      const prefix = path
        .relative(folder, library.rootPath)
        .split(path.sep)
        .join('/');
      db.prepare(
        `UPDATE tracks SET library_id = ?, file_path = ? || '/' || file_path
         WHERE library_id = ?`,
      ).run(id, prefix, library.id);
      libraries.deleteLibrary(library.id);
    }
    return id;
  })();
}
