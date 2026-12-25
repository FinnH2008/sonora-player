import {
  type AdminAiResponse,
  GenerateAiPlaylistRequestSchema,
  type Playlist,
  RemoveAiModelRequestSchema,
  type SmartPlaylist,
  type Track,
  type UpdateAdminAiRequest,
  UpdateAdminAiRequestSchema,
  ValidationError,
} from '@sonora/core';
import type { FastifyRequest } from 'fastify';
import { createAiModelLoader } from '../ai-model-loader.js';
import {
  AI_RERANK_TIME_BUDGET_MS,
  aiCandidatePoolSize,
  getAiPlaylistsStatus,
  prepareAiModel,
  relaxedRankedQueries,
  rerankCandidatesWithLocalLlm,
  resolveAiLlmConfig,
  resolveEndpointUrl,
  translatePromptWithLocalLlm,
  varyArtists,
} from '../ai-playlists.js';
import {
  isSameModel,
  keepModelAwake,
  readAiEngine,
  removeModel,
} from '../ollama.js';
import { type ApiV1RouteContext, resolveAllowedLibraries } from './shared.js';

const SETTING_KEYS = {
  enabled: 'ai.enabled',
  baseUrl: 'ai.base_url',
  model: 'ai.model',
  timeoutMs: 'ai.timeout_ms',
  apiKey: 'ai.api_key',
  thoroughness: 'ai.thoroughness',
  keepAwake: 'ai.keep_awake',
} as const satisfies Record<keyof UpdateAdminAiRequest, string>;

