-- =============================================================================
-- Migration: 20261129200004_prevent_stale_upsert_resurrection.sql
-- Description: Prevent stale UPSERTs from silently resurrecting server-deleted
--              entities when p_expected_server_revision > 0 and v_current_rev IS NULL,
--              require non-null non-negative expected revisions, and harden OCC
--              checks with IS DISTINCT FROM.
-- =============================================================================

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

    -- Enforce ownership and entity identity: Force payload user_id and id to match authenticated context and target entity
    p_payload := pg_catalog.jsonb_set(COALESCE(p_payload, '{}'::jsonb), '{user_id}', pg_catalog.to_jsonb(v_user_id));
    p_payload := pg_catalog.jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id));

    -- Query current server revision
    EXECUTE pg_catalog.format('SELECT server_revision FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name)
    INTO v_current_rev
    USING p_entity_id, v_user_id;

    -- Operation: UPSERT
    IF p_operation = 'UPSERT' THEN
        -- Case A: Entity does not exist on server
        IF v_current_rev IS NULL THEN
            -- Guard against silent resurrection or partial-payload crash when client expected an existing revision (> 0)
            IF p_expected_server_revision > 0 THEN
                -- Do NOT record conflict in core_sync_operations so client can resolve and retry cleanly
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

            -- Validate all keys in payload strictly against allowed insert list
            FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_payload) LOOP
                IF v_key IN ('id', 'user_id', 'server_revision') THEN
                    NULL; -- Procedurally handled
                ELSIF v_key IN ('created_at', 'updated_at') THEN
                    RAISE EXCEPTION 'System-managed column % cannot be specified on insert for table %', v_key, p_table_name USING ERRCODE = '42501';
                ELSIF NOT (v_key = ANY(v_allowed_insert)) THEN
                    RAISE EXCEPTION 'Unrecognized column % for table %', v_key, p_table_name USING ERRCODE = '42703';
                END IF;
            END LOOP;

            -- Force system ownership keys into p_payload
            p_payload := pg_catalog.jsonb_set(p_payload, '{user_id}', pg_catalog.to_jsonb(v_user_id));
            p_payload := pg_catalog.jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id));

            -- Extract client-writable columns present in p_payload
            SELECT pg_catalog.string_agg(pg_catalog.quote_ident(col), ', ')
            INTO v_cols
            FROM pg_catalog.unnest(v_allowed_insert) AS col
            WHERE (p_payload ? col);

            -- Construct complete insert column list (id and user_id are guaranteed)
            v_insert_cols := 'id, user_id' || COALESCE(', ' || v_cols, '');

            -- Execute dynamic insert (omitted columns automatically receive PostgreSQL defaults)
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
            -- Case B: Entity exists -> Verify Expected Server Revision (OCC Check)
            IF v_current_rev IS DISTINCT FROM p_expected_server_revision THEN
                -- OCC Conflict! Fetch current server state and return without modifying
                EXECUTE pg_catalog.format('SELECT pg_catalog.to_jsonb(public.%I.*) FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name, p_table_name)
                INTO v_result
                USING p_entity_id, v_user_id;

                -- Do NOT record conflict in core_sync_operations so client can retry with resolved revision
                RETURN pg_catalog.jsonb_build_object(
                    'status', 'CONFLICT',
                    'message', 'Stale server revision on UPSERT',
                    'entity_id', p_entity_id,
                    'current_server_revision', v_current_rev,
                    'expected_server_revision', p_expected_server_revision,
                    'server_data', v_result
                );
            END IF;

            -- Validate all keys in update payload strictly
            FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_payload) LOOP
                IF v_key IN ('id', 'user_id') THEN
                    NULL; -- Identity validated above
                ELSIF v_key IN ('server_revision', 'created_at', 'updated_at') OR v_key = ANY(v_immutable_update) THEN
                    RAISE EXCEPTION 'Field % is immutable and cannot be updated on table %', v_key, p_table_name USING ERRCODE = '42501';
                ELSIF NOT (v_key = ANY(v_allowed_update)) THEN
                    RAISE EXCEPTION 'Unrecognized column % for table %', v_key, p_table_name USING ERRCODE = '42703';
                END IF;
            END LOOP;

            -- Extract client-writable columns present in p_payload
            SELECT pg_catalog.string_agg(pg_catalog.quote_ident(col), ', ')
            INTO v_cols
            FROM pg_catalog.unnest(v_allowed_update) AS col
            WHERE (p_payload ? col);

            -- Empty/no-op updates rejected without modifying row or incrementing revision
            IF v_cols IS NULL THEN
                RAISE EXCEPTION 'Mutation payload contains no valid client-writable fields for table %', p_table_name USING ERRCODE = '22023';
            END IF;

            -- Execute targeted partial update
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
        -- Case C: Entity does not exist -> Already deleted
        IF v_current_rev IS NULL THEN
            v_result := pg_catalog.jsonb_build_object(
                'status', 'SUCCESS',
                'action', 'ALREADY_DELETED',
                'entity_id', p_entity_id
            );
        ELSIF v_current_rev IS DISTINCT FROM p_expected_server_revision THEN
            -- Stale Delete Attempt -> Conflict detected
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
            -- Expected revision matches -> Execute delete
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

    -- Record successful operation in deduplication table atomically
    INSERT INTO public.core_sync_operations (operation_id, user_id, operation_type, entity_type, entity_id, processing_result)
    VALUES (p_operation_id, v_user_id, p_operation, p_table_name, p_entity_id, v_result);

    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) IS 'Atomic OCC update, anti-resurrection check on deleted entities, and idempotent operation deduplication with strict column allowlists.';

REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) TO authenticated;

DO $$
BEGIN
    IF pg_catalog.has_function_privilege('public', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: PUBLIC retains EXECUTE privilege on apply_entity_mutation';
    END IF;
    IF pg_catalog.has_function_privilege('anon', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: anon retains EXECUTE privilege on apply_entity_mutation';
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: authenticated lacks EXECUTE privilege on apply_entity_mutation';
    END IF;
END;
$$;
