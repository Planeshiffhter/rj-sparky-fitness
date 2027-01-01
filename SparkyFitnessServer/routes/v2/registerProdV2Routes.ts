import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import { admitFeature } from '../../core/prod/tenantAdmission.js';
import type { Express, Router } from 'express';

interface ProdV2RouteSpec {
  readonly moduleFile: string;
  readonly mountPaths: readonly string[];
}

const PROD_V2_ROUTE_SPECS: readonly ProdV2RouteSpec[] = [
  {
    moduleFile: 'f01NutritionLoggerRoutes.js',
    mountPaths: [
      '/api/v2/nutrition-logger',
      '/api/v2/rj_sparky_fitness/ai-macro-barcode-nutrition-logger',
    ],
  },
  {
    moduleFile: 'f02WorkoutPlannerRoutes.js',
    mountPaths: [
      '/api/v2/workout-planner',
      '/api/v2/rj_sparky_fitness/progressive-overload-workout-planner',
    ],
  },
  {
    moduleFile: 'f03WearableSyncRoutes.js',
    mountPaths: [
      '/api/v2/wearable-sync',
      '/api/v2/rj_sparky_fitness/apple-health-garmin-wearable-sync',
    ],
  },
  {
    moduleFile: 'f04BiometricReadinessRoutes.js',
    mountPaths: [
      '/api/v2/biometric-readiness',
      '/api/v2/rj_sparky_fitness/biometric-recovery-sleep-readiness',
    ],
  },
  {
    moduleFile: 'f05CoachPortalRoutes.js',
    mountPaths: [
      '/api/v2/coach-portals',
      '/api/v2/rj_sparky_fitness/coach-client-training-portals',
    ],
  },
  {
    moduleFile: 'f06HabitStreakRoutes.js',
    mountPaths: [
      '/api/v2/habit-streaks',
      '/api/v2/rj_sparky_fitness/habit-streaks-adaptive-coaching',
    ],
  },
  {
    moduleFile: 'f07OfflineWorkoutRoutes.js',
    mountPaths: [
      '/api/v2/offline-workouts',
      '/api/v2/rj_sparky_fitness/offline-first-mobile-workout-mode',
    ],
  },
  {
    moduleFile: 'f08ZkHealthVaultRoutes.js',
    mountPaths: [
      '/api/v2/zk-health-vault',
      '/api/v2/rj_sparky_fitness/zero-knowledge-private-health-vault',
    ],
  },
  {
    moduleFile: 'f09RebacTenantRoutes.js',
    mountPaths: [
      '/api/v2/rebac-isolation',
      '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation',
    ],
  },
  {
    moduleFile: 'f10AiRouterDlpRoutes.js',
    mountPaths: [
      '/api/v2/ai-router-dlp',
      '/api/v2/rj_sparky_fitness/r38-unified-ai-router-dlp-guardrails',
    ],
  },
  {
    moduleFile: 'f11TelemetrySloRoutes.js',
    mountPaths: [
      '/api/v2/telemetry-slo',
      '/api/v2/rj_sparky_fitness/r07-telemetry-error-usage-metering-hook',
    ],
  },
  {
    moduleFile: 'f12McpContractRoutes.js',
    mountPaths: [
      '/api/v2/mcp-contract',
      '/api/v2/rj_sparky_fitness/typed-mcp-server-tool-schema-contract',
    ],
  },
  {
    moduleFile: 'f13CloudEventsOutboxRoutes.js',
    mountPaths: [
      '/api/v2/cloudevents-outbox',
      '/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge',
    ],
  },
  {
    moduleFile: 'f14HybridSearchRoutes.js',
    mountPaths: [
      '/api/v2/hybrid-search',
      '/api/v2/rj_sparky_fitness/r24-hybrid-lexical-vector-search-adapter',
    ],
  },
  {
    moduleFile: 'f15CiQualityRoutes.js',
    mountPaths: [
      '/api/v2/ci-quality',
      '/api/v2/rj_sparky_fitness/automated-contract-load-regression-ci-suite',
    ],
  },
  {
    moduleFile: 'f16ApiKeyGrantsRoutes.js',
    mountPaths: [
      '/api/v2/sdk-grants',
      '/api/v2/rj_sparky_fitness/frozen-v1-0-openapi-grpc-typed-client-sdks',
    ],
  },
  {
    moduleFile: 'f17StoragePartitionRoutes.js',
    mountPaths: [
      '/api/v2/storage-partitions',
      '/api/v2/rj_sparky_fitness/postgres-object-store-partitioning-backup',
    ],
  },
  {
    moduleFile: 'f18E2eeAuditLedgerRoutes.js',
    mountPaths: [
      '/api/v2/e2ee-audit-ledger',
      '/api/v2/rj_sparky_fitness/r08-zero-knowledge-e2ee-sensitive-vault-mode',
    ],
  },
  {
    moduleFile: 'f19OnboardingImporterRoutes.js',
    mountPaths: [
      '/api/v2/onboarding-importer',
      '/api/v2/rj_sparky_fitness/zero-friction-importer-interactive-templates',
    ],
  },
  {
    moduleFile: 'f20BillingMeteringRoutes.js',
    mountPaths: [
      '/api/v2/billing-metering',
      '/api/v2/rj_sparky_fitness/stripe-usage-metering-self-serve-billing',
    ],
  },
  {
    moduleFile: 'f21EdgeCachingRoutes.js',
    mountPaths: [
      '/api/v2/prod/edge-caching',
      '/api/v2/rj_sparky_fitness/edge-caching-streaming-latency-optimization',
    ],
  },
  {
    moduleFile: 'f22CrdtCoeditingRoutes.js',
    mountPaths: [
      '/api/v2/prod/crdt-coediting',
      '/api/v2/rj_sparky_fitness/r11-crdt-multiplayer-co-editing-presence',
    ],
  },
  {
    moduleFile: 'f23EmbeddedAnalyticsRoutes.js',
    mountPaths: [
      '/api/v2/prod/embedded-analytics',
      '/api/v2/rj_sparky_fitness/r37-embedded-analytics-executive-dashboards',
    ],
  },
  {
    moduleFile: 'f24PdfReportExportRoutes.js',
    mountPaths: [
      '/api/v2/prod/pdf-report-export',
      '/api/v2/rj_sparky_fitness/r01-deterministic-pdf-branded-report-export',
    ],
  },
  {
    moduleFile: 'f25FeatureFlagsRoutes.js',
    mountPaths: [
      '/api/v2/prod/feature-flags',
      '/api/v2/rj_sparky_fitness/r16-feature-flags-controlled-rollout-sdk',
    ],
  },
  {
    moduleFile: 'f26EmailEdgeRoutes.js',
    mountPaths: [
      '/api/v2/prod/email-edge',
      '/api/v2/rj_sparky_fitness/r25-branded-email-edge-inbound-reply-pipe',
    ],
  },
  {
    moduleFile: 'f27EnterpriseScimRoutes.js',
    mountPaths: [
      '/api/v2/prod/enterprise-scim',
      '/api/v2/rj_sparky_fitness/sso-saml-oidc-scim-immutable-audit-log',
    ],
  },
  {
    moduleFile: 'f28LightragGraphRoutes.js',
    mountPaths: [
      '/api/v2/prod/lightrag-graph',
      '/api/v2/rj_sparky_fitness/r42-lightrag-multi-hop-context-enrichment',
    ],
  },
  {
    moduleFile: 'f29VoiceMultimodalRoutes.js',
    mountPaths: [
      '/api/v2/prod/voice-multimodal',
      '/api/v2/rj_sparky_fitness/r02-multilingual-tts-r10-voice-command-mode',
    ],
  },
  {
    moduleFile: 'f30NeuralOcrRoutes.js',
    mountPaths: [
      '/api/v2/prod/neural-ocr',
      '/api/v2/rj_sparky_fitness/r34-neural-ocr-r43-attachment-ingestion',
    ],
  },
  {
    moduleFile: 'f31SovereignDeployRoutes.js',
    mountPaths: [
      '/api/v2/prod/sovereign-deploy',
      '/api/v2/rj_sparky_fitness/air-gapped-sovereign-docker-helm-bundle',
    ],
  },
  {
    moduleFile: 'f32PluginRuntimeRoutes.js',
    mountPaths: [
      '/api/v2/prod/plugin-runtime',
      '/api/v2/rj_sparky_fitness/sandboxed-plugin-marketplace-hook-runtime',
    ],
  },
  {
    moduleFile: 'f33I18nComplianceRoutes.js',
    mountPaths: [
      '/api/v2/prod/i18n-compliance',
      '/api/v2/rj_sparky_fitness/full-i18n-rtl-regional-compliance-pack',
    ],
  },
  {
    moduleFile: 'f34PwaSyncRoutes.js',
    mountPaths: [
      '/api/v2/prod/pwa-sync',
      '/api/v2/rj_sparky_fitness/offline-first-responsive-pwa-push-alerts',
    ],
  },
  {
    moduleFile: 'f35AutonomousAgentRoutes.js',
    mountPaths: [
      '/api/v2/prod/autonomous-agent-v2',
      '/api/v2/rj_sparky_fitness/self-optimizing-autonomous-domain-agent-v2',
    ],
  },
  {
    moduleFile: 'f36MultiRegionRoutes.js',
    mountPaths: [
      '/api/v2/prod/multi-region',
      '/api/v2/rj_sparky_fitness/active-active-multi-region-geo-replication',
    ],
  },
  {
    moduleFile: 'f37FederationRoutes.js',
    mountPaths: [
      '/api/v2/prod/federation',
      '/api/v2/rj_sparky_fitness/cross-org-federated-sharing-data-marketplace',
    ],
  },
  {
    moduleFile: 'f38StandaloneWebRoutes.js',
    mountPaths: [
      '/api/v2/prod/standalone-web',
      '/api/v2/rj_sparky_fitness/standalone-web-application',
    ],
  },
  {
    moduleFile: 'f39StandaloneDesktopRoutes.js',
    mountPaths: [
      '/api/v2/prod/standalone-desktop',
      '/api/v2/rj_sparky_fitness/standalone-desktop-application',
    ],
  },
  {
    moduleFile: 'f40PlatformIntegrationRoutes.js',
    mountPaths: [
      '/api/v2/prod/platform-integration',
      '/api/v2/rj_sparky_fitness/final-platform-integration',
    ],
  },
  {
    moduleFile: 'f41KalmanTdeeRoutes.js',
    mountPaths: [
      '/api/v2/prod/kalman-tdee',
      '/api/v2/rj_sparky_fitness/kalman-adaptive-tdee-engine',
    ],
  },
  {
    moduleFile: 'f42WearableHubRoutes.js',
    mountPaths: [
      '/api/v2/prod/wearable-hub',
      '/api/v2/rj_sparky_fitness/unified-multi-wearable-telemetry-hub',
    ],
  },
  {
    moduleFile: 'f43ReadinessStrainRoutes.js',
    mountPaths: [
      '/api/v2/prod/readiness-strain',
      '/api/v2/rj_sparky_fitness/hardware-agnostic-readiness-strain-score',
    ],
  },
  {
    moduleFile: 'f44BarcodeLabelRoutes.js',
    mountPaths: [
      '/api/v2/prod/barcode-ocr',
      '/api/v2/rj_sparky_fitness/zero-paywall-instant-barcode-label-ocr',
    ],
  },
  {
    moduleFile: 'f45MultimodalMealRoutes.js',
    mountPaths: [
      '/api/v2/prod/multimodal-meal',
      '/api/v2/rj_sparky_fitness/multimodal-plate-photo-r10-voice-meal-log',
    ],
  },
  {
    moduleFile: 'f46GroceryMealRoutes.js',
    mountPaths: [
      '/api/v2/prod/grocery-meal-planner',
      '/api/v2/rj_sparky_fitness/smart-grocery-list-budget-meal-planner',
    ],
  },
  {
    moduleFile: 'f47HypertrophyDeloadRoutes.js',
    mountPaths: [
      '/api/v2/prod/hypertrophy-deload-coach',
      '/api/v2/rj_sparky_fitness/adaptive-hypertrophy-auto-deload-coach',
    ],
  },
  {
    moduleFile: 'f48EnduranceRaceRoutes.js',
    mountPaths: [
      '/api/v2/prod/endurance-ctl-atl',
      '/api/v2/rj_sparky_fitness/endurance-ctl-atl-race-predictor',
    ],
  },
  {
    moduleFile: 'f49TrainerCoachRoutes.js',
    mountPaths: [
      '/api/v2/prod/trainer-coach-portal',
      '/api/v2/rj_sparky_fitness/multi-tenant-personal-trainer-coach-portal',
    ],
  },
  {
    moduleFile: 'f50CorporateChallengeRoutes.js',
    mountPaths: [
      '/api/v2/prod/corporate-wellness-challenges',
      '/api/v2/rj_sparky_fitness/corporate-wellness-challenge-engine',
    ],
  },
  {
    moduleFile: 'f51HrWellnessRoiRoutes.js',
    mountPaths: [
      '/api/v2/prod/hr-wellness-roi',
      '/api/v2/rj_sparky_fitness/hr-wellness-roi-burnout-analytics',
    ],
  },
  {
    moduleFile: 'f52CycleSyncedRoutes.js',
    mountPaths: [
      '/api/v2/prod/cycle-synced-training',
      '/api/v2/rj_sparky_fitness/cycle-synced-training-hormonal-wellness',
    ],
  },
  {
    moduleFile: 'f53HealthspanRoutes.js',
    mountPaths: [
      '/api/v2/prod/healthspan-aging',
      '/api/v2/rj_sparky_fitness/healthspan-biological-pace-of-aging-score',
    ],
  },
  {
    moduleFile: 'f54FhirR4ExportRoutes.js',
    mountPaths: [
      '/api/v2/prod/fhir-r4-export',
      '/api/v2/rj_sparky_fitness/opt-in-hl7-fhir-r4-export-bridge-to-r39',
    ],
  },
  {
    moduleFile: 'f55OfflineSqliteRoutes.js',
    mountPaths: [
      '/api/v2/prod/offline-sqlite-sync',
      '/api/v2/rj_sparky_fitness/offline-first-pwa-local-sqlite-sync',
    ],
  },
  {
    moduleFile: 'f56CgmBiomarkerRoutes.js',
    mountPaths: [
      '/api/v2/prod/cgm-biomarker-overlay',
      '/api/v2/rj_sparky_fitness/cgm-blood-biomarker-wellness-overlay',
    ],
  },
  {
    moduleFile: 'f57VoiceGymRoutes.js',
    mountPaths: [
      '/api/v2/prod/voice-gym-coach',
      '/api/v2/rj_sparky_fitness/real-time-r02-r10-hands-free-voice-gym-coach',
    ],
  },
  {
    moduleFile: 'f58BarbellFormRoutes.js',
    mountPaths: [
      '/api/v2/prod/barbell-form-analyzer',
      '/api/v2/rj_sparky_fitness/computer-vision-barbell-form-analyzer',
    ],
  },
  {
    moduleFile: 'f59CbtHabitRoutes.js',
    mountPaths: [
      '/api/v2/prod/cbt-habit-coach',
      '/api/v2/rj_sparky_fitness/behavioral-cbt-habit-loop-micro-coach',
    ],
  },
  {
    moduleFile: 'f60FamilyPodRoutes.js',
    mountPaths: [
      '/api/v2/prod/family-accountability-pods',
      '/api/v2/rj_sparky_fitness/family-accountability-pod-plans',
    ],
  },
  {
    moduleFile: 'f61ClientProgressPdfRoutes.js',
    mountPaths: [
      '/api/v2/prod/client-progress-pdf-packs',
      '/api/v2/rj_sparky_fitness/automated-branded-client-progress-pdf-packs',
    ],
  },
  {
    moduleFile: 'f62HrisSsoRoutes.js',
    mountPaths: [
      '/api/v2/prod/hris-sso-provisioning',
      '/api/v2/rj_sparky_fitness/hris-sso-auto-provisioning-workday-okta',
    ],
  },
  {
    moduleFile: 'f63WellnessStipendRoutes.js',
    mountPaths: [
      '/api/v2/prod/wellness-stipend-marketplace',
      '/api/v2/rj_sparky_fitness/wellness-stipend-incentive-marketplace',
    ],
  },
  {
    moduleFile: 'f64PtWebrtcRoutes.js',
    mountPaths: [
      '/api/v2/prod/pt-webrtc-checkins',
      '/api/v2/rj_sparky_fitness/live-video-pt-check-ins-via-r27-webrtc',
    ],
  },
  {
    moduleFile: 'f65CircadianSleepRoutes.js',
    mountPaths: [
      '/api/v2/prod/sleep-circadian-optimizer',
      '/api/v2/rj_sparky_fitness/sleep-debt-circadian-jet-lag-optimizer',
    ],
  },
  {
    moduleFile: 'f66FitWrappedReelRoutes.js',
    mountPaths: [
      '/api/v2/prod/fit-wrapped-reels',
      '/api/v2/rj_sparky_fitness/r09-automated-monthly-fit-wrapped-reels',
    ],
  },
  {
    moduleFile: 'f67RegionalCuisineRoutes.js',
    mountPaths: [
      '/api/v2/prod/regional-cuisine-graph',
      '/api/v2/rj_sparky_fitness/regional-cuisine-street-food-nutrition-graph',
    ],
  },
  {
    moduleFile: 'f68MenuMacroRoutes.js',
    mountPaths: [
      '/api/v2/prod/restaurant-menu-macro',
      '/api/v2/rj_sparky_fitness/restaurant-menu-photo-macro-recommender',
    ],
  },
  {
    moduleFile: 'f69Glp1ProteinGuardRoutes.js',
    mountPaths: [
      '/api/v2/prod/glp1-protein-guard',
      '/api/v2/rj_sparky_fitness/glp-1-muscle-preservation-protein-guard',
    ],
  },
  {
    moduleFile: 'f70InjurySubstitutionRoutes.js',
    mountPaths: [
      '/api/v2/prod/injury-workout-substitution',
      '/api/v2/rj_sparky_fitness/injury-aware-workout-auto-substitution',
    ],
  },
  {
    moduleFile: 'f71SovereignPackRoutes.js',
    mountPaths: [
      '/api/v2/prod/sovereign-docker-helm',
      '/api/v2/rj_sparky_fitness/self-hosted-docker-helm-sovereign-pack',
    ],
  },
  {
    moduleFile: 'f72RetentionExperimentRoutes.js',
    mountPaths: [
      '/api/v2/prod/retention-experiment-lab',
      '/api/v2/rj_sparky_fitness/r16-behavioral-retention-experiment-lab',
    ],
  },
  {
    moduleFile: 'f73CoachMarketplaceRoutes.js',
    mountPaths: [
      '/api/v2/prod/coach-marketplace-store',
      '/api/v2/rj_sparky_fitness/coach-marketplace-verified-program-store',
    ],
  },
  {
    moduleFile: 'f74WellnessMcpRoutes.js',
    mountPaths: [
      '/api/v2/prod/personal-wellness-mcp',
      '/api/v2/rj_sparky_fitness/mcp-server-for-personal-wellness-agents',
    ],
  },
  {
    moduleFile: 'f75HydrationSweatRoutes.js',
    mountPaths: [
      '/api/v2/prod/hydration-sweat-modeler',
      '/api/v2/rj_sparky_fitness/hydration-electrolytes-sweat-rate-modeler',
    ],
  },
  {
    moduleFile: 'f76WhiteLabelGymRoutes.js',
    mountPaths: [
      '/api/v2/prod/whitelabel-gym-studio',
      '/api/v2/rj_sparky_fitness/multi-brand-white-label-gym-studio-app',
    ],
  },
  {
    moduleFile: 'f77PopulationBenchmarkRoutes.js',
    mountPaths: [
      '/api/v2/prod/population-wellness-benchmark',
      '/api/v2/rj_sparky_fitness/anonymized-population-wellness-benchmark-api',
    ],
  },
  {
    moduleFile: 'f78ErgonomicMicrobreakRoutes.js',
    mountPaths: [
      '/api/v2/prod/ergonomic-micro-breaks',
      '/api/v2/rj_sparky_fitness/adaptive-ergonomic-desk-worker-micro-breaks',
    ],
  },
  {
    moduleFile: 'f79OpenWeightEconomicsRoutes.js',
    mountPaths: [
      '/api/v2/prod/openweight-ai-economics',
      '/api/v2/rj_sparky_fitness/open-weight-ai-model-research-unit-economics',
    ],
  },
  {
    moduleFile: 'f80AutonomousNlExecRoutes.js',
    mountPaths: [
      '/api/v2/prod/autonomous-nl-execution',
      '/api/v2/rj_sparky_fitness/autonomous-natural-language-ai-execution',
    ],
  },
];

