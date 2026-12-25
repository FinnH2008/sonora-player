import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  CreateLibraryRequestSchema,
  CreateWebhookRequestSchema,
  ForbiddenError,
  type FsMountRoot,
  NotFoundError,
  type Setting,
  UpdateDlnaSettingsRequestSchema,
  UpdateLibraryRequestSchema,
  UpdateWebhookRequestSchema,
  ValidationError,
} from '@sonora/core';
import {
  isIgnoredMediaEntryName,
  type ScanProgressSnapshot,
} from '@sonora/scanner';
import {
  assertAllowedMediaDirectoryPath,
  checkDirectoryAccessAsync,
  countAudioFilesRecursiveAsync,
  discoverAudioMountCandidatesAsync,
  resolveBrowseRootPath,
  validatePositiveIntSetting,
} from '../library-sync.js';
import { LAN_HTTPS_SETTING_KEY } from '../lan-https.js';
import {
  type ApiV1RouteContext,
  triggerLibraryScanPipeline,
} from './shared.js';

async function resolveInsideBrowseRootAsync(
  browseRootConfig: string,
  rawSubpath: string,
  allowCreateRoot: boolean,
): Promise<{
  realBrowseRoot: string;
  realTarget: string;
  relativePath: string;
}> {
  if (rawSubpath.includes('\0')) {
    throw new ForbiddenError('Dieser Ordnerpfad ist ungültig.');
  }

  const absRoot = path.resolve(browseRootConfig);
  let rootAccess = await checkDirectoryAccessAsync(absRoot);
  if (!rootAccess.exists && allowCreateRoot) {
    try {
      await fs.promises.mkdir(absRoot, { recursive: true });
    } catch {
      // Root parent may be read-only (:ro mount or system dir); access check handles below
    }
    rootAccess = await checkDirectoryAccessAsync(absRoot);
  }

  if (!rootAccess.exists) {
    throw new NotFoundError(
      'Der Musikordner ist nicht da. Prüfe, ob er eingebunden ist.',
    );
  }
  if (!rootAccess.readable) {
    throw new ForbiddenError(
      `Sonora darf ${absRoot} nicht lesen. Prüfe die Rechte (PUID und PGID).`,
    );
  }

  const realBrowseRoot = await fs.promises.realpath(absRoot);
  assertAllowedMediaDirectoryPath(realBrowseRoot);

  const trimmed = rawSubpath.trim();
  const rawSegments = trimmed.split(/[\\/]+/);
  if (rawSegments.includes('..')) {
    throw new ForbiddenError('Dieser Ordner liegt außerhalb des Musikordners.');
  }

  const candidate =
    trimmed === '' || trimmed === '.' || trimmed === '/'
      ? realBrowseRoot
      : path.isAbsolute(trimmed)
        ? path.resolve(trimmed)
        : path.resolve(realBrowseRoot, trimmed);

  const relCandidate = path.relative(realBrowseRoot, candidate);
  if (
    relCandidate === '..' ||
    relCandidate.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relCandidate)
  ) {
    throw new ForbiddenError('Dieser Ordner liegt außerhalb des Musikordners.');
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EACCES' || code === 'EPERM') {
      throw new ForbiddenError(
        `Sonora darf ${candidate} nicht lesen. Prüfe die Rechte (PUID und PGID).`,
      );
    }
    throw new NotFoundError('Diesen Ordner gibt es nicht.');
  }

  if (!stat.isDirectory()) {
    throw new ValidationError('Das ist kein Ordner.');
  }

  let realTarget: string;
  try {
    realTarget = await fs.promises.realpath(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EACCES' || code === 'EPERM') {
      throw new ForbiddenError(
        `Sonora darf ${candidate} nicht lesen. Prüfe die Rechte (PUID und PGID).`,
      );
    }
    throw new NotFoundError('Diesen Ordner gibt es nicht.');
  }

  const relReal = path.relative(realBrowseRoot, realTarget);
  if (
    relReal === '..' ||
    relReal.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relReal)
  ) {
    throw new ForbiddenError(
      'Dieser Ordner verweist auf einen Ort außerhalb des Musikordners.',
    );
  }

  assertAllowedMediaDirectoryPath(realTarget);

  const normalizedRel = relReal === '' ? '' : relReal.split(path.sep).join('/');

  return {
    realBrowseRoot,
    realTarget,
    relativePath: normalizedRel,
  };
}

