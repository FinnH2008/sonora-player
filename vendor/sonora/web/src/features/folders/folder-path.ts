/** Alle Ebenen über dem aktuellen Ordner, von der Wurzel an. */
export function folderAncestors(
  path: string,
  rootName: string,
): { name: string; path: string }[] {
  const segments = path.split('/').filter(Boolean);
  return segments.map((_, index) => ({
    name: index === 0 ? rootName : (segments[index - 1] ?? rootName),
    path: segments.slice(0, index).join('/'),
  }));
}

export function folderDepth(path: string): number {
  return path.split('/').filter(Boolean).length;
}