function resolveRouterFromModule(mod: Record<string, unknown>): Router | null {
  if (typeof mod.default === 'function') {
    return mod.default as Router;
  }
  for (const [key, value] of Object.entries(mod)) {
    if (
      key.startsWith('createF') &&
      key.endsWith('Router') &&
      typeof value === 'function'
    ) {
      return (value as () => Router)();
    }
  }
  return null;
}

/**
 * Dynamically discovers and mounts any installed R14-F01..R14-F80 v2 route modules
 * so isolated single-feature PR branches compile and run cleanly with zero file
 * conflicts in SparkyFitnessServer.ts.
 */
export async function registerProdV2Routes(app: Express): Promise<number> {
  const routesDir = path.dirname(fileURLToPath(import.meta.url));
  const features: string[] = [];
  const standalone: string[] = [];
  app.get(
    '/api/v2/fitness-workbenches',
    createProdAuthGuard({ requiredRoles: ['viewer'], feature: 'f05' }),
    (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        res.sendStatus(401);
        return;
      }
      const delegated = principal.actorId !== principal.tenantId;
      // A switched profile reaches only the coach portal via its live grant.
      const visible = delegated
        ? features.filter((id) => id === 'f05')
        : features;
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        features: visible,
        standalone: standalone.filter((id) => visible.includes(id)),
      });
    }
  );

  for (const spec of PROD_V2_ROUTE_SPECS) {
    const jsPath = path.join(routesDir, spec.moduleFile);
    const tsPath = jsPath.replace(/\.js$/, '.ts');
    if (!fs.existsSync(jsPath) && !fs.existsSync(tsPath)) {
      continue;
    }
    const url = pathToFileURL(fs.existsSync(jsPath) ? jsPath : tsPath);
    const loaded = (await import(url.href)) as Record<string, unknown>;
    const router = resolveRouterFromModule(loaded);
    if (!router) {
      throw new Error(`No router exported by ${spec.moduleFile}`);
    }
    const feature = spec.moduleFile.slice(0, 3);
    const authorize = createProdAuthGuard({
      feature,
      requiredRoles: ['viewer'],
    });
    const admit = admitFeature(feature);
    for (const mountPath of spec.mountPaths) {
      app.use(mountPath, authorize, admit, router);
    }
    features.push(feature);
    if (loaded.standaloneWorkbench === true) standalone.push(feature);
  }

  return features.length;
}