function canonicalizeLibraryTarget(targetPath: string): string {
  let current = path.resolve(targetPath);
  for (let hops = 0; hops < 16; hops++) {
    if (fs.existsSync(current)) {
      return fs.realpathSync(current);
    }

    try {
      const lst = fs.lstatSync(current);
      if (lst.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(current);
        current = path.isAbsolute(linkTarget)
          ? path.resolve(linkTarget)
          : path.resolve(path.dirname(current), linkTarget);
        continue;
      }
    } catch {
      // Not a symlink
    }

    let cursor = path.dirname(current);
    const remainder: string[] = [path.basename(current)];
    while (true) {
      if (fs.existsSync(cursor)) {
        return path.join(fs.realpathSync(cursor), ...remainder);
      }
      try {
        const cursorLstat = fs.lstatSync(cursor);
        if (cursorLstat.isSymbolicLink()) {
          const linkTarget = fs.readlinkSync(cursor);
          const resolvedLink = path.isAbsolute(linkTarget)
            ? path.resolve(linkTarget)
            : path.resolve(path.dirname(cursor), linkTarget);
          current = path.join(resolvedLink, ...remainder);
          break;
        }
      } catch {
        // Cursor does not exist yet
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return current;
      }
      remainder.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
  throw new ForbiddenError('Dieser Ordner verweist im Kreis.');
}

export function registerAdminRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAdmin,
    scanManager,
    enrichmentManager,
    analysisManager,
    librarySync,
    webhookDispatcher,
    dlnaController,
  } = ctx;

  const FS_ROOTS_CACHE_TTL_MS = 5_000;
  let cachedFsRoots: {
    librariesKey: string;
    expiresAtMs: number;
    roots: FsMountRoot[];
  } | null = null;

  // Admin: Mounted Volume Discovery & Safe Folder Browser
  app.get(
    '/api/v1/admin/fs/roots',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const musicHostPath = config.MUSIC_HOST_PATH || null;
      const existingLibraries = repos.libraries.listLibraries();
      const librariesKey = existingLibraries
        .map((lib) => `${lib.id}:${lib.rootPath}:${lib.updatedAt}`)
        .join('|');
      const nowMs = Date.now();
      if (
        cachedFsRoots &&
        cachedFsRoots.librariesKey === librariesKey &&
        nowMs < cachedFsRoots.expiresAtMs
      ) {
        return reply
          .status(200)
          .send({ roots: cachedFsRoots.roots, musicHostPath });
      }

      const roots = await discoverAudioMountCandidatesAsync(
        config,
        existingLibraries,
      );
      cachedFsRoots = {
        librariesKey,
        expiresAtMs: nowMs + FS_ROOTS_CACHE_TTL_MS,
        roots,
      };
      return reply.status(200).send({ roots, musicHostPath });
    },
  );

  const BrowseFsQuerySchema = z.object({
    path: z.string().optional().default(''),
    root: z.string().trim().min(1).optional(),
  });

  app.get(
    '/api/v1/admin/fs/browse',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = BrowseFsQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError('Dieser Ordnerpfad ist ungültig.');
      }

      const existingLibraries = repos.libraries.listLibraries();
      const { rootId, rootPath } = await resolveBrowseRootPath({
        config,
        existingLibraries,
        rootIdOrPath: parsed.data.root,
      });

      const { realBrowseRoot, realTarget, relativePath } =
        await resolveInsideBrowseRootAsync(
          rootPath,
          parsed.data.path,
          rootId === 'media_root',
        );

      const parentRelativePath =
        relativePath === ''
          ? null
          : path.posix.dirname(relativePath) === '.'
            ? ''
            : path.posix.dirname(relativePath);

      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(realTarget, {
          withFileTypes: true,
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'EACCES' || code === 'EPERM') {
          throw new ForbiddenError(
            `Sonora darf ${realTarget} nicht lesen. Prüfe die Rechte (PUID und PGID).`,
          );
        }
        throw new NotFoundError('Dieser Ordner lässt sich gerade nicht lesen.');
      }

      const directories: Array<{
        name: string;
        fullPath: string;
        relativePath: string;
        audioFileCount: number;
      }> = [];

      for (const entry of entries) {
        if (isIgnoredMediaEntryName(entry.name)) {
          continue;
        }
        if (entry.isFile()) {
          continue;
        }
        const childCandidate = path.join(realTarget, entry.name);
        try {
          const childStat = await fs.promises.stat(childCandidate);
          if (!childStat.isDirectory()) {
            continue;
          }
          const childReal = await fs.promises.realpath(childCandidate);
          const childRel = path.relative(realBrowseRoot, childReal);
          if (
            childRel === '..' ||
            childRel.startsWith(`..${path.sep}`) ||
            path.isAbsolute(childRel)
          ) {
            continue;
          }
          assertAllowedMediaDirectoryPath(childReal);
          const normalizedChildRel = childRel.split(path.sep).join('/');
          directories.push({
            name: entry.name,
            fullPath: childReal,
            relativePath: normalizedChildRel,
            audioFileCount: await countAudioFilesRecursiveAsync(
              childReal,
              2,
              1000,
            ),
          });
        } catch {
          // Skip unreadable or broken symlink entries
        }
      }

      directories.sort((a, b) => a.name.localeCompare(b.name));

      return reply.status(200).send({
        rootId,
        mediaRoot: realBrowseRoot,
        currentPath: realTarget,
        relativePath,
        parentRelativePath,
        audioFileCount: await countAudioFilesRecursiveAsync(
          realTarget,
          5,
          10000,
        ),
        directories,
      });
    },
  );

  // Admin: Library Management & Scan Control
  app.get(
    '/api/v1/admin/libraries',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const libraries = repos.libraries.listLibraries();
      return reply.status(200).send({ libraries });
    },
  );

  app.post(
    '/api/v1/admin/libraries',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateLibraryRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const rawRoot = parsed.data.rootPath.trim();
      if (rawRoot.includes('\0') || rawRoot.split(/[\\/]+/).includes('..')) {
        throw new ForbiddenError('Dieser Ordnerpfad ist ungültig.');
      }

      const candidateRoot = path.isAbsolute(rawRoot)
        ? path.resolve(rawRoot)
        : path.resolve(config.MEDIA_ROOT, rawRoot);

      assertAllowedMediaDirectoryPath(rawRoot);
      assertAllowedMediaDirectoryPath(candidateRoot);
      const resolvedRoot = canonicalizeLibraryTarget(candidateRoot);
      assertAllowedMediaDirectoryPath(resolvedRoot);

      const absMediaRoot = path.resolve(config.MEDIA_ROOT);
      if (!fs.existsSync(absMediaRoot)) {
        try {
          fs.mkdirSync(absMediaRoot, { recursive: true });
        } catch {
          // Ignore mkdir failure when MEDIA_ROOT parent is read-only
        }
      }

      if (fs.existsSync(resolvedRoot)) {
        const stat = fs.statSync(resolvedRoot);
        if (!stat.isDirectory()) {
          throw new ValidationError('Das ist kein Ordner.');
        }
        const access = await checkDirectoryAccessAsync(resolvedRoot);
        if (!access.readable) {
          throw new ForbiddenError(
            `Sonora darf ${resolvedRoot} nicht lesen. Prüfe die Rechte (PUID und PGID).`,
          );
        }
      }

      const existingLibraries = repos.libraries.listLibraries();
      const existingByPath = existingLibraries.find(
        (lib) => lib.rootPath === resolvedRoot,
      );
      if (existingByPath) {
        const library =
          parsed.data.isEnabled !== undefined &&
          existingByPath.isEnabled !== parsed.data.isEnabled
            ? repos.libraries.updateLibrary(existingByPath.id, {
                isEnabled: parsed.data.isEnabled,
              })
            : existingByPath;
        cachedFsRoots = null;
        librarySync?.refresh();
        if (parsed.data.autoScan === true && library.isEnabled) {
          void triggerLibraryScanPipeline({
            libraryId: library.id,
            triggeredByUserId: authCtx.user.id,
            repos,
            scanManager,
            enrichmentManager,
            analysisManager,
            logger: request.log,
          }).catch((err: unknown) => {
            request.log.warn(
              { err, libraryId: library.id },
              'Auto-scan after library registration failed',
            );
          });
        }
        return reply.status(201).send({ library });
      }

      let uniqueName = parsed.data.name.trim();
      if (existingLibraries.some((lib) => lib.name === uniqueName)) {
        uniqueName = `${uniqueName} (${path.basename(resolvedRoot) || 'Root'})`;
      }

      const library = repos.libraries.createLibrary({
        name: uniqueName,
        rootPath: resolvedRoot,
        isEnabled: parsed.data.isEnabled,
      });

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.library_created',
        targetType: 'library',
        targetId: library.id,
        ipAddress: request.ip,
        metadata: { name: library.name, rootPath: library.rootPath },
      });

      cachedFsRoots = null;
      librarySync?.refresh();

      if (parsed.data.autoScan === true && library.isEnabled) {
        void triggerLibraryScanPipeline({
          libraryId: library.id,
          triggeredByUserId: authCtx.user.id,
          repos,
          scanManager,
          enrichmentManager,
          analysisManager,
          logger: request.log,
        }).catch((err: unknown) => {
          request.log.warn(
            { err, libraryId: library.id },
            'Auto-scan after library creation failed',
          );
        });
      }

      return reply.status(201).send({ library });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/libraries/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateLibraryRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const updated = repos.libraries.updateLibrary(request.params.id, {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.isEnabled !== undefined
          ? { isEnabled: parsed.data.isEnabled }
          : {}),
      });

      cachedFsRoots = null;
      librarySync?.refresh();

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.library_updated',
        targetType: 'library',
        targetId: updated.id,
        ipAddress: request.ip,
        metadata: { name: updated.name, isEnabled: updated.isEnabled },
      });

      return reply.status(200).send({ library: updated });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/libraries/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const removed = repos.libraries.deleteLibrary(request.params.id);

      cachedFsRoots = null;
      librarySync?.refresh();

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.library_deleted',
        targetType: 'library',
        targetId: removed.id,
        ipAddress: request.ip,
        metadata: { name: removed.name, rootPath: removed.rootPath },
      });

      return reply.status(200).send({ deleted: true, library: removed });
    },
  );

  const TriggerScanBodySchema = z.object({
    waitForCompletion: z.boolean().optional().default(false),
    forceRescan: z.boolean().optional().default(false),
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/libraries/:id/scan',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const library = repos.libraries.getLibraryById(request.params.id);
      const parsed = TriggerScanBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('Diese Angaben zum Einlesen sind ungültig.');
      }

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.scan_triggered',
        targetType: 'library',
        targetId: library.id,
        ipAddress: request.ip,
        metadata: {
          libraryName: library.name,
          forceRescan: parsed.data.forceRescan,
        },
      });

      const scanPromise = triggerLibraryScanPipeline({
        libraryId: library.id,
        triggeredByUserId: authCtx.user.id,
        forceRescan: parsed.data.forceRescan,
        waitForCompletion: parsed.data.waitForCompletion,
        repos,
        scanManager,
        enrichmentManager,
        analysisManager,
        logger: request.log,
      });
      if (parsed.data.waitForCompletion) {
        const completedRun = await scanPromise;
        return reply.status(200).send({ scanRun: completedRun });
      }

      return reply.status(202).send({
        status: 'started',
        libraryId: library.id,
        progress: scanManager.getProgress(library.id),
      });
    },
  );

  app.get(
    '/api/v1/admin/scans',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const scanRuns = repos.scanRuns.listRecent(50);
      const libraries = repos.libraries.listLibraries();
      const activeProgress: Record<string, ScanProgressSnapshot> = {};
      for (const lib of libraries) {
        const snap = scanManager.getProgress(lib.id);
        if (snap) {
          activeProgress[lib.id] = snap;
        }
      }

      return reply.status(200).send({
        scanRuns,
        activeProgress,
        syncStatus: librarySync?.getStatus() ?? null,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/scans/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const scanRun = repos.scanRuns.getById(request.params.id);
      return reply.status(200).send({ scanRun });
    },
  );

  const isSecretSettingKey = (key: string): boolean => {
    const lower = key.toLowerCase();
    return (
      lower === 'ai.api_key' ||
      lower.startsWith('security.') ||
      lower.endsWith('.api_key') ||
      lower.endsWith('.apikey') ||
      lower.endsWith('.token') ||
      lower.endsWith('.secret') ||
      lower.endsWith('.password')
    );
  };

  const redactSetting = (setting: Setting): Setting => {
    if (!isSecretSettingKey(setting.key)) {
      return setting;
    }
    const hasSecretValue =
      typeof setting.value === 'string'
        ? setting.value.trim().length > 0
        : setting.value !== null && setting.value !== undefined;
    if (hasSecretValue) {
      return { ...setting, value: '[REDACTED]' };
    }
    return setting;
  };

  // Admin: Settings
  app.get(
    '/api/v1/admin/settings',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const settings = repos.settings.listSettings().map(redactSetting);
      return reply.status(200).send({ settings });
    },
  );

  const PutSettingBodySchema = z.object({
    value: z.unknown(),
  });

  app.put<{ Params: { key: string } }>(
    '/api/v1/admin/settings/:key',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const key = request.params.key.trim();
      if (!key || key === 'setup.locked' || key === LAN_HTTPS_SETTING_KEY) {
        throw new ValidationError(
          `Die Einstellung „${key}“ lässt sich hier nicht ändern.`,
        );
      }

      const parsed = PutSettingBodySchema.safeParse(request.body ?? {});
      if (!parsed.success || parsed.data.value === undefined) {
        throw new ValidationError('Es fehlt der neue Wert.');
      }

      if (isSecretSettingKey(key) && parsed.data.value === '[REDACTED]') {
        try {
          const existingSetting = repos.settings.getSetting(key);
          return reply
            .status(200)
            .send({ setting: redactSetting(existingSetting) });
        } catch {
          // If setting doesn't exist yet, store empty string rather than placeholder
        }
      }

      let nextValue: unknown =
        isSecretSettingKey(key) && parsed.data.value === '[REDACTED]'
          ? ''
          : parsed.data.value;

      if (key === 'scan.schedule_interval_minutes') {
        nextValue = validatePositiveIntSetting(
          nextValue,
          0,
          10_080,
          'scan.schedule_interval_minutes',
        );
      } else if (
        key === 'scan.watcher_enabled' ||
        key === 'analysis.enabled' ||
        key === 'metadata.lookup_enabled' ||
        key === 'metadata.prefer_embedded_art'
      ) {
        if (typeof nextValue === 'boolean') {
          // keep boolean
        } else if (nextValue === 'true' || nextValue === 'false') {
          nextValue = nextValue === 'true';
        } else {
          throw new ValidationError(
            `Die Einstellung „${key}“ kennt nur an oder aus.`,
          );
        }
      }

      const setting = repos.settings.setSetting(
        key,
        nextValue,
        authCtx.user.id,
      );

      if (key === 'analysis.enabled') {
        analysisManager.setEnabled(Boolean(nextValue));
      } else if (
        key === 'scan.watcher_enabled' ||
        key === 'scan.schedule_interval_minutes'
      ) {
        librarySync?.refresh();
      } else if (key === 'metadata.lookup_enabled' && nextValue === true) {
        repos.catalog.requeueTracksMissingCovers();
        repos.catalog.requeueArtistsMissingImages();
        enrichmentManager?.start();
      }

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.setting_updated',
        targetType: 'setting',
        targetId: key,
        ipAddress: request.ip,
      });

      return reply.status(200).send({ setting: redactSetting(setting) });
    },
  );

  // Admin: Background Audio Feature Analysis Control
  app.get(
    '/api/v1/admin/analysis/status',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      return reply.status(200).send({ status: analysisManager.getStatus() });
    },
  );

  const StartAnalysisBodySchema = z.object({
    waitForCompletion: z.boolean().optional().default(false),
    throttleMs: z.number().int().min(0).max(60000).optional(),
  });

  app.post(
    '/api/v1/admin/analysis/start',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = StartAnalysisBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Angaben zur Klanganalyse sind ungültig.',
        );
      }

      if (parsed.data.throttleMs !== undefined) {
        analysisManager.setThrottleMs(parsed.data.throttleMs);
      }

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.analysis_started',
        targetType: 'analysis',
        targetId: 'background_analyzer',
        ipAddress: request.ip,
      });

      const runPromise = analysisManager.start({ forceWhenDisabled: true });
      if (parsed.data.waitForCompletion) {
        const processedCount = await runPromise;
        return reply.status(200).send({
          processedCount,
          status: analysisManager.getStatus(),
        });
      }

      return reply.status(202).send({
        status: analysisManager.getStatus(),
      });
    },
  );

  app.post(
    '/api/v1/admin/analysis/pause',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      analysisManager.pause();

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.analysis_paused',
        targetType: 'analysis',
        targetId: 'background_analyzer',
        ipAddress: request.ip,
      });

      return reply.status(200).send({
        status: analysisManager.getStatus(),
      });
    },
  );

  // Admin: Background Phase-2 Metadata & Cover Enrichment Status
  app.get(
    '/api/v1/admin/enrichment/status',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      return reply
        .status(200)
        .send(
          enrichmentManager?.getStatus() ?? repos.catalog.getEnrichmentStats(),
        );
    },
  );

  const RunEnrichmentBodySchema = z.object({
    libraryId: z.string().min(1).optional(),
    missingCoversOnly: z.boolean().optional().default(true),
    localOnly: z.boolean().optional().default(false),
    retag: z.boolean().optional().default(false),
    waitForCompletion: z.boolean().optional().default(false),
  });

  app.post(
    '/api/v1/admin/enrichment/run',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = RunEnrichmentBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('Diese Angaben zur Ergänzung sind ungültig.');
      }

      if (parsed.data.libraryId) {
        repos.libraries.getLibraryById(parsed.data.libraryId);
      }

      if (parsed.data.retag && enrichmentManager) {
        const requeuedCount = enrichmentManager.retag(parsed.data.libraryId);
        repos.auditLog.append({
          actorUserId: authCtx.user.id,
          action: 'admin.retag_started',
          targetType: parsed.data.libraryId ? 'library' : 'enrichment',
          targetId: parsed.data.libraryId ?? 'all',
          ipAddress: request.ip,
          metadata: { requeuedCount },
        });
        return reply.status(202).send({
          requeuedCount,
          requeuedArtistCount: 0,
          localOnly: false,
          status: enrichmentManager.getStatus(),
        });
      }

      const libraryFilter = parsed.data.libraryId
        ? { libraryId: parsed.data.libraryId }
        : undefined;
      const requeuedCount = parsed.data.missingCoversOnly
        ? repos.catalog.requeueTracksMissingCovers(libraryFilter)
        : repos.catalog.requeueTracksForLocalMetadata(libraryFilter);
      const requeuedArtistCount = parsed.data.localOnly
        ? 0
        : repos.catalog.requeueArtistsMissingImages();

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.enrichment_started',
        targetType: parsed.data.libraryId ? 'library' : 'enrichment',
        targetId: parsed.data.libraryId ?? 'all',
        ipAddress: request.ip,
        metadata: {
          requeuedCount,
          requeuedArtistCount,
          missingCoversOnly: parsed.data.missingCoversOnly,
          localOnly: parsed.data.localOnly,
        },
      });

      enrichmentManager?.start(parsed.data.libraryId, {
        localOnly: parsed.data.localOnly,
        purpose: parsed.data.localOnly ? 'tags' : 'covers',
      });
      if (parsed.data.waitForCompletion && enrichmentManager) {
        await enrichmentManager.waitForIdle();
        return reply.status(200).send({
          requeuedCount,
          requeuedArtistCount,
          localOnly: parsed.data.localOnly,
          status: enrichmentManager.getStatus(),
        });
      }

      return reply.status(202).send({
        requeuedCount,
        requeuedArtistCount,
        localOnly: parsed.data.localOnly,
        status:
          enrichmentManager?.getStatus() ?? repos.catalog.getEnrichmentStats(),
      });
    },
  );

  // Admin: SSRF-Protected Outbound Webhooks
  app.get(
    '/api/v1/admin/webhooks',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const webhooks = repos.webhooks.listAll();
      return reply.status(200).send({ webhooks });
    },
  );

  app.post(
    '/api/v1/admin/webhooks',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateWebhookRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const safeUrl = await webhookDispatcher.validateTargetUrl(
        parsed.data.url,
      );
      const webhook = repos.webhooks.create({
        name: parsed.data.name,
        url: safeUrl,
        secret: parsed.data.secret ?? null,
        events: parsed.data.events,
        isEnabled: parsed.data.isEnabled,
        createdByUserId: authCtx.user.id,
      });

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.webhook_created',
        targetType: 'webhook',
        targetId: webhook.id,
        ipAddress: request.ip,
        metadata: { name: webhook.name, events: webhook.events },
      });

      return reply.status(201).send({ webhook });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/webhooks/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateWebhookRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const safeUrl =
        parsed.data.url !== undefined
          ? await webhookDispatcher.validateTargetUrl(parsed.data.url)
          : undefined;

      const webhook = repos.webhooks.update(request.params.id, {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(safeUrl !== undefined ? { url: safeUrl } : {}),
        ...(parsed.data.secret !== undefined
          ? { secret: parsed.data.secret }
          : {}),
        ...(parsed.data.events !== undefined
          ? { events: parsed.data.events }
          : {}),
        ...(parsed.data.isEnabled !== undefined
          ? { isEnabled: parsed.data.isEnabled }
          : {}),
      });

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.webhook_updated',
        targetType: 'webhook',
        targetId: webhook.id,
        ipAddress: request.ip,
        metadata: {
          name: webhook.name,
          isEnabled: webhook.isEnabled,
          events: webhook.events,
        },
      });

      return reply.status(200).send({ webhook });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/webhooks/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      repos.webhooks.delete(request.params.id);

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.webhook_deleted',
        targetType: 'webhook',
        targetId: request.params.id,
        ipAddress: request.ip,
      });

      return reply.status(200).send({ deleted: true, status: 'deleted' });
    },
  );

  // Admin: DLNA / UPnP MediaServer Status & Live Settings
  app.get(
    '/api/v1/admin/dlna/status',
    { preHandler: requireAdmin },
    async (request, reply) => {
      if (!dlnaController) {
        throw new NotFoundError(
          'Die Freigabe fürs Heimnetz läuft gerade nicht.',
        );
      }
      const rawHost = request.headers.host;
      const origin =
        typeof rawHost === 'string' &&
        rawHost.length > 0 &&
        /^[a-zA-Z0-9._:\-[\]]+$/.test(rawHost)
          ? `${request.protocol}://${rawHost}`
          : undefined;
      return reply.status(200).send(dlnaController.getStatus(origin));
    },
  );

  app.put(
    '/api/v1/admin/dlna/settings',
    { preHandler: requireAdmin },
    async (request, reply) => {
      if (!dlnaController) {
        throw new NotFoundError(
          'Die Freigabe fürs Heimnetz läuft gerade nicht.',
        );
      }
      const authCtx = authenticateRequest(request);
      const parsed = UpdateDlnaSettingsRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const updated = await dlnaController.updateSettings(
        parsed.data,
        authCtx.user.id,
      );

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.dlna_settings_updated',
        targetType: 'dlna',
        targetId: updated.udn,
        ipAddress: request.ip,
        metadata: {
          enabled: updated.enabled,
          lanOnly: updated.lanOnly,
          friendlyName: updated.friendlyName,
          advertiseHost: updated.advertiseHost,
        },
      });

      const rawHost = request.headers.host;
      const origin =
        typeof rawHost === 'string' &&
        rawHost.length > 0 &&
        /^[a-zA-Z0-9._:\-[\]]+$/.test(rawHost)
          ? `${request.protocol}://${rawHost}`
          : undefined;
      return reply.status(200).send(dlnaController.getStatus(origin));
    },
  );
}
