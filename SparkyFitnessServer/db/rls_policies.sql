-- File: rls_policies.sql
-- =============================================================================
-- THIS FILE IS THE SINGLE SOURCE OF TRUTH FOR ALL RLS POLICIES IN THE APPLICATION.
-- Server startup applies it after migrations whenever it, or the policies it defines in the database, changed.
-- This script is generated from the db_schema_backup.sql to ensure all custom policies are included.
-- =============================================================================

-- Step 1: Purge all existing RLS policies from the public schema in a single operation.
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN SELECT * FROM pg_policies WHERE schemaname = 'public'
  LOOP
    EXECUTE 'DROP POLICY IF EXISTS ' || quote_ident(pol.policyname) || ' ON ' || quote_ident(pol.schemaname) || '.' || quote_ident(pol.tablename);
  END LOOP;
END $$;

-- Step 2: Enable RLS on all relevant tables to ensure consistent security state.
DO $$
DECLARE
  table_name text;
BEGIN
  FOR table_name IN SELECT unnest(ARRAY[
    'ai_service_settings',
    'check_in_measurements',
    'check_in_photos',
    'custom_categories',
    'custom_measurements',
    'lab_markers',
    'lab_results',
    'lab_reports',
    'immunizations',
    'exercise_entries',
    'exercise_entry_sets',
    'exercise_entry_activity_details',
    'exercises',
    'exercise_preset_entries',
    'external_data_providers',
    'family_access',
    'food_entries',
    'food_entry_meals',
    'food_favorites',
    'food_variants',
    'foods',
    'goal_presets',
    'intervals_nutrition_pushes',
    'meal_foods',
    'meal_plan_template_assignments',
    'meal_plan_templates',
    'meal_plans',
    'meals',
    'meal_types',
    'mood_entries',
    'mindfulness_sessions',
    'oral_care_sessions',
    'run_programs',
    'run_goals',
    'shoes',
    'plate_inventories',
    'gym_machines',
    'custom_reports',
    'action_tags',
    'custom_run_programs',
    'fitness_tests',
    'routes',
    'onboarding_data',
    'onboarding_status',
    'openfoodfacts_product_read_rate_limit',
    'openfoodfacts_sync_queue',
    'profiles',
    'rate_limit',
    'sparky_chat_history',
    'food_assistant_preferences',
    'food_assistant_tasks',
    'food_assistant_operations',
    'coach_profile',
    'user_coaches',
    'coach_nudges',
    'admin_activity_logs',
    'api_key',
    'jwks',
    'oauth_client',
    'oauth_resource',
    'oauth_client_resource',
    'oauth_refresh_token',
    'oauth_access_token',
    'oauth_consent',
    'oauth_authorization_revocation',
    'oauth_client_assertion',
    'user_calorie_rule_history',
    'user_goals',
    'user_ignored_updates',
    'user_meal_visibilities',
    'user_nutrient_display_preferences',
    'user_oidc_links',
    'user_preferences',
    'user_water_containers',
    'water_intake',
    'water_intake_entries',
    'weekly_goal_plans',
    'workout_plan_assignment_sets',
    'workout_plan_template_assignments',
    'workout_plan_templates',
    'workout_preset_exercise_sets',
    'workout_preset_exercises',
    'workout_presets',
    'sleep_entries',
    'sleep_entry_stages',
    'fasting_logs',
    'user_custom_nutrients',
    'user_nutrient_goal_preferences',
    'user_allergen_preferences',
    'user_dashboard_layouts',
    'sleep_need_calculations',
    'daily_sleep_need',
    'day_classification_cache',
    'medications',
    'medication_schedules',
    'medication_entries',
    'medication_pens',
    'injection_entries',
    'medication_titration_steps',
    'user_custom_symptoms',
    'symptom_entries',
    'user_medication_display_preferences',
    'user_symptom_options',
    'symptom_entry_treatments',
    'symptom_entry_photos',
    'symptom_free_days',
    'cycle_settings',
    'cycle_daily_entries',
    'cycles',
    'user_cycle_display_preferences',
    'cycle_test_entries',
    'pregnancies',
    'pregnancy_kick_sessions',
    'pregnancy_contractions',
    'pregnancy_photos',
    'pregnancy_checklist_state',
    'health_appointments',
    'user_custom_moods',
    'user_mood_display_preferences',
    'passkey_registration_tickets',
    'exercise_entry_laps',
    'exercise_entry_gps_points',
    'exercise_entry_distance_series',
    'exercise_entry_hr_zones',
    'workout_feedback',
    'health_metric_samples',
    'vitals_entries',
    'daily_health_metrics',
    'user_fasting_preferences',
    'challenges',
    'challenge_members',
    'challenge_daily_scores',
    'challenge_activity_cards',
    'challenge_results',
    'challenge_rule_changes',
    'challenge_score_queue',
    'r14_f01_nutrition_logs',
    'r14_f01_usage_ledger',
    'r14_f02_workout_plans',
    'r14_f02_plan_exercises',
    'r14_f03_wearable_sync_jobs',
    'r14_f04_biometric_readiness',
    'r14_f05_coach_client_portals',
    'r14_f05_portal_policies',
    'r14_f06_habit_streaks',
    'r14_f07_offline_workout_sync',
    'r14_f08_zk_health_vault',
    'r14_f09_rebac_policies',
    'r14_f10_ai_routing_traces',
    'r14_f11_telemetry_slo_windows',
    'r14_f12_mcp_tool_invocations',
    'r14_f13_cloudevents_outbox',
    'r14_f14_search_sync_checkpoints',
    'r14_f15_ci_quality_snapshots',
    'r14_f16_api_key_grants',
    'r14_f17_storage_partition_catalog',
    'r14_f18_security_audit_ledger',
    'r14_f19_onboarding_progress',
    'r14_f20_billing_entitlements',
    'rj_sparky_fitness_perf_benchmark_runs_f21',
    'rj_sparky_fitness_collab_crdt_snapshots_f22',
    'rj_sparky_fitness_report_schedules_f23',
    'rj_sparky_fitness_document_export_jobs_f24',
    'rj_sparky_fitness_experiment_assignments_f25',
    'rj_sparky_fitness_comms_delivery_log_f26',
    'rj_sparky_fitness_enterprise_scim_sync_f27',
    'rj_sparky_fitness_graph_sync_entities_f28',
    'rj_sparky_fitness_audio_media_sessions_f29',
    'rj_sparky_fitness_ocr_extraction_jobs_f30',
    'rj_sparky_fitness_deployment_release_meta_f31',
    'rj_sparky_fitness_installed_extensions_f32',
    'rj_sparky_fitness_i18n_override_bundles_f33',
    'rj_sparky_fitness_mobile_sync_cursors_f34',
    'rj_sparky_fitness_autonomous_agent_runs_f35',
    'rj_sparky_fitness_regional_shard_directory_f36',
    'rj_sparky_fitness_ecosystem_federation_links_f37',
    'rj_sparky_fitness_standalone_web_profiles_f38',
    'rj_sparky_fitness_desktop_sync_sessions_f39',
    'rj_sparky_fitness_platform_integration_bindings_f40',
    'rj_sparky_fitness_kalman_tdee_estimates_f41',
    'rj_sparky_fitness_wearable_hub_syncs_f42',
    'rj_sparky_fitness_readiness_strain_scores_f43',
    'rj_sparky_fitness_barcode_label_scans_f44',
    'rj_sparky_fitness_multimodal_meal_logs_f45',
    'rj_sparky_fitness_grocery_meal_plans_f46',
    'rj_sparky_fitness_hypertrophy_deload_plans_f47',
    'rj_sparky_fitness_endurance_race_models_f48',
    'rj_sparky_fitness_trainer_coach_rosters_f49',
    'rj_sparky_fitness_corporate_challenges_f50',
    'rj_sparky_fitness_hr_wellness_roi_f51',
    'rj_sparky_fitness_cycle_synced_plans_f52',
    'rj_sparky_fitness_healthspan_scores_f53',
    'rj_sparky_fitness_fhir_r4_exports_f54',
    'rj_sparky_fitness_offline_sqlite_syncs_f55',
    'rj_sparky_fitness_cgm_biomarker_overlays_f56',
    'rj_sparky_fitness_voice_gym_sessions_f57',
    'rj_sparky_fitness_barbell_form_sessions_f58',
    'rj_sparky_fitness_cbt_habit_loops_f59',
    'rj_sparky_fitness_family_pod_plans_f60',
    'rj_sparky_fitness_client_progress_packs_f61',
    'rj_sparky_fitness_hris_sso_provisioning_f62',
    'rj_sparky_fitness_wellness_stipend_ledger_f63',
    'rj_sparky_fitness_pt_webrtc_sessions_f64',
    'rj_sparky_fitness_circadian_sleep_plans_f65',
    'rj_sparky_fitness_fit_wrapped_reels_f66',
    'rj_sparky_fitness_regional_cuisine_graph_f67',
    'rj_sparky_fitness_menu_macro_recs_f68',
    'rj_sparky_fitness_glp1_protein_guard_f69',
    'rj_sparky_fitness_injury_substitutions_f70',
    'rj_sparky_fitness_sovereign_packs_f71',
    'rj_sparky_fitness_retention_experiments_f72',
    'rj_sparky_fitness_coach_marketplace_f73',
    'rj_sparky_fitness_wellness_mcp_grants_f74',
    'rj_sparky_fitness_hydration_sweat_models_f75',
    'rj_sparky_fitness_whitelabel_gyms_f76',
    'rj_sparky_fitness_population_benchmarks_f77',
    'rj_sparky_fitness_ergonomic_microbreaks_f78',
    'rj_sparky_fitness_openweight_economics_f79',
    'rj_sparky_fitness_autonomous_nl_exec_f80',
    'r14_runtime_limits'
  ]::text[])
  LOOP
    EXECUTE 'ALTER TABLE public.' || quote_ident(table_name) || ' ENABLE ROW LEVEL SECURITY;';
  END LOOP;
