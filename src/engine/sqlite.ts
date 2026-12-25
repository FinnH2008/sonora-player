import Original from 'better-sqlite3-original';

/**
 * `better-sqlite3` sucht sein übersetztes Modul sonst in `node_modules`. In der
 * App liegt es bei den anderen Bibliotheken; den Pfad nennt der Start.
 */
let addon: object | undefined;

function loadAddon(): object {
  const file = process.env.SONORA_SQLITE;
  if (!file) throw new Error('SONORA_SQLITE fehlt');
  const module = { exports: {} };
  process.dlopen(module, file);
  return module.exports;
}

export default class Database extends Original {
  constructor(file: string, options: object = {}) {
    addon ??= loadAddon();
    super(file, { ...options, nativeBinding: addon as unknown as string });
  }
}