/** Playlists aus Beschreibungen und die Einstellungen der lokalen KI. */
export function registerAiRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    ensureCatalogAnalyzedIfIdle,
  } = ctx;
  const closing = new AbortController();
  const loader = createAiModelLoader({
    onLoaded: (model) => {
      app.log.info({ model }, 'AI model downloaded');
      if (resolveAiLlmConfig(config, repos).keepAwake === 'always') {
        void applyKeepAwake();
      }
    },
    onProblem: (model, detail) => {
      app.log.warn({ model, detail }, 'AI model download failed');
    },
  });

  /** Geprüfte Adresse ohne den Pfad der Chat-Schnittstelle. */
  async function resolveBaseUrl(
    llmConfig = resolveAiLlmConfig(config, repos),
  ): Promise<string> {
    const endpointUrl = await resolveEndpointUrl(llmConfig, config);
    return endpointUrl.replace(/\/chat\/completions$/, '');
  }

  /** Jede Anfrage stellt Ollamas Uhr auf fünf Minuten zurück; das hier stellt sie richtig. */
  async function applyKeepAwake(): Promise<void> {
    const { enabled, keepAwake, model } = resolveAiLlmConfig(config, repos);
    if (!enabled || keepAwake === 'short') return;
    try {
      const baseUrl = await resolveBaseUrl();
      await keepModelAwake(baseUrl, model, keepAwake, closing.signal);
    } catch {
      // Unbrauchbare Adresse: Der nächste Wunsch erklärt es.
    }
  }

  let waking: Promise<void> | null = null;
  /** Lädt das Modell schon, während jemand noch tippt. */
  function wakeModel(): Promise<void> {
    const { enabled, keepAwake, model } = resolveAiLlmConfig(config, repos);
    if (!enabled) return Promise.resolve();
    waking ??= resolveBaseUrl()
      .then(async (baseUrl) => {
        if ((await loader.ensure(baseUrl, model)) !== 'ready') return;
        await keepModelAwake(baseUrl, model, keepAwake, closing.signal);
      })
      .catch(() => {
        // Unbrauchbare Adresse: Der Wunsch selbst erklärt es.
      })
      .finally(() => {
        waking = null;
      });
    return waking;
  }

  app.addHook('onListen', async () => {
    void prepareAiModel({ config, repos, loader }).then(async () => {
      const { keepAwake } = resolveAiLlmConfig(config, repos);
      if (keepAwake === 'always' && !loader.getDownload()) {
        await applyKeepAwake();
      }
    });
  });
  app.addHook('onClose', async () => {
    loader.close();
    closing.abort();
  });

  app.get(
    '/api/v1/ai-playlists/status',
    { preHandler: requireAuth },
    async (_request, reply) => {
      const status = getAiPlaylistsStatus(config, repos, loader);
      return reply.status(200).send(status);
    },
  );

  app.post(
    '/api/v1/ai-playlists/wake',
    { preHandler: requireAuth },
    async (_request, reply) => {
      void wakeModel();
      return reply.status(202).send({ status: 'ok' });
    },
  );

  app.post(
    '/api/v1/ai-playlists/generate',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = GenerateAiPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      // Von einer langsamen Platte dauert das Laden; die Wartezeit der KI soll
      // erst danach beginnen.
      await wakeModel();
      const startedAt = Date.now();
      const { translation: rawTranslation, promptInjectionFiltered } =
        await translatePromptWithLocalLlm({
          prompt: parsed.data.prompt,
          limit: parsed.data.limit,
          libraryIds: allowedLibraryIds,
          config,
          repos,
          loader,
        });
      const { thoroughness } = resolveAiLlmConfig(config, repos);
      const mayRerank =
        thoroughness === 'thorough' ||
        (thoroughness === 'auto' &&
          Date.now() - startedAt < AI_RERANK_TIME_BUDGET_MS);

      // Step 1: the database builds a larger shortlist from the translated filters.
      const poolSize = aiCandidatePoolSize(parsed.data.limit);
      const withinAllowedLibraries = (list: Track[]): Track[] =>
        allowedLibraryIds === null
          ? list
          : list.filter((t) => allowedLibraryIds.includes(t.libraryId));
      let translation = rawTranslation;
      let candidates = withinAllowedLibraries(
        translation.strategy.kind === 'smart_rules'
          ? repos.smartPlaylists.evaluateRules(authCtx.user.id, {
              ...translation.strategy.rules,
              limit: poolSize,
            })
          : repos.aiPlaylists.evaluateRankedQuery(authCtx.user.id, {
              ...translation.strategy.query,
              limit: poolSize,
            }),
      );
      if (
        translation.strategy.kind === 'ranked_query' &&
        candidates.length < Math.ceil(parsed.data.limit / 2)
      ) {
        // Drop hard filters the model may have set without being asked.
        for (const relaxed of relaxedRankedQueries(
          translation.strategy.query,
        )) {
          const more = withinAllowedLibraries(
            repos.aiPlaylists.evaluateRankedQuery(authCtx.user.id, {
              ...relaxed,
              limit: poolSize,
            }),
          );
          if (more.length > candidates.length) {
            candidates = more;
            translation = {
              ...translation,
              strategy: { kind: 'ranked_query', query: relaxed },
            };
          }
          if (candidates.length >= Math.ceil(parsed.data.limit / 2)) break;
        }
      }

      // Step 2: the LLM picks and orders the best matches from that shortlist.
      // A saved smart playlist keeps its live rules, so its preview stays rule-ordered.
      const keepRuleOrder =
        translation.strategy.kind === 'smart_rules' &&
        parsed.data.saveAs === 'smart_playlist';
      const reranked =
        !keepRuleOrder && mayRerank && candidates.length > parsed.data.limit
          ? await rerankCandidatesWithLocalLlm({
              prompt: parsed.data.prompt,
              candidates,
              limit: parsed.data.limit,
              config,
              repos,
              loader,
              onFailure: (reason) => {
                request.log.warn(
                  { reason },
                  'AI playlist re-ranking skipped; keeping database order',
                );
              },
            })
          : null;
      void applyKeepAwake();
      const wantsMix =
        translation.strategy.kind === 'ranked_query' &&
        translation.strategy.query.artistNames.length === 0 &&
        translation.strategy.query.sortBy !== 'play_count_desc';
      const tracks =
        reranked ??
        (wantsMix
          ? varyArtists(candidates, parsed.data.limit)
          : candidates.slice(0, parsed.data.limit));

      let savedPlaylist: Playlist | null = null;
      let savedSmartPlaylist: SmartPlaylist | null = null;

      if (parsed.data.saveAs === 'smart_playlist') {
        if (translation.strategy.kind === 'smart_rules') {
          savedSmartPlaylist = repos.smartPlaylists.createSmartPlaylist({
            ownerUserId: authCtx.user.id,
            name: translation.name,
            description: translation.explanation,
            isPublic: parsed.data.isPublic,
            rules: translation.strategy.rules,
          });
        } else {
          // Convert ranked_query into a standard playlist if user asked to save
          savedPlaylist = repos.playlists.createPlaylist({
            ownerUserId: authCtx.user.id,
            name: translation.name,
            description: translation.explanation,
            isPublic: parsed.data.isPublic,
          });
          if (tracks.length > 0) {
            repos.playlists.addTracksBatch(
              savedPlaylist.id,
              tracks.map((track) => track.id),
            );
          }
        }
      } else if (parsed.data.saveAs === 'playlist') {
        savedPlaylist = repos.playlists.createPlaylist({
          ownerUserId: authCtx.user.id,
          name: translation.name,
          description: translation.explanation,
          isPublic: parsed.data.isPublic,
        });
        if (tracks.length > 0) {
          repos.playlists.addTracksBatch(
            savedPlaylist.id,
            tracks.map((track) => track.id),
          );
        }
      }

      return reply.status(200).send({
        translation,
        tracks,
        savedPlaylist,
        savedSmartPlaylist,
        promptInjectionFiltered,
        reranked: reranked !== null,
      });
    },
  );

  async function describeAi(): Promise<AdminAiResponse> {
    const { apiKey, ...llmConfig } = resolveAiLlmConfig(config, repos);
    const state = await resolveBaseUrl()
      .then((baseUrl) => readAiEngine(baseUrl, apiKey))
      .catch(() => null);
    const download = llmConfig.enabled ? loader.getDownload() : null;
    return {
      ...llmConfig,
      hasApiKey: apiKey.length > 0,
      engine: state?.engine ?? { kind: 'unreachable', version: null },
      models: state?.models ?? [],
      awake:
        state?.running.some((name) => isSameModel(name, llmConfig.model)) ??
        false,
      download: download ? { percent: download.percent } : null,
      problem: llmConfig.enabled ? loader.getProblem() : null,
    };
  }

  function audit(request: FastifyRequest, action: string, targetId: string) {
    repos.auditLog.append({
      actorUserId: authenticateRequest(request).user.id,
      action,
      targetType: 'setting',
      targetId,
      ipAddress: request.ip,
    });
  }

  app.get(
    '/api/v1/admin/ai',
    { preHandler: requireAdmin },
    async (_request, reply) => reply.status(200).send(await describeAi()),
  );

  app.patch(
    '/api/v1/admin/ai',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = UpdateAdminAiRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Einstellung der KI ist ungültig. Prüfe die Eingabe.',
        );
      }
      const before = resolveAiLlmConfig(config, repos);
      if (parsed.data.baseUrl !== undefined) {
        await resolveBaseUrl({
          ...before,
          baseUrl: parsed.data.baseUrl.replace(/\/+$/, ''),
        });
      }
      const { id: userId } = authenticateRequest(request).user;
      for (const [name, key] of Object.entries(SETTING_KEYS)) {
        const value = parsed.data[name as keyof UpdateAdminAiRequest];
        if (value === undefined) continue;
        repos.settings.setSetting(key, value, userId);
        audit(request, 'admin.setting_updated', key);
      }

      const after = resolveAiLlmConfig(config, repos);
      const isReplaced =
        before.model !== after.model || before.baseUrl !== after.baseUrl;
      if (before.enabled && (!after.enabled || isReplaced)) {
        // Das alte Modell soll keinen Arbeitsspeicher mehr belegen.
        const oldBaseUrl = await resolveBaseUrl(before).catch(() => null);
        const state = oldBaseUrl ? await readAiEngine(oldBaseUrl, '') : null;
        if (
          oldBaseUrl &&
          state?.running.some((name) => isSameModel(name, before.model))
        ) {
          await keepModelAwake(
            oldBaseUrl,
            before.model,
            'release',
            closing.signal,
          );
        }
      }
      if (!after.enabled) {
        loader.stop();
      } else {
        const baseUrl = await resolveBaseUrl(after);
        const state = await loader.ensure(baseUrl, after.model);
        if (state === 'ready' && after.keepAwake === 'always') {
          // Laden dauert, darauf wartet die Oberfläche nicht.
          void applyKeepAwake();
        } else if (state === 'ready' && before.keepAwake !== after.keepAwake) {
          const { running } = await readAiEngine(baseUrl, '');
          if (running.some((name) => isSameModel(name, after.model))) {
            await keepModelAwake(
              baseUrl,
              after.model,
              after.keepAwake,
              closing.signal,
            );
          }
        }
      }
      return reply.status(200).send(await describeAi());
    },
  );

  app.post(
    '/api/v1/admin/ai/models/remove',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = RemoveAiModelRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) throw new ValidationError('Es fehlt das Modell.');
      const { model } = parsed.data;
      const { enabled, model: current } = resolveAiLlmConfig(config, repos);
      if (enabled && isSameModel(model, current)) {
        throw new ValidationError(
          'Dieses Modell ist gerade in Gebrauch. Wähle zuerst ein anderes.',
        );
      }
      await removeModel(await resolveBaseUrl(), model);
      audit(request, 'admin.ai_model_removed', model);
      return reply.status(200).send(await describeAi());
    },
  );
}