END $$;

-- Step 3: Define reusable helper functions for common RLS conditions.
CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $function$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$function$;

CREATE OR REPLACE FUNCTION authenticated_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $function$
  SELECT NULLIF(current_setting('app.authenticated_user_id', true), '')::uuid;
$function$;


 CREATE OR REPLACE FUNCTION public.get_accessible_users(p_user_id UUID)
    RETURNS TABLE(
        user_id UUID,
        full_name TEXT,
        email TEXT,
        permissions JSONB,
        access_end_date TIMESTAMP WITH TIME ZONE
    ) AS $func$
    BEGIN
      RETURN QUERY
      SELECT
        fa.owner_user_id,
        p.full_name,
        u.email::TEXT,
        fa.access_permissions,
        fa.access_end_date
      FROM public.family_access fa
      JOIN public.profiles p ON p.id = fa.owner_user_id
      JOIN public."user" u ON u.id = fa.owner_user_id
      WHERE fa.family_user_id = p_user_id
        AND fa.is_active = true
        AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
        AND has_any_meaningful_permission(fa.access_permissions);
    END;
    $func$ LANGUAGE plpgsql STABLE;

 CREATE OR REPLACE FUNCTION public.find_user_by_email(p_email TEXT)
    RETURNS UUID AS $func$
    DECLARE
        v_user_id UUID;
    BEGIN
        SELECT id INTO v_user_id
        FROM public."user"
        WHERE LOWER(email) = LOWER(p_email)
        LIMIT 1;

        RETURN v_user_id;
    END;
    $func$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION has_family_access(owner_uuid uuid, perm text) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions ->> perm)::boolean = true
  );
$function$;

CREATE OR REPLACE FUNCTION has_family_access_or(owner_uuid uuid, perms text[]) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND EXISTS (
      SELECT 1 FROM unnest(perms) p
      WHERE (fa.access_permissions ->> p)::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION has_diary_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_diary')::boolean = true
  );
$function$;

-- Centralized helper: returns true if the given permissions JSONB contains
-- at least one meaningful delegation permission. Used by has_profile_read_access
-- and get_accessible_users to avoid duplicating the permission key list.
CREATE OR REPLACE FUNCTION has_any_meaningful_permission(perms jsonb) RETURNS bool
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT (
    (perms->>'can_manage_diary')::boolean = true OR
    (perms->>'can_manage_checkin')::boolean = true OR
    (perms->>'can_view_reports')::boolean = true OR
    (perms->>'can_manage_medications')::boolean = true OR
    (perms->>'can_manage_symptoms')::boolean = true
  );
$function$;

CREATE OR REPLACE FUNCTION has_profile_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  -- Owner always has access. Family delegates require at least one meaningful permission
  -- (diary, checkin, medications, or reports) to read profile/layout/onboarding data.
  -- A bare family_access row with no permissions does not grant read access.
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND has_any_meaningful_permission(fa.access_permissions)
  );
$function$;

CREATE OR REPLACE FUNCTION has_diary_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_diary')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION has_checkin_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_checkin')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.has_medication_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_medications')::boolean = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_medication_read_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_medications')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.has_symptom_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_symptoms')::boolean = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_symptom_read_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_symptoms')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$$;

CREATE OR REPLACE FUNCTION has_library_access_with_public(owner_uuid uuid, is_shared bool, perms text[]) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid 
      OR is_shared 
      OR EXISTS (
        SELECT 1 FROM public.family_access fa
        WHERE fa.owner_user_id = owner_uuid
        AND fa.family_user_id = authenticated_user_id()
        AND fa.is_active = true
        AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
        AND (
          (fa.access_permissions->>'can_view_reports')::boolean = true OR
          EXISTS (
            SELECT 1 FROM unnest(perms) p
            WHERE (fa.access_permissions ->> p)::boolean = true
            AND (
              p <> 'can_manage_diary'
              OR current_user_id() = owner_uuid
            )
          )
        )
      );
$function$;

