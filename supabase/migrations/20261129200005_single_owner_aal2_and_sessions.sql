-- =============================================================================
-- Migration: 20261129200005_single_owner_aal2_and_sessions.sql
-- Description: Enforce AAL2 assurance in RLS and apply_entity_mutation when the
--              owner has a verified MFA factor enrolled, and expose safe
--              read-only active session visibility over native auth.sessions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Assurance Helper: Requires AAL2 whenever the user has >= 1 verified factor
--    in auth.mfa_factors (zero lockout for pre-MFA sessions while strictly
--    blocking AAL1 bypasses once TOTP MFA is enrolled).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_required_auth_assurance()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        auth.uid() IS NOT NULL
        AND (
            COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
            OR NOT EXISTS (
                SELECT 1
                FROM auth.mfa_factors f
                WHERE f.user_id = auth.uid()
                  AND f.status = 'verified'
            )
        );
$$;

COMMENT ON FUNCTION public.has_required_auth_assurance() IS 'Returns TRUE when authenticated with aal2, or before any verified MFA factor is enrolled.';

REVOKE ALL ON FUNCTION public.has_required_auth_assurance() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_required_auth_assurance() FROM anon;
GRANT EXECUTE ON FUNCTION public.has_required_auth_assurance() TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Native Active-Session Visibility RPC (Reads auth.sessions; never exposes
--    refresh token secrets or creates custom device-registration tables).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_active_sessions()
RETURNS TABLE (
    session_id UUID,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ,
    aal TEXT,
    user_agent TEXT,
    ip_address TEXT,
    is_current BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_current_session_raw TEXT := NULLIF(auth.jwt() ->> 'session_id', '');
    v_current_session_id UUID;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    IF NOT public.has_required_auth_assurance() THEN
        RAISE EXCEPTION 'MFA assurance level aal2 required' USING ERRCODE = '42501';
    END IF;

    BEGIN
        v_current_session_id := v_current_session_raw::UUID;
    EXCEPTION WHEN invalid_text_representation THEN
        v_current_session_id := NULL;
    END;

    RETURN QUERY
    SELECT
        s.id AS session_id,
        s.created_at,
        s.updated_at,
        s.aal::TEXT AS aal,
        s.user_agent,
        pg_catalog.host(s.ip) AS ip_address,
        (v_current_session_id IS NOT NULL AND s.id = v_current_session_id) AS is_current
    FROM auth.sessions s
    WHERE s.user_id = v_user_id
      AND (s.not_after IS NULL OR s.not_after > pg_catalog.now())
    ORDER BY COALESCE(s.updated_at, s.created_at) DESC NULLS LAST;
END;
$$;

COMMENT ON FUNCTION public.get_my_active_sessions() IS 'Lists active Supabase Auth sessions for the authenticated owner without exposing token secrets.';

REVOKE ALL ON FUNCTION public.get_my_active_sessions() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_active_sessions() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_active_sessions() TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Restrictive AAL2 Policies on User-Owned Tables (AND-combined with existing
--    owner policies; never weakens existing tenant ownership isolation).
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_table TEXT;
    v_policy_name TEXT;
    v_tables TEXT[] := ARRAY[
        'core_profiles',
        'core_user_settings',
        'core_projects',
        'core_project_goals',
        'core_milestones',
        'core_milestone_assessments',
        'core_project_documents',
        'core_document_snapshots',
        'core_daily_plans',
        'core_tasks',
        'core_knowledge_sources',
        'core_knowledge_items',
        'core_knowledge_relations',
        'core_day_records',
        'core_day_record_corrections',
        'core_period_reviews',
        'core_review_bottlenecks',
        'core_review_improvements',
        'core_forecast_snapshots',
        'core_report_shares',
        'core_task_knowledge_links',
        'core_sync_operations',
        'intelligence_domains',
        'intelligence_subjects',
        'intelligence_topics',
        'intelligence_learning_questions',
        'intelligence_learning_sessions',
        'intelligence_knowledge_units',
        'intelligence_knowledge_revisions',
        'intelligence_sources',
        'intelligence_evidence',
        'intelligence_relationships',
        'intelligence_application_records',
        'intelligence_capture_inbox',
        'intelligence_learning_context',
        'intelligence_session_questions',
        'intelligence_session_kus',
        'intelligence_session_sources',
        'intelligence_application_kus'
    ];
BEGIN
    FOREACH v_table IN ARRAY v_tables LOOP
        v_policy_name := v_table || '_aal2_restrictive';
        EXECUTE pg_catalog.format('DROP POLICY IF EXISTS %I ON public.%I', v_policy_name, v_table);
        EXECUTE pg_catalog.format(
            'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.has_required_auth_assurance()) WITH CHECK (public.has_required_auth_assurance())',
            v_policy_name,
            v_table
        );
    END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Update apply_entity_mutation to enforce AAL2 assurance when MFA is enrolled
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_entity_mutation(
    p_operation_id UUID,
    p_table_name TEXT,
    p_entity_id UUID,
    p_expected_server_revision INT,
    p_operation TEXT,
    p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_existing_op RECORD;
    v_current_rev INT;
    v_result JSONB;
    v_allowed_insert TEXT[];
    v_allowed_update TEXT[];
    v_immutable_update TEXT[];
    v_key TEXT;
    v_cols TEXT;
    v_insert_cols TEXT;
BEGIN
    -- Authenticated session required
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    -- Require AAL2 assurance once verified MFA factor is enrolled
    IF NOT public.has_required_auth_assurance() THEN
        RAISE EXCEPTION 'MFA assurance level aal2 required for cloud mutations' USING ERRCODE = '42501';
    END IF;

    -- Require explicit non-negative expected revision to prevent SQL NULL OCC bypass
    IF p_expected_server_revision IS NULL OR p_expected_server_revision < 0 THEN
        RAISE EXCEPTION 'p_expected_server_revision must be a non-negative integer' USING ERRCODE = '22023';
    END IF;

    -- Idempotency Check: Return previously processed result if operation ID already recorded for this user
    SELECT * INTO v_existing_op
    FROM public.core_sync_operations
    WHERE operation_id = p_operation_id AND user_id = v_user_id;

    IF v_existing_op.operation_id IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object(
            'status', 'DUPLICATE',
            'message', 'Operation already processed',
            'operation_id', p_operation_id,
            'result', v_existing_op.processing_result
        );
    END IF;

    -- Strict Whitelist of Mutatable Tables & Explicit Allowed Columns
    CASE p_table_name
        WHEN 'core_projects' THEN
            v_allowed_insert := ARRAY['name', 'priority_id', 'status', 'lifecycle_phase', 'objective', 'target_date', 'budget', 'is_archived', 'version'];
            v_allowed_update := ARRAY['name', 'priority_id', 'status', 'lifecycle_phase', 'objective', 'target_date', 'budget', 'is_archived', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_project_goals' THEN
            v_allowed_insert := ARRAY['project_id', 'text', 'metrics', 'target_deadline', 'status', 'achievement_evidence', 'superseded_by_id', 'transition_reason', 'notes', 'resolved_at', 'version'];
            v_allowed_update := ARRAY['project_id', 'text', 'metrics', 'target_deadline', 'status', 'achievement_evidence', 'superseded_by_id', 'transition_reason', 'notes', 'resolved_at', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_milestones' THEN
            v_allowed_insert := ARRAY['project_id', 'title', 'objective', 'metrics', 'deadline', 'status', 'order_index', 'is_primary_active', 'completed_at', 'version'];
            v_allowed_update := ARRAY['project_id', 'title', 'objective', 'metrics', 'deadline', 'status', 'order_index', 'is_primary_active', 'completed_at', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_project_documents' THEN
            v_allowed_insert := ARRAY['project_id', 'doc_type', 'title', 'content_markdown', 'version'];
            v_allowed_update := ARRAY['project_id', 'doc_type', 'title', 'content_markdown', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_daily_plans' THEN
            v_allowed_insert := ARRAY['plan_date', 'day_type', 'energy_rating', 'planned_hours', 'morning_notes', 'evening_notes', 'alignment_score', 'status', 'version'];
            v_allowed_update := ARRAY['day_type', 'energy_rating', 'planned_hours', 'morning_notes', 'evening_notes', 'alignment_score', 'status', 'version'];
            v_immutable_update := ARRAY['plan_date'];

        WHEN 'core_tasks' THEN
            v_allowed_insert := ARRAY['plan_id', 'project_id', 'milestone_id', 'title', 'priority', 'status', 'planned_duration_minutes', 'elapsed_duration_seconds', 'focus_score', 'notes', 'order_index', 'completed_at', 'is_archived', 'version'];
            v_allowed_update := ARRAY['plan_id', 'project_id', 'milestone_id', 'title', 'priority', 'status', 'planned_duration_minutes', 'elapsed_duration_seconds', 'focus_score', 'notes', 'order_index', 'completed_at', 'is_archived', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_knowledge_sources' THEN
            v_allowed_insert := ARRAY['title', 'author', 'source_type', 'url', 'publication_date', 'notes', 'version'];
            v_allowed_update := ARRAY['title', 'author', 'source_type', 'url', 'publication_date', 'notes', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'core_knowledge_items' THEN
            v_allowed_insert := ARRAY['slug', 'title', 'summary', 'content_markdown', 'knowledge_type', 'source_authority', 'lifecycle_state', 'source_reference_id', 'source_uri', 'superseded_by_id', 'raw_legacy_format', 'raw_legacy_type', 'raw_legacy_confidence', 'unmapped', 'tags', 'is_archived', 'version'];
            v_allowed_update := ARRAY['title', 'summary', 'content_markdown', 'knowledge_type', 'source_authority', 'lifecycle_state', 'source_reference_id', 'source_uri', 'superseded_by_id', 'raw_legacy_format', 'raw_legacy_type', 'raw_legacy_confidence', 'unmapped', 'tags', 'is_archived', 'version'];
            v_immutable_update := ARRAY['slug'];

        WHEN 'core_day_records' THEN
            v_allowed_insert := ARRAY['record_date', 'planned_minutes', 'actual_minutes', 'deep_work_minutes', 'sleep_score', 'mood_score', 'energy_score', 'shutdown_completed', 'reflections', 'blockers_encountered', 'metrics', 'version'];
            v_allowed_update := ARRAY['planned_minutes', 'actual_minutes', 'deep_work_minutes', 'sleep_score', 'mood_score', 'energy_score', 'shutdown_completed', 'reflections', 'blockers_encountered', 'metrics', 'version'];
            v_immutable_update := ARRAY['record_date'];

        WHEN 'core_period_reviews' THEN
            v_allowed_insert := ARRAY['period_id', 'period_type', 'start_date', 'end_date', 'planned_minutes', 'actual_minutes', 'deep_work_minutes', 'adherence_rate', 'score', 'summary_markdown', 'learnings_summary', 'status', 'version'];
            v_allowed_update := ARRAY['start_date', 'end_date', 'planned_minutes', 'actual_minutes', 'deep_work_minutes', 'adherence_rate', 'score', 'summary_markdown', 'learnings_summary', 'status', 'version'];
            v_immutable_update := ARRAY['period_id', 'period_type'];

        WHEN 'core_user_settings' THEN
            v_allowed_insert := ARRAY['theme', 'timer_enabled', 'notifications_enabled', 'default_view', 'default_day_type', 'week_start_day', 'day_type_hours', 'constraints', 'review_default_period', 'version'];
            v_allowed_update := ARRAY['theme', 'timer_enabled', 'notifications_enabled', 'default_view', 'default_day_type', 'week_start_day', 'day_type_hours', 'constraints', 'review_default_period', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'intelligence_domains' THEN
            v_allowed_insert := ARRAY['foundation_id', 'name', 'description', 'version'];
            v_allowed_update := ARRAY['name', 'description', 'version'];
            v_immutable_update := ARRAY['foundation_id'];

        WHEN 'intelligence_subjects' THEN
            v_allowed_insert := ARRAY['domain_id', 'name', 'description', 'version'];
            v_allowed_update := ARRAY['domain_id', 'name', 'description', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'intelligence_topics' THEN
            v_allowed_insert := ARRAY['subject_id', 'name', 'description', 'version'];
            v_allowed_update := ARRAY['subject_id', 'name', 'description', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'intelligence_learning_sessions' THEN
            v_allowed_insert := ARRAY['start_time', 'end_time', 'duration_seconds', 'focus_notes', 'version'];
            v_allowed_update := ARRAY['start_time', 'end_time', 'duration_seconds', 'focus_notes', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'intelligence_knowledge_units' THEN
            v_allowed_insert := ARRAY['topic_id', 'title', 'statement', 'confidence_score', 'version'];
            v_allowed_update := ARRAY['topic_id', 'title', 'statement', 'confidence_score', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        WHEN 'intelligence_sources' THEN
            v_allowed_insert := ARRAY['title', 'author', 'source_type', 'url', 'publication_date', 'reliability_score', 'notes', 'version'];
            v_allowed_update := ARRAY['title', 'author', 'source_type', 'url', 'publication_date', 'reliability_score', 'notes', 'version'];
            v_immutable_update := ARRAY[]::TEXT[];

        ELSE
            RAISE EXCEPTION 'Target table % not permitted for generic mutation', p_table_name USING ERRCODE = '42501';
    END CASE;

    -- Enforce ownership and entity identity
    p_payload := pg_catalog.jsonb_set(COALESCE(p_payload, '{}'::jsonb), '{user_id}', pg_catalog.to_jsonb(v_user_id));
    p_payload := pg_catalog.jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id));

    -- Query current server revision
    EXECUTE pg_catalog.format('SELECT server_revision FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name)
    INTO v_current_rev
    USING p_entity_id, v_user_id;

    -- Operation: UPSERT
    IF p_operation = 'UPSERT' THEN
        IF v_current_rev IS NULL THEN
            IF p_expected_server_revision > 0 THEN
                RETURN pg_catalog.jsonb_build_object(
                    'status', 'CONFLICT',
                    'reason', 'DELETED_ON_SERVER',
                    'message', 'Entity was deleted on server; stale update rejected to prevent resurrection',
                    'entity_id', p_entity_id,
                    'current_server_revision', NULL,
                    'expected_server_revision', p_expected_server_revision,
                    'server_data', NULL
                );
            END IF;

            FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_payload) LOOP
                IF v_key IN ('id', 'user_id', 'server_revision') THEN
                    NULL;
                ELSIF v_key IN ('created_at', 'updated_at') THEN
                    RAISE EXCEPTION 'System-managed column % cannot be specified on insert for table %', v_key, p_table_name USING ERRCODE = '42501';
                ELSIF NOT (v_key = ANY(v_allowed_insert)) THEN
                    RAISE EXCEPTION 'Unrecognized column % for table %', v_key, p_table_name USING ERRCODE = '42703';
                END IF;
            END LOOP;

            p_payload := pg_catalog.jsonb_set(p_payload, '{user_id}', pg_catalog.to_jsonb(v_user_id));
            p_payload := pg_catalog.jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id));

            SELECT pg_catalog.string_agg(pg_catalog.quote_ident(col), ', ')
            INTO v_cols
            FROM pg_catalog.unnest(v_allowed_insert) AS col
            WHERE (p_payload ? col);

            v_insert_cols := 'id, user_id' || COALESCE(', ' || v_cols, '');

            EXECUTE pg_catalog.format('
                INSERT INTO public.%I (%s)
                SELECT %s FROM pg_catalog.jsonb_populate_record(NULL::public.%I, $1)
                RETURNING pg_catalog.to_jsonb(public.%I.*)',
                p_table_name,
                v_insert_cols,
                v_insert_cols,
                p_table_name,
                p_table_name)
            INTO v_result
            USING p_payload;

            v_result := pg_catalog.jsonb_build_object('status', 'SUCCESS', 'action', 'CREATED', 'entity', v_result);

        ELSE
            IF v_current_rev IS DISTINCT FROM p_expected_server_revision THEN
                EXECUTE pg_catalog.format('SELECT pg_catalog.to_jsonb(public.%I.*) FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name, p_table_name)
                INTO v_result
                USING p_entity_id, v_user_id;

                RETURN pg_catalog.jsonb_build_object(
                    'status', 'CONFLICT',
                    'message', 'Stale server revision on UPSERT',
                    'entity_id', p_entity_id,
                    'current_server_revision', v_current_rev,
                    'expected_server_revision', p_expected_server_revision,
                    'server_data', v_result
                );
            END IF;

            FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_payload) LOOP
                IF v_key IN ('id', 'user_id') THEN
                    NULL;
                ELSIF v_key IN ('server_revision', 'created_at', 'updated_at') OR v_key = ANY(v_immutable_update) THEN
                    RAISE EXCEPTION 'Field % is immutable and cannot be updated on table %', v_key, p_table_name USING ERRCODE = '42501';
                ELSIF NOT (v_key = ANY(v_allowed_update)) THEN
                    RAISE EXCEPTION 'Unrecognized column % for table %', v_key, p_table_name USING ERRCODE = '42703';
                END IF;
            END LOOP;

            SELECT pg_catalog.string_agg(pg_catalog.quote_ident(col), ', ')
            INTO v_cols
            FROM pg_catalog.unnest(v_allowed_update) AS col
            WHERE (p_payload ? col);

            IF v_cols IS NULL THEN
                RAISE EXCEPTION 'Mutation payload contains no valid client-writable fields for table %', p_table_name USING ERRCODE = '22023';
            END IF;

            EXECUTE pg_catalog.format('
                UPDATE public.%I
                SET (%s) = (SELECT %s FROM pg_catalog.jsonb_populate_record(NULL::public.%I, $1)),
                    server_revision = server_revision + 1,
                    updated_at = pg_catalog.now()
                WHERE id = $2 AND user_id = $3
                RETURNING pg_catalog.to_jsonb(public.%I.*)',
                p_table_name,
                v_cols,
                v_cols,
                p_table_name,
                p_table_name)
            INTO v_result
            USING p_payload, p_entity_id, v_user_id;

            v_result := pg_catalog.jsonb_build_object('status', 'SUCCESS', 'action', 'UPDATED', 'entity', v_result);
        END IF;

    ELSIF p_operation = 'DELETE' THEN
        IF v_current_rev IS NULL THEN
            v_result := pg_catalog.jsonb_build_object(
                'status', 'SUCCESS',
                'action', 'ALREADY_DELETED',
                'entity_id', p_entity_id
            );
        ELSIF v_current_rev IS DISTINCT FROM p_expected_server_revision THEN
            EXECUTE pg_catalog.format('SELECT pg_catalog.to_jsonb(public.%I.*) FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name, p_table_name)
            INTO v_result
            USING p_entity_id, v_user_id;

            RETURN pg_catalog.jsonb_build_object(
                'status', 'CONFLICT',
                'message', 'Stale server revision on DELETE',
                'entity_id', p_entity_id,
                'current_server_revision', v_current_rev,
                'expected_server_revision', p_expected_server_revision,
                'server_data', v_result
            );
        ELSE
            EXECUTE pg_catalog.format('DELETE FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name)
            USING p_entity_id, v_user_id;

            v_result := pg_catalog.jsonb_build_object(
                'status', 'SUCCESS',
                'action', 'DELETED',
                'entity_id', p_entity_id
            );
        END IF;

    ELSE
        RAISE EXCEPTION 'Unsupported operation: %', p_operation USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.core_sync_operations (operation_id, user_id, operation_type, entity_type, entity_id, processing_result)
    VALUES (p_operation_id, v_user_id, p_operation, p_table_name, p_entity_id, v_result);

    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) IS 'Atomic OCC update, AAL2 MFA enforcement, anti-resurrection check, and idempotent deduplication.';

REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) TO authenticated;
