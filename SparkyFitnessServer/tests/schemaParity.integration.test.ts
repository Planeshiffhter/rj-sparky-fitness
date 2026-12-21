/**
 * Database Migration ↔ Zod Schema Parity Test
 *
 * WHY THIS EXISTS
 * ---------------
 * When new database tables or columns are added in migrations (SparkyFitnessServer/db/migrations/),
 * the developer rules (agent-docs/new-migration-checklist.md) require creating or updating the
 * corresponding Zod schema in `shared/src/schemas/database/<Table>.zod.ts` and exporting it in `shared`.
 *
 * This test guarantees:
 *   1. Every user-application table in the public PostgreSQL schema has a matching Zod schema file.
 *   2. Every table column in `information_schema.columns` is defined on the Zod schema.
 *   3. Every database schema file in `shared/src/schemas/database/` is exported in `shared/src/index.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { z } from 'zod';
import * as sharedSchemas from '@workspace/shared';
import { getSystemClient, endPool } from '../db/poolManager.js';

// Probe the database using environment variables without hardcoded credentials
async function isDbReachable(): Promise<boolean> {
  if (process.env.SKIP_SCHEMA_PARITY === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) {
    return false;
  }
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

// Convert snake_case table name to PascalCase and camelCase
function toPascalCase(snake: string): string {
  return snake
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function toCamelCase(snake: string): string {
  const pascal = toPascalCase(snake);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

// System/internal tables that do not have app-level Zod models
const SYSTEM_IGNORED_TABLES = new Set(['schema_migrations', 'spatial_ref_sys']);

// Some table schemas deliberately export a singular model name.
const TABLE_SCHEMA_ALIASES: Readonly<Record<string, string>> = {
  user: 'userSchema',
  r14_f01_nutrition_logs: 'R14F01NutritionLogRowSchema',
  r14_f02_workout_plans: 'R14F02WorkoutPlanRowSchema',
  r14_f03_wearable_sync_jobs: 'R14F03WearableSyncJobRowSchema',
  r14_f04_biometric_readiness: 'R14F04BiometricReadinessRowSchema',
  r14_f05_coach_client_portals: 'R14F05CoachClientPortalRowSchema',
  r14_f06_habit_streaks: 'R14F06HabitStreakSchema',
  r14_f07_offline_workout_sync: 'R14F07OfflineWorkoutSyncSchema',
  r14_f08_zk_health_vault: 'R14F08ZkHealthVaultSchema',
  r14_f09_rebac_policies: 'R14F09RebacPolicySchema',
  r14_f10_ai_routing_traces: 'R14F10AiRoutingTraceSchema',
  r14_f11_telemetry_slo_windows: 'R14F11TelemetrySloWindowSchema',
  r14_f12_mcp_tool_invocations: 'R14F12McpToolInvocationSchema',
  r14_f13_cloudevents_outbox: 'R14F13CloudEventsOutboxSchema',
  r14_f14_search_sync_checkpoints: 'R14F14SearchSyncCheckpointSchema',
  r14_f15_ci_quality_snapshots: 'R14F15CiQualitySnapshotSchema',
  r14_f16_api_key_grants: 'R14F16ApiKeyGrantSchema',
  r14_f17_storage_partition_catalog: 'R14F17StoragePartitionSchema',
  r14_f18_security_audit_ledger: 'R14F18SecurityAuditLedgerSchema',
  r14_f19_onboarding_progress: 'R14F19OnboardingProgressSchema',
  r14_f20_billing_entitlements: 'R14F20BillingEntitlementSchema',
  rj_sparky_fitness_perf_benchmark_runs_f21: 'R14F21PerfBenchmarkRunSchema',
  rj_sparky_fitness_collab_crdt_snapshots_f22: 'R14F22CrdtSnapshotSchema',
  rj_sparky_fitness_report_schedules_f23: 'R14F23ReportScheduleSchema',
  rj_sparky_fitness_document_export_jobs_f24: 'R14F24DocumentExportJobSchema',
  rj_sparky_fitness_experiment_assignments_f25:
    'R14F25ExperimentAssignmentSchema',
  rj_sparky_fitness_comms_delivery_log_f26: 'R14F26CommsDeliveryLogSchema',
  rj_sparky_fitness_enterprise_scim_sync_f27: 'R14F27EnterpriseScimSyncSchema',
  rj_sparky_fitness_graph_sync_entities_f28: 'R14F28GraphSyncEntitySchema',
  rj_sparky_fitness_audio_media_sessions_f29: 'R14F29AudioMediaSessionSchema',
  rj_sparky_fitness_ocr_extraction_jobs_f30: 'R14F30OcrExtractionJobSchema',
  rj_sparky_fitness_deployment_release_meta_f31:
    'R14F31DeploymentReleaseMetaSchema',
  rj_sparky_fitness_installed_extensions_f32: 'R14F32InstalledExtensionSchema',
  rj_sparky_fitness_i18n_override_bundles_f33: 'R14F33I18nOverrideBundleSchema',
  rj_sparky_fitness_mobile_sync_cursors_f34: 'R14F34MobileSyncCursorSchema',
  rj_sparky_fitness_autonomous_agent_runs_f35: 'R14F35AutonomousAgentRunSchema',
  rj_sparky_fitness_regional_shard_directory_f36:
    'R14F36RegionalShardDirectorySchema',
  rj_sparky_fitness_ecosystem_federation_links_f37:
    'R14F37EcosystemFederationLinkSchema',
  rj_sparky_fitness_standalone_web_profiles_f38:
    'R14F38StandaloneWebProfileSchema',
  rj_sparky_fitness_desktop_sync_sessions_f39: 'R14F39DesktopSyncSessionSchema',
  rj_sparky_fitness_platform_integration_bindings_f40:
    'R14F40PlatformIntegrationBindingSchema',
  rj_sparky_fitness_kalman_tdee_estimates_f41: 'R14F41KalmanTdeeEstimateSchema',
  rj_sparky_fitness_wearable_hub_syncs_f42: 'R14F42WearableHubSyncSchema',
  rj_sparky_fitness_readiness_strain_scores_f43:
    'R14F43ReadinessStrainScoreSchema',
  rj_sparky_fitness_barcode_label_scans_f44: 'R14F44BarcodeLabelScanSchema',
  rj_sparky_fitness_multimodal_meal_logs_f45: 'R14F45MultimodalMealLogSchema',
  rj_sparky_fitness_grocery_meal_plans_f46: 'R14F46GroceryMealPlanSchema',
  rj_sparky_fitness_hypertrophy_deload_plans_f47:
    'R14F47HypertrophyDeloadPlanSchema',
  rj_sparky_fitness_endurance_race_models_f48: 'R14F48EnduranceRaceModelSchema',
  rj_sparky_fitness_trainer_coach_rosters_f49: 'R14F49TrainerCoachRosterSchema',
  rj_sparky_fitness_corporate_challenges_f50: 'R14F50CorporateChallengeSchema',
  rj_sparky_fitness_hr_wellness_roi_f51: 'R14F51HrWellnessRoiSchema',
  rj_sparky_fitness_cycle_synced_plans_f52: 'R14F52CycleSyncedPlanSchema',
  rj_sparky_fitness_healthspan_scores_f53: 'R14F53HealthspanScoreSchema',
  rj_sparky_fitness_fhir_r4_exports_f54: 'R14F54FhirR4ExportSchema',
  rj_sparky_fitness_offline_sqlite_syncs_f55: 'R14F55OfflineSqliteSyncSchema',
  rj_sparky_fitness_cgm_biomarker_overlays_f56:
    'R14F56CgmBiomarkerOverlaySchema',
  rj_sparky_fitness_voice_gym_sessions_f57: 'R14F57VoiceGymSessionSchema',
  rj_sparky_fitness_barbell_form_sessions_f58: 'R14F58BarbellFormSessionSchema',
  rj_sparky_fitness_cbt_habit_loops_f59: 'R14F59CbtHabitLoopSchema',
  rj_sparky_fitness_family_pod_plans_f60: 'R14F60FamilyPodPlanSchema',
  rj_sparky_fitness_client_progress_packs_f61: 'R14F61ClientProgressPackSchema',
  rj_sparky_fitness_hris_sso_provisioning_f62:
    'R14F62HrisSsoProvisioningSchema',
  rj_sparky_fitness_wellness_stipend_ledger_f63:
    'R14F63WellnessStipendLedgerSchema',
  rj_sparky_fitness_pt_webrtc_sessions_f64: 'R14F64PtWebrtcSessionSchema',
  rj_sparky_fitness_circadian_sleep_plans_f65: 'R14F65CircadianSleepPlanSchema',
  rj_sparky_fitness_fit_wrapped_reels_f66: 'R14F66FitWrappedReelSchema',
  rj_sparky_fitness_regional_cuisine_graph_f67:
    'R14F67RegionalCuisineGraphSchema',
  rj_sparky_fitness_menu_macro_recs_f68: 'R14F68MenuMacroRecSchema',
  rj_sparky_fitness_glp1_protein_guard_f69: 'R14F69Glp1ProteinGuardSchema',
  rj_sparky_fitness_injury_substitutions_f70: 'R14F70InjurySubstitutionSchema',
  rj_sparky_fitness_sovereign_packs_f71: 'R14F71SovereignPackSchema',
  rj_sparky_fitness_retention_experiments_f72:
    'R14F72RetentionExperimentSchema',
  rj_sparky_fitness_coach_marketplace_f73: 'R14F73CoachMarketplaceSchema',
  rj_sparky_fitness_wellness_mcp_grants_f74: 'R14F74WellnessMcpGrantSchema',
  rj_sparky_fitness_hydration_sweat_models_f75:
    'R14F75HydrationSweatModelSchema',
  rj_sparky_fitness_whitelabel_gyms_f76: 'R14F76WhiteLabelGymSchema',
  rj_sparky_fitness_population_benchmarks_f77:
    'R14F77PopulationBenchmarkSchema',
  rj_sparky_fitness_ergonomic_microbreaks_f78:
    'R14F78ErgonomicMicrobreakSchema',
  rj_sparky_fitness_openweight_economics_f79: 'R14F79OpenWeightEconomicsSchema',
  rj_sparky_fitness_autonomous_nl_exec_f80: 'R14F80AutonomousNlExecSchema',
  users: 'usersSchema',
  food_assistant_preferences: 'foodAssistantPreferenceSchema',
  food_assistant_tasks: 'foodAssistantTaskSchema',
  food_assistant_operations: 'foodAssistantOperationSchema',
};

const sharedDbSchemasDir = path.resolve(
  __dirname,
  '../../shared/src/schemas/database'
);

describe('Database Schema ↔ Zod Parity', () => {
  let dbAvailable = false;

  beforeAll(async () => {
    dbAvailable = await isDbReachable();
    if (!dbAvailable && process.env.REQUIRE_SCHEMA_PARITY === '1') {
      throw new Error('Schema parity requires a reachable migrated database.');
    }
  });

  afterAll(async () => {
    await endPool();
  });

  it('verifies all Zod schema files in shared/src/schemas/database/ are exported in shared index', () => {
    const files = fs
      .readdirSync(sharedDbSchemasDir)
      .filter((f) => f.endsWith('.zod.ts'));

    const indexPath = path.resolve(__dirname, '../../shared/src/index.ts');
    const indexContent = fs.readFileSync(indexPath, 'utf8');

    for (const file of files) {
      const exportStatement = `./schemas/database/${file}`;
      expect(
        indexContent.includes(exportStatement),
        `shared/src/index.ts is missing export for ${exportStatement}`
      ).toBe(true);
    }
  });

  it('verifies all database tables have a matching Zod schema and all columns exist', async () => {
    if (!dbAvailable) {
      // Gracefully skip when run in an environment without a running Postgres
      return;
    }

    const client: pg.PoolClient = await getSystemClient();
    try {
      const tablesResult = await client.query<{ table_name: string }>(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
        ORDER BY table_name;
      `);

      const dbTables = tablesResult.rows
        .map((r) => r.table_name)
        .filter((t) => !SYSTEM_IGNORED_TABLES.has(t));

      const columnsResult = await client.query<{
        table_name: string;
        column_name: string;
      }>(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position;
    `);

      const tableColumns = new Map<string, string[]>();
      for (const row of columnsResult.rows) {
        if (SYSTEM_IGNORED_TABLES.has(row.table_name)) continue;
        const cols = tableColumns.get(row.table_name) || [];
        cols.push(row.column_name);
        tableColumns.set(row.table_name, cols);
      }

      const missingTableSchemas: string[] = [];
      const missingColumns: Array<{
        table: string;
        column: string;
        schemaName: string;
      }> = [];

      for (const table of dbTables) {
        const pascal = toPascalCase(table);
        const camel = toCamelCase(table);

        // Find schema export name (e.g. sleepEntriesSchema or usersSchema or userSchema)
        const possibleNames = [
          `${camel}Schema`,
          `${pascal.charAt(0).toLowerCase() + pascal.slice(1)}Schema`,
        ];

        // Special aliases if table name differs slightly in pluralization
        const schemaAlias = TABLE_SCHEMA_ALIASES[table];
        if (schemaAlias) possibleNames.push(schemaAlias);

        let foundShape: z.ZodRawShape | null = null;
        let matchedName = '';

        for (const name of possibleNames) {
          // @ts-expect-error dynamic lookup in shared schemas
          const schema = sharedSchemas[name];
          if (schema && schema instanceof z.ZodObject) {
            foundShape = schema.shape;
            matchedName = name;
            break;
          } else if (schema && schema instanceof z.ZodDiscriminatedUnion) {
            const firstOption = schema.options[0];
            if (firstOption instanceof z.ZodObject) {
              foundShape = firstOption.shape;
              matchedName = name;
              break;
            }
          }
        }

        if (!foundShape) {
          // Also check if there is a file in sharedDbSchemasDir
          const expectedFile = `${pascal}.zod.ts`;
          const fileExists = fs.existsSync(
            path.join(sharedDbSchemasDir, expectedFile)
          );
          missingTableSchemas.push(
            `Table "${table}" has no exported Zod schema (looked for: ${possibleNames.join(', ')}${
              fileExists
                ? ` - file ${expectedFile} exists but export name was not found`
                : ''
            })`
          );
          continue;
        }

        // Check column parity
        const dbCols = tableColumns.get(table) || [];

        for (const col of dbCols) {
          if (!(col in foundShape)) {
            missingColumns.push({
              table,
              column: col,
              schemaName: matchedName,
            });
          }
        }
      }

      expect(
        missingTableSchemas,
        `Found tables in database without matching Zod schema in shared/src/schemas/database/:\n${missingTableSchemas.join(
          '\n'
        )}`
      ).toEqual([]);

      expect(
        missingColumns,
        `Found columns in database tables that are missing in corresponding Zod schemas:\n${missingColumns
          .map(
            (m) =>
              `  - Table "${m.table}": column "${m.column}" missing from ${m.schemaName}`
          )
          .join('\n')}`
      ).toEqual([]);
    } finally {
      client.release();
    }
  });
});