DROP FUNCTION IF EXISTS public.set_app_context(UUID, UUID);
CREATE OR REPLACE FUNCTION public.set_app_context(p_user_id UUID, p_authenticated_user_id UUID)
RETURNS void AS $$
BEGIN
  -- app.user_id is used by RLS to determine whose data is being accessed
  PERFORM set_config('app.user_id', p_user_id::text, false);
  
  -- app.authenticated_user_id is the actual logged-in user
  PERFORM set_config('app.authenticated_user_id', p_authenticated_user_id::text, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP FUNCTION IF EXISTS public.can_access_user_data(UUID, TEXT, UUID);
CREATE OR REPLACE FUNCTION public.can_access_user_data(
    target_user_id UUID,
    permission_type TEXT,
    auth_user_id UUID
) RETURNS BOOLEAN AS $func$
BEGIN
  -- Self access
  IF target_user_id = auth_user_id THEN
    RETURN TRUE;
  END IF;

  -- Family access check
  RETURN EXISTS (
    SELECT 1
    FROM public.family_access fa
    WHERE fa.family_user_id = auth_user_id
      AND fa.owner_user_id = target_user_id
      AND fa.is_active = TRUE
      AND (fa.access_end_date IS NULL OR fa.access_end_date > NOW())
      AND (
        (fa.access_permissions->>permission_type)::BOOLEAN = TRUE
        OR
        -- Mapping for common permission names
        (permission_type = 'diary' AND (fa.access_permissions->>'can_manage_diary')::BOOLEAN = TRUE)
        OR
        (permission_type = 'checkin' AND (fa.access_permissions->>'can_manage_checkin')::BOOLEAN = TRUE)
        OR
        (permission_type = 'reports' AND (fa.access_permissions->>'can_view_reports')::BOOLEAN = TRUE)
        OR
        -- Inheritance: reports permission grants read access to others
        (permission_type IN ('calorie', 'diary', 'mood', 'sleep', 'exercise', 'water', 'checkin')
         AND (COALESCE((fa.access_permissions->>'reports')::BOOLEAN, FALSE)
              OR COALESCE((fa.access_permissions->>'can_view_reports')::BOOLEAN, FALSE)))
      )
  );
END;
$func$ LANGUAGE plpgsql STABLE;

-- Helper function to check if authenticated user is admin
CREATE OR REPLACE FUNCTION is_admin() RETURNS boolean
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = authenticated_user_id()
    AND u.role = 'admin'
  );
$function$;

-- Challenges: is the signed-in person (never a delegate acting for someone)
-- a member of the challenge? SECURITY DEFINER so the check does not recurse
-- through challenge_members' own policy.
CREATE OR REPLACE FUNCTION public.is_challenge_member(p_challenge_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.challenge_members m
    WHERE m.challenge_id = p_challenge_id
      AND m.user_id = authenticated_user_id()
  );
$function$;

-- Foods: which of these foods, all owned by the current profile, does another
-- account still use (a family member logged, planned or saved one in their
-- own account, or put it on an action tag)? merge_foods refuses to merge such
-- a food. SECURITY DEFINER because those rows are hidden by their owners'
-- policies; it only answers for the caller's own foods and returns ids only.
CREATE OR REPLACE FUNCTION public.foods_used_by_other_accounts(p_food_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT f.id FROM public.foods f
  WHERE f.id = ANY(p_food_ids)
    AND f.user_id = current_user_id()
    AND (
      EXISTS (SELECT 1 FROM public.food_entries e
               WHERE e.food_id = f.id AND e.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_foods mf
                   JOIN public.meals m ON m.id = mf.meal_id
                  WHERE mf.food_id = f.id AND m.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_plans p
                  WHERE p.food_id = f.id AND p.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_plan_template_assignments a
                   JOIN public.meal_plan_templates t ON t.id = a.template_id
                  WHERE a.food_id = f.id AND t.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.recipe_food_mappings r
                  WHERE r.food_id = f.id AND r.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.user_water_containers w
                  WHERE w.linked_food_id = f.id AND w.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.food_favorites fav
                  WHERE fav.food_id = f.id AND fav.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.action_tags tag
                  WHERE tag.action->>'type' = 'food'
                    AND lower(tag.action->>'food_id') = f.id::text
                    AND tag.user_id <> f.user_id)
    )
  ORDER BY f.id;
$function$;

-- Step 4: Define generic policy creation functions.
CREATE OR REPLACE FUNCTION create_owner_policy(table_name text, id_column text DEFAULT 'user_id') RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS owner_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_modify_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY owner_policy ON public.%I FOR ALL TO PUBLIC
    USING (%I = authenticated_user_id())
    WITH CHECK (%I = authenticated_user_id());
  ', table_name, id_column, id_column);
END;
$_$;

CREATE OR REPLACE FUNCTION create_shared_owner_policy(table_name text, id_column text DEFAULT 'user_id') RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS owner_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_modify_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (%I = current_user_id());
  ', table_name, id_column);

  EXECUTE format('
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (%I = authenticated_user_id())
    WITH CHECK (%I = authenticated_user_id());
  ', table_name, id_column, id_column);
END;
$_$;

CREATE OR REPLACE FUNCTION create_diary_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_diary_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_diary_access(user_id))
    WITH CHECK (has_diary_access(user_id));
  ', table_name, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION create_checkin_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_checkin_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (authenticated_user_id() = user_id OR has_family_access(user_id, ''can_manage_checkin''))
    WITH CHECK (authenticated_user_id() = user_id OR has_family_access(user_id, ''can_manage_checkin''));
  ', table_name, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION create_library_policy(table_name text, shared_column text, permissions text[]) RETURNS void
LANGUAGE plpgsql
AS $_$
DECLARE
  quoted_permissions text;
  shared_expression text;
BEGIN
  -- Quote each permission name to ensure valid ARRAY syntax
  SELECT array_to_string(ARRAY(
    SELECT quote_literal(p) FROM unnest(permissions) p
  ), ',') INTO quoted_permissions;

  -- Use boolean false if shared_column is 'false', otherwise treat as column name
  IF shared_column = 'false' THEN
    shared_expression := 'false';
  ELSE
    shared_expression := quote_ident(shared_column);
  END IF;
  
  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_library_access_with_public(user_id, %s, ARRAY[%s]));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (authenticated_user_id() = user_id)
    WITH CHECK (authenticated_user_id() = user_id);
  ', table_name, shared_expression, quoted_permissions, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION public.create_medication_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_medication_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_medication_access(user_id))
    WITH CHECK (has_medication_access(user_id));
  ', table_name, table_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_symptom_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_symptom_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_symptom_access(user_id))
    WITH CHECK (has_symptom_access(user_id));
  ', table_name, table_name);
END;
$$;

-- Step 5: Apply policies to all tables.
-- Custom policy for ai_service_settings to support admin-global + user-owned settings.
-- This also protects supports_audio_input and voice-provider credentials: a
-- transcription request must resolve settings under the authenticated actor.
-- Drop ALL possible old policy names before recreating
DROP POLICY IF EXISTS owner_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS select_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS modify_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_select_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_insert_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_update_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_delete_policy ON public.ai_service_settings;
-- SELECT policy: All authenticated users can read public settings, users can read their own
CREATE POLICY ai_service_settings_select_policy ON public.ai_service_settings FOR SELECT TO PUBLIC
USING (
  (is_public = TRUE AND authenticated_user_id() IS NOT NULL) OR 
  (is_public = FALSE AND user_id = authenticated_user_id())
);
-- INSERT policy: Users can create their own settings, admins can create public settings
CREATE POLICY ai_service_settings_insert_policy ON public.ai_service_settings FOR INSERT TO PUBLIC
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);
-- UPDATE policy: Users can update their own settings, admins can update public settings
CREATE POLICY ai_service_settings_update_policy ON public.ai_service_settings FOR UPDATE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
)
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);
-- DELETE policy: Users can delete their own settings, admins can delete public settings
CREATE POLICY ai_service_settings_delete_policy ON public.ai_service_settings FOR DELETE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- Owner-only access tables
-- Tier 1: Strictly Private (no delegation allowed)
SELECT create_owner_policy('api_key', 'reference_id');
SELECT create_owner_policy('user_oidc_links');
SELECT create_owner_policy('sparky_chat_history');
SELECT create_owner_policy('food_assistant_preferences');
SELECT create_owner_policy('food_assistant_tasks');
SELECT create_owner_policy('food_assistant_operations');
SELECT create_owner_policy('coach_profile');
SELECT create_owner_policy('user_coaches');
SELECT create_owner_policy('coach_nudges');

-- Profiles: delegates can read (with any meaningful permission) but only owner can write.
-- Delegates do not need to modify another user's profile to manage their diary.
CREATE POLICY select_policy ON public.profiles FOR SELECT TO PUBLIC USING (has_profile_read_access(id));
CREATE POLICY modify_policy ON public.profiles FOR ALL TO PUBLIC USING (authenticated_user_id() = id) WITH CHECK (authenticated_user_id() = id);

-- max_heart_rate, resting_heart_rate, hr_zone_method, hr_zone_custom_floors and
-- hr_zone_display_count
-- (heart rate zones) also follow these policies: only the owner writes them.
-- Delegates can read the row, but the /api/v2/heart-rate-zones route is
-- owner-only and refuses a delegated context for reads as well.
-- voice_input_enabled and active_voice_ai_service_id follow these existing
-- owner-write/delegate-read preference policies. Reading
-- a provider selection does not grant access to its private ai_service_settings row.
-- Weekly weight goals are ordinary calculation preferences on this row: the
-- existing profile-read and owner-write policies cover them without new grants.
-- adaptive_activity_separate inherits the existing preference read/write rules.
-- adjust_macros_with_exercise uses the same owner-write, delegate-read rules.
-- calorie_cycling_mode and calorie_cycling_offsets inherit the existing preference read/write rules.
-- use_move_ring_active_calories inherits the existing preference read/write rules.
-- default_temperature_unit inherits the existing preference read/write rules.
-- oral_care_daily_target and oral_care_target_seconds inherit the existing preference read/write rules.
-- bac_distribution_formula, bac_elimination_rate and bac_display_unit inherit the existing preference read/write rules.
-- feature_choices (optional features per platform, #3487) inherits the existing preference read/write rules.
CREATE POLICY select_policy ON public.user_preferences FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_preferences FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);
-- The calorie and percentage-macro settings each past day used (#1795), written by a trigger when
-- user_preferences changes, so they follow the same owner-write/delegate-read rules.
CREATE POLICY select_policy ON public.user_calorie_rule_history FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_calorie_rule_history FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

SELECT create_diary_policy('user_goals');
SELECT create_diary_policy('weekly_goal_plans');
-- user_water_containers now references foods / food_variants / meal_types
-- (linked_food_id, linked_variant_id, linked_meal_type_id -- #2115). No
-- policy change needed: both sides are diary-scoped -- this table is
-- create_diary_policy, and foods below is create_library_policy with
-- can_manage_diary in its permission array, so a delegate with can_manage_diary
-- already has full access to both.
SELECT create_diary_policy('user_water_containers');
SELECT create_diary_policy('user_custom_nutrients');
SELECT create_diary_policy('user_nutrient_goal_preferences');
SELECT create_diary_policy('user_allergen_preferences');
-- Starred foods/meals follow the diary context: the favorites routes are mounted
-- behind checkPermissionMiddleware('diary'), and the food-search screen a delegate
-- sees is already scoped to the user they are acting for (recent/frequent entries
-- included). An owner-only policy here would authorize the delegate at the route
-- layer and then hide every row at the RLS layer.
SELECT create_diary_policy('food_favorites');

-- Nutrient display preferences: delegates can read but only owner can rearrange their own columns.
CREATE POLICY select_policy ON public.user_nutrient_display_preferences FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_nutrient_display_preferences FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

-- Dashboard layouts: delegates can read but only owner can rearrange their own dashboard.
CREATE POLICY select_policy ON public.user_dashboard_layouts FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_dashboard_layouts FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);
SELECT create_diary_policy('goal_presets');
SELECT create_diary_policy('meal_plans');
SELECT create_checkin_policy('mood_entries');

-- Admin Activity Logs: Only the admin who performed the action or other admins can view
CREATE POLICY admin_only_select ON public.admin_activity_logs FOR SELECT TO PUBLIC
USING (admin_user_id = current_user_id() OR is_admin());
CREATE POLICY admin_only_insert ON public.admin_activity_logs FOR INSERT TO PUBLIC
WITH CHECK (admin_user_id = current_user_id() AND is_admin());

-- Diary access tables
SELECT create_checkin_policy('check_in_measurements');
SELECT create_checkin_policy('check_in_photos');
-- Custom categories/measurements are surfaced through the check-in feature and
-- every /measurements route is guarded by checkPermissionMiddleware('checkin'),
-- so their RLS must use the check-in policy. The previous diary policy required
-- can_manage_diary to write, which blocked check-in delegates (e.g. the GLP-1
-- daily check-in) from saving even though the route allowed them.
SELECT create_checkin_policy('custom_categories');
SELECT create_checkin_policy('custom_measurements');
SELECT create_diary_policy('exercise_entries');
-- Running shoes belong to the exercise diary, so diary delegates manage them.
SELECT create_diary_policy('shoes');
-- Plate inventories are the person's own gear: owner-only, no delegates.
SELECT create_owner_policy('plate_inventories');
-- Gym machines (#3990) are exercise gear like shoes: diary delegates manage
-- them, report viewers read them.
SELECT create_diary_policy('gym_machines');
-- Saved report definitions are the person's own: owner-only, no delegates.
SELECT create_owner_policy('custom_reports');
-- NFC tag actions can span diary, check-in and medication data, so they are
-- owner-only: a delegate must not define an action that logs on the owner's behalf.
SELECT create_owner_policy('action_tags');
-- Custom policy for exercise_entries to allow access if linked to an owned exercise_preset_entry
CREATE POLICY select_exercise_preset_entry_linked_policy ON public.exercise_entries FOR SELECT TO PUBLIC
USING (
  exercise_preset_entry_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.exercise_preset_entries epe
    WHERE epe.id = exercise_entries.exercise_preset_entry_id AND has_diary_read_access(epe.user_id)
  )
);
-- The modify policy for exercise_entries is already handled by create_diary_policy('exercise_entries')

-- Provider session identities (including Hevy source_id) use the same diary
-- owner/delegate policy; a provider ID never grants access to another owner.
SELECT create_diary_policy('exercise_preset_entries');

-- Workout feedback (#1560) follows the diary rows it describes: readable by
-- the owner and diary/report delegates, writable by the owner and
-- can_manage_diary delegates. WITH CHECK also pins the referenced
-- session/exercise to the same owner, so a row can never attach feedback to
-- someone else's workout.
CREATE POLICY select_policy ON public.workout_feedback FOR SELECT TO PUBLIC
USING (has_diary_read_access(user_id));
CREATE POLICY modify_policy ON public.workout_feedback FOR ALL TO PUBLIC
USING (has_diary_access(user_id))
WITH CHECK (
  has_diary_access(user_id) AND (
    (exercise_preset_entry_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.exercise_preset_entries epe
      WHERE epe.id = workout_feedback.exercise_preset_entry_id
        AND epe.user_id = workout_feedback.user_id
    ))
    OR
    (exercise_entry_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.exercise_entries ee
      WHERE ee.id = workout_feedback.exercise_entry_id
        AND ee.user_id = workout_feedback.user_id
    ))
  )
);
SELECT create_diary_policy('food_entry_meals');
SELECT create_checkin_policy('sleep_entries');
SELECT create_checkin_policy('sleep_entry_stages');
SELECT create_diary_policy('water_intake');
SELECT create_diary_policy('water_intake_entries');

-- Library access tables
SELECT create_library_policy('exercises', 'shared_with_public', ARRAY['can_view_exercise_library', 'can_manage_diary']);
SELECT create_library_policy('foods', 'shared_with_public', ARRAY['can_view_food_library', 'can_manage_diary']);
SELECT create_library_policy('meals', 'is_public', ARRAY['can_view_food_library', 'can_manage_diary']);
SELECT create_library_policy('meal_plan_templates', 'false', ARRAY['can_view_food_library']);
SELECT create_library_policy('workout_plan_templates', 'false', ARRAY['can_view_exercise_library']);
SELECT create_library_policy('workout_presets', 'is_public', ARRAY['can_view_exercise_library','can_manage_diary']);

-- Medication & GLP-1 tracker (see migration 20260624000000_add_medication_glp1_schema.sql).
-- These tables are managed by create_medication_policy at the bottom of this file (Tier 3).
-- Do NOT apply create_library_policy or create_diary_policy to medication tables.
SELECT create_owner_policy('user_medication_display_preferences');
SELECT create_owner_policy('openfoodfacts_sync_queue');

-- Cycle & Pregnancy hub (see migration 20260702180000_add_cycle_tracking_schema.sql).
-- Tier 1 — owner-only. Deliberately stricter than medications: this reproductive
-- health data is NEVER shared or delegated in v1 (no family/caregiver access).
SELECT create_owner_policy('cycle_settings');
SELECT create_owner_policy('cycle_daily_entries');
SELECT create_owner_policy('cycles');
SELECT create_owner_policy('user_cycle_display_preferences');
SELECT create_owner_policy('cycle_test_entries');

-- Pregnancy mode (see migration 20260702200000_add_pregnancy_schema.sql). Tier 1
-- owner-only. health_appointments is generic but still owner-only in v1.
SELECT create_owner_policy('pregnancies');
SELECT create_owner_policy('pregnancy_kick_sessions');
SELECT create_owner_policy('pregnancy_contractions');
SELECT create_owner_policy('pregnancy_photos');
SELECT create_owner_policy('pregnancy_checklist_state');
SELECT create_owner_policy('health_appointments');
SELECT create_owner_policy('run_programs');
SELECT create_owner_policy('run_goals');
SELECT create_owner_policy('custom_run_programs');
-- Running fitness tests (5K, 30-minute run, Cooper) and the paces they gave: personal training data, owner-only.
SELECT create_owner_policy('fitness_tests');
-- Recipe integration provenance and source-food mappings are never delegated.
SELECT create_owner_policy('recipe_imports');
SELECT create_owner_policy('recipe_food_mappings');
SELECT create_owner_policy('routes');
-- Intervals.icu nutrition push log: owner-only, never shared.
SELECT create_owner_policy('intervals_nutrition_pushes');

-- User-defined mood tags. Mood is check-in data (mood_entries uses the check-in
-- policy), and custom check-in definitions like custom_categories are shared with
-- check-in delegates — so custom moods follow the same check-in policy for
-- consistency (a delegate managing the owner's check-in sees the owner's moods).
SELECT create_checkin_policy('user_custom_moods');
SELECT create_checkin_policy('mindfulness_sessions');
-- Oral care (brushing, flossing, ...) is check-in data like mindfulness (#1862).
SELECT create_checkin_policy('oral_care_sessions');
-- Lab results are check-in data. Built-in markers live in @workspace/shared; only a
-- user's own markers and their results are stored, both under the check-in policy.
SELECT create_checkin_policy('lab_markers');
SELECT create_checkin_policy('lab_results');
SELECT create_checkin_policy('lab_reports');
-- Immunization records (#2765) are check-in data like lab results.
SELECT create_checkin_policy('immunizations');

-- Mood display preferences: personal picker config, owner-only.
SELECT create_owner_policy('user_mood_display_preferences');

-- Fasting preferences: personal targets and auto-calculation config, owner-only.
SELECT create_owner_policy('user_fasting_preferences');


-- Custom policies for special cases
CREATE POLICY select_policy ON public.exercise_entry_sets FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_read_access(ee.user_id)));
CREATE POLICY modify_policy ON public.exercise_entry_sets FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_access(ee.user_id)))
WITH CHECK (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_access(ee.user_id)));

SELECT create_diary_policy('exercise_entry_laps');
SELECT create_diary_policy('exercise_entry_gps_points');
SELECT create_diary_policy('exercise_entry_distance_series');
SELECT create_diary_policy('exercise_entry_hr_zones');

SELECT create_checkin_policy('health_metric_samples');
SELECT create_checkin_policy('vitals_entries');
SELECT create_checkin_policy('daily_health_metrics');

-- Provider configs: admin-global (is_public) OR own OR family delegation
-- Drop any old policy names first (idempotent)
DROP POLICY IF EXISTS select_policy ON public.external_data_providers;
DROP POLICY IF EXISTS modify_policy ON public.external_data_providers;
DROP POLICY IF EXISTS insert_policy ON public.external_data_providers;
DROP POLICY IF EXISTS update_policy ON public.external_data_providers;
DROP POLICY IF EXISTS delete_policy ON public.external_data_providers;

-- SELECT: admin-global (authenticated users), own, or explicit family delegation
CREATE POLICY select_policy ON public.external_data_providers FOR SELECT TO PUBLIC
USING (
  -- Admin-created global providers: all authenticated users can see them if active
  (is_public = TRUE AND is_active = TRUE AND authenticated_user_id() IS NOT NULL)
  -- Owner always sees their own providers
  OR (is_public = FALSE AND authenticated_user_id() = user_id)
  OR (
    -- Explicit family delegation: share_external_providers permission, non-strictly-private only, must be active
    is_public = FALSE AND is_active = TRUE AND has_family_access(user_id, 'share_external_providers') AND EXISTS (
      SELECT 1 FROM public.external_provider_types ept
      WHERE ept.id = external_data_providers.provider_type
      AND ept.is_strictly_private = FALSE
    )
  )
);

-- INSERT: users create their own (is_public=FALSE), admins create global (is_public=TRUE)
CREATE POLICY insert_policy ON public.external_data_providers FOR INSERT TO PUBLIC
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- UPDATE: users update own, admins update global
CREATE POLICY update_policy ON public.external_data_providers FOR UPDATE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
)
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- DELETE: users delete own, admins delete global
CREATE POLICY delete_policy ON public.external_data_providers FOR DELETE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);


CREATE POLICY select_policy ON public.family_access FOR SELECT TO PUBLIC
USING (authenticated_user_id() = owner_user_id OR authenticated_user_id() = family_user_id);
CREATE POLICY insert_policy ON public.family_access FOR INSERT TO PUBLIC
WITH CHECK (authenticated_user_id() = owner_user_id);
CREATE POLICY modify_policy ON public.family_access FOR ALL TO PUBLIC
USING (authenticated_user_id() = owner_user_id)
WITH CHECK (authenticated_user_id() = owner_user_id);

CREATE POLICY select_policy ON public.food_entries FOR SELECT TO PUBLIC
USING (has_diary_read_access(user_id));
CREATE POLICY insert_policy ON public.food_entries FOR INSERT TO PUBLIC
WITH CHECK (
  has_diary_access(user_id) AND (
    (food_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = food_entries.food_id)) OR
    (meal_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = food_entries.meal_id)) OR
    (food_id IS NULL AND meal_id IS NULL AND variant_id IS NULL)
  )
);
CREATE POLICY update_policy ON public.food_entries FOR UPDATE TO PUBLIC
USING (has_diary_access(user_id))
WITH CHECK (has_diary_access(user_id));
CREATE POLICY delete_policy ON public.food_entries FOR DELETE TO PUBLIC
USING (has_diary_access(user_id));

CREATE POLICY select_policy ON public.food_variants FOR SELECT TO PUBLIC
USING (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND has_library_access_with_public(f.user_id, f.shared_with_public, ARRAY['can_view_food_library', 'can_manage_diary'])
  )
);
-- Food variants are library data: only the owner of the parent food may write
-- them. Delegates (even can_manage_diary) get read-only access via select_policy
-- so they can pick serving sizes while logging, but cannot mutate the library.
CREATE POLICY modify_policy ON public.food_variants FOR ALL TO PUBLIC
USING (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND authenticated_user_id() = f.user_id
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND authenticated_user_id() = f.user_id
  )
);

-- meal_foods is polymorphic: a row references either a food (item_type='food')
-- or another meal (item_type='meal', a reusable sub-meal). Read access follows
-- the parent meal. Write access requires the caller owns the parent meal AND the
-- referenced ingredient is accessible to them: a food they can view, or a child
-- meal they have library access to (prevents linking a meal you cannot see).
CREATE POLICY select_policy ON public.meal_foods FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND has_library_access_with_public(m.user_id, m.is_public, ARRAY['can_view_food_library', 'can_manage_diary'])));
CREATE POLICY modify_policy ON public.meal_foods FOR ALL TO PUBLIC
USING (
  EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND authenticated_user_id() = m.user_id)
)
WITH CHECK (
  EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND authenticated_user_id() = m.user_id)
  AND (
    (meal_foods.food_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_foods.food_id))
    OR
    (meal_foods.child_meal_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.meals cm WHERE cm.id = meal_foods.child_meal_id AND has_library_access_with_public(cm.user_id, cm.is_public, ARRAY['can_view_food_library', 'can_manage_diary'])))
  )
);

CREATE POLICY owner_policy ON public.meal_plan_template_assignments FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.meal_plan_templates mpt WHERE mpt.id = meal_plan_template_assignments.template_id AND has_diary_access(mpt.user_id)) AND
       (((item_type = 'food') AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_plan_template_assignments.food_id)) OR
        ((item_type = 'meal') AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_plan_template_assignments.meal_id))))
WITH CHECK (EXISTS (SELECT 1 FROM public.meal_plan_templates mpt WHERE mpt.id = meal_plan_template_assignments.template_id AND has_diary_access(mpt.user_id)) AND
           (((item_type = 'food') AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_plan_template_assignments.food_id)) OR
            ((item_type = 'meal') AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_plan_template_assignments.meal_id))));

CREATE POLICY owner_policy ON public.workout_plan_assignment_sets FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_plan_template_assignments wpta WHERE wpta.id = workout_plan_assignment_sets.assignment_id))
WITH CHECK (EXISTS (SELECT 1 FROM public.workout_plan_template_assignments wpta WHERE wpta.id = workout_plan_assignment_sets.assignment_id));

CREATE POLICY owner_policy ON public.workout_plan_template_assignments FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_plan_templates wpt WHERE wpt.id = workout_plan_template_assignments.template_id AND has_diary_access(wpt.user_id)))
WITH CHECK (EXISTS (SELECT 1 FROM public.workout_plan_templates wpt WHERE wpt.id = workout_plan_template_assignments.template_id AND has_diary_access(wpt.user_id)));

CREATE POLICY select_policy ON public.workout_preset_exercise_sets FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_preset_exercises wpe WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id));
CREATE POLICY modify_policy ON public.workout_preset_exercise_sets FOR ALL TO PUBLIC
USING (EXISTS (
  SELECT 1 FROM public.workout_preset_exercises wpe
  JOIN public.workout_presets wp ON wp.id = wpe.workout_preset_id
  WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id
    AND authenticated_user_id() = wp.user_id
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.workout_preset_exercises wpe
  JOIN public.workout_presets wp ON wp.id = wpe.workout_preset_id
  WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id
    AND authenticated_user_id() = wp.user_id
));

CREATE POLICY select_policy ON public.workout_preset_exercises FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_presets wp WHERE wp.id = workout_preset_exercises.workout_preset_id));
CREATE POLICY modify_policy ON public.workout_preset_exercises FOR ALL TO PUBLIC
USING (EXISTS (
  SELECT 1 FROM public.workout_presets wp
  WHERE wp.id = workout_preset_exercises.workout_preset_id
    AND authenticated_user_id() = wp.user_id
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.workout_presets wp
  WHERE wp.id = workout_preset_exercises.workout_preset_id
    AND authenticated_user_id() = wp.user_id
    -- A linked machine must belong to the preset's owner.
    AND (
      workout_preset_exercises.machine_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.gym_machines gm
        WHERE gm.id = workout_preset_exercises.machine_id
          AND gm.user_id = wp.user_id
      )
    )
));

-- Strictly Private (Tier 1)
SELECT create_owner_policy('user_ignored_updates');

-- Meal types: access if user_id is null (system) or if user has diary access
CREATE POLICY select_policy ON public.meal_types FOR SELECT TO PUBLIC
USING (user_id IS NULL OR has_diary_read_access(user_id));
CREATE POLICY modify_policy ON public.meal_types FOR ALL TO PUBLIC
USING (user_id = authenticated_user_id())
WITH CHECK (user_id = authenticated_user_id());

-- Activity details: access if linked exercise entry or preset entry is accessible
CREATE POLICY select_policy ON public.exercise_entry_activity_details FOR SELECT TO PUBLIC
USING (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_read_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_read_access(epe.user_id)))
);
CREATE POLICY modify_policy ON public.exercise_entry_activity_details FOR ALL TO PUBLIC
USING (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_access(epe.user_id)))
)
WITH CHECK (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_access(epe.user_id)))
);

-- Shared View-Only (Tier 2)
SELECT create_checkin_policy('fasting_logs');
SELECT create_diary_policy('user_meal_visibilities');
SELECT create_checkin_policy('sleep_need_calculations');
SELECT create_checkin_policy('daily_sleep_need');
-- Day classification is a sleep/wellness (check-in) feature, used only by the
-- sleep-science service. It must use the check-in policy so check-in delegates
-- can manage it; the previous diary policy was a misclassification.
SELECT create_checkin_policy('day_classification_cache');
-- Onboarding data/status: delegates can read (to avoid repeated onboarding prompts when viewing
-- another user's diary) but only the account owner can submit or reset their own onboarding.
CREATE POLICY select_policy ON public.onboarding_data FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.onboarding_data FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

CREATE POLICY select_policy ON public.onboarding_status FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.onboarding_status FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

-- Medications (Tier 3 - Delegate Writable with medications permission)
SELECT create_medication_policy('medications');
SELECT create_medication_policy('medication_schedules');
SELECT create_medication_policy('medication_entries');
SELECT create_medication_policy('medication_pens');
SELECT create_medication_policy('injection_entries');
SELECT create_medication_policy('medication_titration_steps');

-- Symptoms (Tier 3 - Delegate Writable with symptoms permission)
SELECT create_symptom_policy('user_custom_symptoms');
SELECT create_symptom_policy('user_symptom_options');
SELECT create_symptom_policy('symptom_entry_treatments');
SELECT create_symptom_policy('symptom_entry_photos');
SELECT create_symptom_policy('symptom_free_days');

-- symptom_entries also stores cycle-hub symptoms (source = 'cycle'). Cycle data
-- is owner-only (Tier 1), so those rows are hidden from every delegate even
-- when the delegate holds the symptoms permission.
DROP POLICY IF EXISTS select_policy ON public.symptom_entries;
DROP POLICY IF EXISTS modify_policy ON public.symptom_entries;
CREATE POLICY select_policy ON public.symptom_entries FOR SELECT TO PUBLIC
USING (has_symptom_read_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id));
CREATE POLICY modify_policy ON public.symptom_entries FOR ALL TO PUBLIC
USING (has_symptom_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id))
WITH CHECK (has_symptom_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id));

-- Medications Display Preferences (Tier 2 - Owner-Only Write, Delegate Read)
CREATE POLICY select_policy ON public.user_medication_display_preferences FOR SELECT TO PUBLIC USING (has_medication_read_access(user_id));
CREATE POLICY modify_policy ON public.user_medication_display_preferences FOR ALL TO PUBLIC USING (authenticated_user_id() = user_id) WITH CHECK (authenticated_user_id() = user_id);

-- MCP OAuth tables (system/internal). Better Auth and the explicit OAuth
-- repositories use the owner pool, which bypasses RLS. Deny the app role so
-- signing keys, client secrets, grants, and tokens can never be reached by a
-- user-scoped query even if a future GRANT is too broad.
CREATE POLICY deny_all_policy ON public.jwks FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_resource FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client_resource FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_refresh_token FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_access_token FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_consent FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_authorization_revocation FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client_assertion FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Passkey registration tickets (Tier 3 - system/internal). These short-lived,
-- single-use rows are only ever read/written by getSystemClient (which bypasses
-- RLS). Deny the app role entirely as defense-in-depth so a stray GRANT can
-- never expose session material to user-scoped queries.
CREATE POLICY deny_all_policy ON public.passkey_registration_tickets FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Open Food Facts product-read rate limit (Tier 1 - system/internal). The
-- singleton contains only cross-instance lease/cooldown state and is accessed
-- via getSystemClient. User-scoped and delegated queries must never mutate it.
CREATE POLICY deny_all_policy ON public.openfoodfacts_product_read_rate_limit FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Sign-in rate limit counters (Tier 1 - system/internal). Better Auth uses its
-- own owner pool, which bypasses RLS; the rows hold client addresses, so the
-- app role is denied entirely.
CREATE POLICY deny_all_policy ON public.rate_limit FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Challenges (Tier 2 - member-read, server-write). Joining is the consent:
-- members read the challenge, its members' display names, scores, workout
-- cards, results and rules log, and nothing else of each other. Rows are
-- written only by the server's owner pool after the service has checked
-- membership and the host role in code, so the app role gets no write policy.
-- Family delegation does not apply: is_challenge_member checks the signed-in
-- person only.
CREATE POLICY select_policy ON public.challenges FOR SELECT TO PUBLIC
USING (is_challenge_member(id));
CREATE POLICY select_policy ON public.challenge_members FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_daily_scores FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_activity_cards FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_results FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_rule_changes FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
-- The score queue is internal to the score job (and its trigger).
CREATE POLICY deny_all_policy ON public.challenge_score_queue FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- R14 Batch 1 Production Tables (R14-F01..R14-F05): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.r14_f01_nutrition_logs FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f01_usage_ledger FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f02_workout_plans FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f02_plan_exercises FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f03_wearable_sync_jobs FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f04_biometric_readiness FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f05_coach_client_portals FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f05_portal_policies FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 2 Production Tables (R14-F06..R14-F10): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.r14_f06_habit_streaks FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f07_offline_workout_sync FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f08_zk_health_vault FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f09_rebac_policies FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f10_ai_routing_traces FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 3 Production Tables (R14-F11..R14-F15): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.r14_f11_telemetry_slo_windows FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f12_mcp_tool_invocations FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f13_cloudevents_outbox FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f14_search_sync_checkpoints FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f15_ci_quality_snapshots FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 4 Production Tables (R14-F16..R14-F20): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.r14_f16_api_key_grants FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f17_storage_partition_catalog FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f18_security_audit_ledger FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f19_onboarding_progress FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.r14_f20_billing_entitlements FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 5 Production Tables (R14-F21..R14-F25): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_perf_benchmark_runs_f21 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_collab_crdt_snapshots_f22 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_report_schedules_f23 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_document_export_jobs_f24 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_experiment_assignments_f25 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 6 Production Tables (R14-F26..R14-F30): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_comms_delivery_log_f26 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_enterprise_scim_sync_f27 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_graph_sync_entities_f28 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_audio_media_sessions_f29 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_ocr_extraction_jobs_f30 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 7 Production Tables (R14-F31..R14-F35): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_deployment_release_meta_f31 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_installed_extensions_f32 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_i18n_override_bundles_f33 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_mobile_sync_cursors_f34 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_autonomous_agent_runs_f35 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 8 Production Tables (R14-F36..R14-F40): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_regional_shard_directory_f36 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_ecosystem_federation_links_f37 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_standalone_web_profiles_f38 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_desktop_sync_sessions_f39 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_platform_integration_bindings_f40 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 9 Production Tables (R14-F41..R14-F45): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_kalman_tdee_estimates_f41 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_wearable_hub_syncs_f42 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_readiness_strain_scores_f43 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_barcode_label_scans_f44 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_multimodal_meal_logs_f45 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 10 Production Tables (R14-F46..R14-F50): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_grocery_meal_plans_f46 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_hypertrophy_deload_plans_f47 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_endurance_race_models_f48 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_trainer_coach_rosters_f49 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_corporate_challenges_f50 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 11 Production Tables (R14-F51..R14-F55): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_hr_wellness_roi_f51 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_cycle_synced_plans_f52 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_healthspan_scores_f53 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_fhir_r4_exports_f54 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_offline_sqlite_syncs_f55 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 12 Production Tables (R14-F56..R14-F60): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_cgm_biomarker_overlays_f56 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_voice_gym_sessions_f57 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_barbell_form_sessions_f58 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_cbt_habit_loops_f59 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_family_pod_plans_f60 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 13 Production Tables (R14-F61..R14-F65): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_client_progress_packs_f61 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_hris_sso_provisioning_f62 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_wellness_stipend_ledger_f63 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_pt_webrtc_sessions_f64 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_circadian_sleep_plans_f65 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 14 Production Tables (R14-F66..R14-F70): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_fit_wrapped_reels_f66 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_regional_cuisine_graph_f67 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_menu_macro_recs_f68 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_glp1_protein_guard_f69 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_injury_substitutions_f70 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 15 Production Tables (R14-F71..R14-F75): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_sovereign_packs_f71 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_retention_experiments_f72 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_coach_marketplace_f73 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_wellness_mcp_grants_f74 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_hydration_sweat_models_f75 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());

-- R14 Batch 16 Production Tables (R14-F76..R14-F80): strict tenant isolation.
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_whitelabel_gyms_f76 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_population_benchmarks_f77 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_ergonomic_microbreaks_f78 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_openweight_economics_f79 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());
CREATE POLICY tenant_isolation_policy ON public.rj_sparky_fitness_autonomous_nl_exec_f80 FOR ALL TO PUBLIC
USING (tenant_id = authenticated_user_id()) WITH CHECK (tenant_id = authenticated_user_id());


-- A delegate must be the signed-in actor, on the selected profile, and have
-- a grant authored by that profile. A denial or an unevaluated caveat wins.
-- Policies for grants themselves remain owner-only.
CREATE OR REPLACE FUNCTION public.r14_has_delegation(target uuid, feature_id text, writing boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT target = public.current_user_id()
     AND feature_id IN ('f05', 'f49', 'f61', 'f64')
     AND COALESCE(bool_or(effect = 'allow' AND caveat = '{}'::jsonb AND
                  (relation = 'write' OR (NOT writing AND relation = 'read'))), false)
     AND NOT COALESCE(bool_or(effect = 'deny'), false)
  FROM public.r14_f09_rebac_policies
  WHERE tenant_id = target AND subject_id = public.authenticated_user_id()::text
    AND object_type = 'fitness_feature' AND object_id = feature_id
    AND subject_type = 'user' AND created_by = target
    AND relation IN ('read', 'write') AND status = 'active' AND deleted_at IS NULL;
$fn$;

CREATE POLICY tenant_isolation_policy ON public.r14_runtime_limits FOR ALL
  USING (tenant_id = authenticated_user_id() OR public.r14_has_delegation(tenant_id, feature, false))
  WITH CHECK (tenant_id = authenticated_user_id() OR public.r14_has_delegation(tenant_id, feature, false));
CREATE POLICY r14_grant_read ON public.r14_f05_coach_client_portals FOR SELECT
  USING (public.r14_has_delegation(tenant_id, 'f05', false));
CREATE POLICY r14_grant_write ON public.r14_f05_coach_client_portals FOR ALL
  USING (public.r14_has_delegation(tenant_id, 'f05', true))
  WITH CHECK (public.r14_has_delegation(tenant_id, 'f05', true));
CREATE POLICY r14_grant_read ON public.r14_f05_portal_policies FOR SELECT
  USING (public.r14_has_delegation(tenant_id, 'f05', false));
CREATE POLICY r14_grant_write ON public.r14_f05_portal_policies FOR ALL
  USING (public.r14_has_delegation(tenant_id, 'f05', true))
  WITH CHECK (public.r14_has_delegation(tenant_id, 'f05', true));
CREATE POLICY r14_grant_read ON public.rj_sparky_fitness_trainer_coach_rosters_f49 FOR SELECT
  USING (public.r14_has_delegation(tenant_id, 'f49', false));
CREATE POLICY r14_grant_write ON public.rj_sparky_fitness_trainer_coach_rosters_f49 FOR ALL
  USING (public.r14_has_delegation(tenant_id, 'f49', true))
  WITH CHECK (public.r14_has_delegation(tenant_id, 'f49', true));
CREATE POLICY r14_grant_read ON public.rj_sparky_fitness_client_progress_packs_f61 FOR SELECT
  USING (public.r14_has_delegation(tenant_id, 'f61', false));
CREATE POLICY r14_grant_write ON public.rj_sparky_fitness_client_progress_packs_f61 FOR ALL
  USING (public.r14_has_delegation(tenant_id, 'f61', true))
  WITH CHECK (public.r14_has_delegation(tenant_id, 'f61', true));
CREATE POLICY r14_grant_read ON public.rj_sparky_fitness_pt_webrtc_sessions_f64 FOR SELECT
  USING (public.r14_has_delegation(tenant_id, 'f64', false));
CREATE POLICY r14_grant_write ON public.rj_sparky_fitness_pt_webrtc_sessions_f64 FOR ALL
  USING (public.r14_has_delegation(tenant_id, 'f64', true))
  WITH CHECK (public.r14_has_delegation(tenant_id, 'f64', true));
