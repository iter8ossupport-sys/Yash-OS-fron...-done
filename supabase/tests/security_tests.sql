-- =============================================================================
-- Test Suite: supabase/tests/security_tests.sql
-- Description: Comprehensive pgTAP Security, OCC, Integrity & DAC Test Suite for Yash OS V0.1
-- Target: PostgreSQL 17 / Supabase CLI test runner (30 Tests)
-- =============================================================================

BEGIN;

-- Ensure pgTAP extension is available
CREATE EXTENSION IF NOT EXISTS pgtap;

-- Declare the TAP plan (36 tests)
SELECT plan(36);

CREATE OR REPLACE FUNCTION pg_temp.run_yash_os_security_tests()
RETURNS SETOF text
LANGUAGE plpgsql
AS $$
DECLARE
    v_founder_id UUID := '11111111-1111-1111-1111-111111111111'::UUID;
    v_intruder_id UUID := '22222222-2222-2222-2222-222222222222'::UUID;

    v_project_id UUID;
    v_plan_id UUID;
    v_task_id UUID;
    v_review_id UUID;
    v_item_id UUID;

    v_valid_token_raw TEXT := 'valid-test-token-string-99999999-high-entropy-sample';
    v_short_token_raw TEXT := 'short-token-123';
    v_revoked_token_raw TEXT := 'revoked-test-token-string-88888888-high-entropy-sample';
    v_expired_token_raw TEXT := 'expired-test-token-string-77777777-high-entropy-sample';

    v_op_id UUID := gen_random_uuid();
    v_occ_task_id UUID := gen_random_uuid();
    v_delete_task_id UUID := gen_random_uuid();
    v_cascade_project_id UUID := gen_random_uuid();
    v_cascade_task_id UUID := gen_random_uuid();
    v_conflict_op_id UUID := gen_random_uuid();
    v_extra_task_id UUID := gen_random_uuid();
    v_current_rev INT;

    v_error_caught BOOLEAN := FALSE;
    v_result JSONB;
    v_row_count INT;
    v_task_rec RECORD;
BEGIN
    -- Environment Setup: Create mock identities in core_profiles
    BEGIN
        INSERT INTO auth.users (id, email)
        VALUES 
            (v_founder_id, 'founder@yash-os.local'),
            (v_intruder_id, 'intruder@external.local')
        ON CONFLICT (id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    INSERT INTO public.core_profiles (id, name, email)
    VALUES 
        (v_founder_id, 'Yash (Founder)', 'founder@yash-os.local'),
        (v_intruder_id, 'Intruder User', 'intruder@external.local')
    ON CONFLICT (id) DO NOTHING;

    -- =========================================================================
    -- TEST 1: Owner Can Read Their Own Records
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    INSERT INTO public.core_projects (id, user_id, name, priority_id)
    VALUES (gen_random_uuid(), v_founder_id, 'Founder Strategic Project', 1)
    RETURNING id INTO v_project_id;

    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE id = v_project_id;
    RETURN NEXT is(v_row_count, 1, 'TEST 1: Owner can read their own records in core_projects.');

    -- =========================================================================
    -- TEST 2: Owner Cannot Read Another User's Records
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE id = v_project_id;
    RETURN NEXT is(v_row_count, 0, 'TEST 2: Intruder receives 0 rows when querying founder projects.');

    -- =========================================================================
    -- TEST 3: Owner Cannot Insert Another User's Records
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

    BEGIN
        INSERT INTO public.core_projects (id, user_id, name, priority_id)
        VALUES (gen_random_uuid(), v_founder_id, 'Intruder Injected Project', 1);
    EXCEPTION WHEN insufficient_privilege OR check_violation OR integrity_constraint_violation THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 3: Inserting records stamping another user_id blocked by RLS WITH CHECK.');

    -- =========================================================================
    -- TEST 4: Cross-User Parent-Child References Are Rejected (Composite FK)
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
    INSERT INTO public.core_daily_plans (id, user_id, plan_date, planned_hours)
    VALUES (gen_random_uuid(), v_founder_id, CURRENT_DATE, 8.0)
    RETURNING id INTO v_plan_id;

    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
    INSERT INTO public.core_daily_plans (id, user_id, plan_date, planned_hours)
    VALUES (gen_random_uuid(), v_intruder_id, CURRENT_DATE, 6.0);

    BEGIN
        INSERT INTO public.core_tasks (id, user_id, plan_id, project_id, title)
        VALUES (gen_random_uuid(), v_intruder_id, v_plan_id, v_project_id, 'Relational Hijack Task');
    EXCEPTION WHEN foreign_key_violation OR integrity_constraint_violation THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 4: Composite FK (project_id, user_id) structurally blocked linking to founder project.');

    -- =========================================================================
    -- TEST 5: Shared P3 Reference Data Follows Separate Policy
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    SELECT count(*) INTO v_row_count FROM public.intelligence_foundations;
    IF v_row_count >= 2 THEN
        v_error_caught := FALSE;
        BEGIN
            INSERT INTO public.intelligence_foundations (id, name, description)
            VALUES ('unauthorized_pillar', 'Fake', 'Description');
        EXCEPTION WHEN insufficient_privilege OR check_violation OR integrity_constraint_violation THEN
            v_error_caught := TRUE;
        END;

        RETURN NEXT ok(v_error_caught, 'TEST 5: Authenticated users can read foundations, but writes are blocked by RLS.');
    ELSE
        RETURN NEXT ok(FALSE, 'TEST 5 FAILED: Foundations seed data not visible to authenticated user!');
    END IF;

    -- =========================================================================
    -- TEST 6: Anonymous Users Cannot Read Private Application Tables
    -- =========================================================================
    v_error_caught := FALSE;
    IF has_table_privilege('anon', 'public.core_projects', 'SELECT') THEN
        RETURN NEXT ok(FALSE, 'TEST 6 FAILED: Role anon unexpectedly possesses SELECT privilege on core_projects!');
    ELSE
        SET LOCAL ROLE anon;
        SET LOCAL "request.jwt.claim.sub" = '';

        BEGIN
            SELECT count(*) INTO v_row_count FROM public.core_projects;
        EXCEPTION WHEN insufficient_privilege THEN
            v_error_caught := TRUE;
        END;

        RETURN NEXT ok(v_error_caught, 'TEST 6: Direct anonymous access to private core tables is strictly denied (insufficient_privilege).');
    END IF;

    -- Restore authenticated role
    RESET ROLE;

    -- =========================================================================
    -- TEST 7: Anonymous Report Sharing Returns Only Approved Fields
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    INSERT INTO public.core_period_reviews (id, user_id, period_id, period_type, start_date, end_date, summary_markdown, score)
    VALUES (gen_random_uuid(), v_founder_id, '2026-W48', 'weekly', CURRENT_DATE - 7, CURRENT_DATE, '# Executive Summary\nDeep work target achieved.', 0.92)
    RETURNING id INTO v_review_id;

    INSERT INTO public.core_report_shares (id, user_id, review_id, token_hash, is_active, expires_at)
    VALUES (
        gen_random_uuid(),
        v_founder_id,
        v_review_id,
        encode(digest(v_valid_token_raw, 'sha256'), 'hex'),
        TRUE,
        pg_catalog.now() + INTERVAL '30 days'
    );

    SET LOCAL ROLE anon;
    SET LOCAL "request.jwt.claim.sub" = '';

    v_result := public.get_shared_report(v_valid_token_raw);
    RETURN NEXT ok(
        (v_result->>'status') = 'SUCCESS' 
        AND (v_result->>'period_id') = '2026-W48' 
        AND (v_result ? 'summary_markdown') 
        AND NOT (v_result ? 'token_hash'),
        'TEST 7: Anonymous user resolved shared report with strictly allowlisted projection.'
    );

    -- =========================================================================
    -- TEST 8: Revoked Share Tokens Are Rejected
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
    INSERT INTO public.core_report_shares (id, user_id, review_id, token_hash, is_active, expires_at)
    VALUES (
        gen_random_uuid(),
        v_founder_id,
        v_review_id,
        encode(digest(v_revoked_token_raw, 'sha256'), 'hex'),
        FALSE, -- Revoked
        pg_catalog.now() + INTERVAL '30 days'
    );

    SET LOCAL ROLE anon;
    SET LOCAL "request.jwt.claim.sub" = '';
    BEGIN
        PERFORM public.get_shared_report(v_revoked_token_raw);
    EXCEPTION WHEN OTHERS THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 8: Revoked share token rejected by RPC.');

    -- =========================================================================
    -- TEST 9: Repeated Operation IDs Do Not Duplicate Mutations (Idempotency)
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    v_result := public.apply_entity_mutation(
        v_op_id,
        'core_tasks',
        v_occ_task_id,
        0,
        'UPSERT',
        jsonb_build_object(
            'id', v_occ_task_id,
            'user_id', v_founder_id,
            'plan_id', v_plan_id,
            'title', 'OCC Idempotency Task',
            'planned_duration_minutes', 45
        )
    );

    IF (v_result->>'status') != 'SUCCESS' THEN
        RETURN NEXT ok(FALSE, 'TEST 9 SETUP FAILED: First mutation failed');
    ELSE
        v_result := public.apply_entity_mutation(
            v_op_id,
            'core_tasks',
            v_occ_task_id,
            0,
            'UPSERT',
            jsonb_build_object(
                'id', v_occ_task_id,
                'user_id', v_founder_id,
                'plan_id', v_plan_id,
                'title', 'Duplicate Attempt',
                'planned_duration_minutes', 99
            )
        );

        RETURN NEXT is(v_result->>'status', 'DUPLICATE', 'TEST 9: Repeated operation ID returned DUPLICATE without re-applying mutation.');
    END IF;

    -- =========================================================================
    -- TEST 10: Stale Server Revisions Are Rejected on UPSERT (OCC Conflict)
    -- =========================================================================
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_occ_task_id,
        99, -- Wrong expected revision
        'UPSERT',
        jsonb_build_object(
            'id', v_occ_task_id,
            'title', 'Stale Update Attempt',
            'status', 'completed'
        )
    );

    RETURN NEXT ok(
        (v_result->>'status') = 'CONFLICT' AND (v_result ? 'current_server_revision'),
        'TEST 10: Stale expected revision on UPSERT triggered OCC CONFLICT.'
    );

    -- =========================================================================
    -- TEST 11: Junction Records Cannot Cross User Ownership Boundaries
    -- =========================================================================
    v_error_caught := FALSE;
    INSERT INTO public.core_knowledge_items (id, user_id, slug, title, knowledge_type, source_authority)
    VALUES (gen_random_uuid(), v_founder_id, 'first-principles', 'First Principles', 'Concept', 'Canonical')
    RETURNING id INTO v_item_id;

    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

    SELECT id INTO v_plan_id FROM public.core_daily_plans WHERE user_id = v_intruder_id LIMIT 1;
    INSERT INTO public.core_tasks (id, user_id, plan_id, title)
    VALUES (gen_random_uuid(), v_intruder_id, v_plan_id, 'Intruder Research Task')
    RETURNING id INTO v_task_id;

    BEGIN
        INSERT INTO public.core_task_knowledge_links (id, user_id, task_id, knowledge_item_id)
        VALUES (gen_random_uuid(), v_intruder_id, v_task_id, v_item_id);
    EXCEPTION WHEN foreign_key_violation OR integrity_constraint_violation THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 11: Composite FK in core_task_knowledge_links rejected cross-user knowledge association.');

    -- =========================================================================
    -- TEST 12: Stale DELETE Returns CONFLICT (OCC on DELETE)
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    SELECT id INTO v_plan_id FROM public.core_daily_plans WHERE user_id = v_founder_id LIMIT 1;

    -- Create task at revision 1
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_delete_task_id,
        0,
        'UPSERT',
        jsonb_build_object(
            'id', v_delete_task_id,
            'user_id', v_founder_id,
            'plan_id', v_plan_id,
            'title', 'Task To Delete',
            'planned_duration_minutes', 30
        )
    );

    -- Concurrent device updates task to revision 2
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_delete_task_id,
        1,
        'UPSERT',
        jsonb_build_object(
            'id', v_delete_task_id,
            'title', 'Task Updated by Device B'
        )
    );

    -- Offline device attempts to DELETE with stale expected revision = 1
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_delete_task_id,
        1, -- Stale revision
        'DELETE',
        jsonb_build_object('id', v_delete_task_id)
    );

    RETURN NEXT ok(
        (v_result->>'status') = 'CONFLICT' AND (v_result->>'message') LIKE '%DELETE%',
        'TEST 12: Stale expected revision on DELETE blocked with OCC CONFLICT.'
    );

    -- =========================================================================
    -- TEST 13: Valid DELETE Succeeds at Expected Revision
    -- =========================================================================
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_delete_task_id,
        2, -- Current revision
        'DELETE',
        jsonb_build_object('id', v_delete_task_id)
    );

    SELECT count(*) INTO v_row_count FROM public.core_tasks WHERE id = v_delete_task_id;
    RETURN NEXT ok(
        (v_result->>'status') = 'SUCCESS' AND (v_result->>'action') = 'DELETED' AND v_row_count = 0,
        'TEST 13: Valid DELETE succeeded and row was removed.'
    );

    -- =========================================================================
    -- TEST 14: Already-Deleted Entity Returns ALREADY_DELETED Cleanly
    -- =========================================================================
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_delete_task_id, -- Already deleted
        2,
        'DELETE',
        jsonb_build_object('id', v_delete_task_id)
    );

    RETURN NEXT ok(
        (v_result->>'status') = 'SUCCESS' AND (v_result->>'action') = 'ALREADY_DELETED',
        'TEST 14: Deleting nonexistent/already-deleted entity returns ALREADY_DELETED.'
    );

    -- =========================================================================
    -- TEST 15: Parent Deletion with Nullable Composite FK Sets Reference to NULL
    -- =========================================================================
    INSERT INTO public.core_projects (id, user_id, name, priority_id)
    VALUES (v_cascade_project_id, v_founder_id, 'Project To Cascade Delete', 1);

    INSERT INTO public.core_tasks (id, user_id, plan_id, project_id, title)
    VALUES (v_cascade_task_id, v_founder_id, v_plan_id, v_cascade_project_id, 'Task Under Project');

    -- Delete the parent project
    DELETE FROM public.core_projects WHERE id = v_cascade_project_id;

    SELECT count(*) INTO v_row_count FROM public.core_tasks WHERE id = v_cascade_task_id;
    RETURN NEXT is(v_row_count, 1, 'TEST 15: Parent project deleted without deleting child task.');

    -- =========================================================================
    -- TEST 16: Child user_id Remains Intact After Parent Deletion (Column-Specific SET NULL)
    -- =========================================================================
    SELECT project_id, user_id INTO v_task_rec FROM public.core_tasks WHERE id = v_cascade_task_id;
    RETURN NEXT ok(
        v_task_rec.project_id IS NULL AND v_task_rec.user_id = v_founder_id,
        'TEST 16: project_id was set to NULL while user_id remained intact.'
    );

    -- =========================================================================
    -- TEST 17: Operation ID Tenant Isolation
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

    SELECT id INTO v_plan_id FROM public.core_daily_plans WHERE user_id = v_intruder_id LIMIT 1;
    v_result := public.apply_entity_mutation(
        v_op_id, -- Founder's operation ID!
        'core_tasks',
        gen_random_uuid(),
        0,
        'UPSERT',
        jsonb_build_object(
            'id', gen_random_uuid(),
            'user_id', v_intruder_id,
            'plan_id', v_plan_id,
            'title', 'Intruder Independent Task'
        )
    );

    RETURN NEXT is(v_result->>'status', 'SUCCESS', 'TEST 17: Operation ID namespace safely isolated per authenticated user.');

    -- =========================================================================
    -- TEST 18: Failed Mutations Do Not Leave Successful Operation Records
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    v_result := public.apply_entity_mutation(
        v_conflict_op_id,
        'core_tasks',
        v_occ_task_id,
        999, -- Wrong revision
        'UPSERT',
        jsonb_build_object('id', v_occ_task_id, 'title', 'Failed Conflict Update')
    );

    SELECT count(*) INTO v_row_count 
    FROM public.core_sync_operations 
    WHERE operation_id = v_conflict_op_id;

    RETURN NEXT ok(
        (v_result->>'status') = 'CONFLICT' AND v_row_count = 0,
        'TEST 18: Conflicted mutation left 0 rows in core_sync_operations.'
    );

    -- =========================================================================
    -- TEST 19: Dynamic SQL Mutation Cannot Target Unauthorized Tables
    -- =========================================================================
    v_error_caught := FALSE;
    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_profiles', -- Whitelist blocks direct generic mutation on core_profiles
            v_founder_id,
            1,
            'UPSERT',
            jsonb_build_object('id', v_founder_id, 'name', 'Hacked Name')
        );
    EXCEPTION WHEN insufficient_privilege OR check_violation OR integrity_constraint_violation OR OTHERS THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 19: Mutation attempt against unauthorized table blocked by whitelist.');

    -- =========================================================================
    -- TEST 20: Report-Sharing Minimum Token Entropy Enforced
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE anon;
    SET LOCAL "request.jwt.claim.sub" = '';

    BEGIN
        PERFORM public.get_shared_report(v_short_token_raw);
    EXCEPTION WHEN OTHERS THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 20: Low-entropy token (< 32 chars) rejected by public share RPC.');

    -- =========================================================================
    -- TEST 21: Expired Report-Sharing Token Is Rejected
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    INSERT INTO public.core_report_shares (id, user_id, review_id, token_hash, is_active, expires_at)
    VALUES (
        gen_random_uuid(),
        v_founder_id,
        v_review_id,
        encode(digest(v_expired_token_raw, 'sha256'), 'hex'),
        TRUE,
        pg_catalog.now() - INTERVAL '1 day' -- Expired yesterday
    );

    SET LOCAL ROLE anon;
    SET LOCAL "request.jwt.claim.sub" = '';

    BEGIN
        PERFORM public.get_shared_report(v_expired_token_raw);
    EXCEPTION WHEN OTHERS THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 21: Expired share token rejected by public share RPC.');

    -- =========================================================================
    -- TEST 22: Explicit NULL on INSERT is Rejected for NOT NULL Columns
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    BEGIN
        SELECT id INTO v_plan_id FROM public.core_daily_plans WHERE user_id = v_founder_id LIMIT 1;
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_tasks',
            gen_random_uuid(),
            0,
            'UPSERT',
            jsonb_build_object(
                'plan_id', v_plan_id,
                'title', 'Explicit Null Priority Task',
                'priority', null -- Explicit NULL on NOT NULL column
            )
        );
    EXCEPTION WHEN not_null_violation THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 22: Explicit NULL for NOT NULL column rejected on INSERT without defaulting.');

    -- =========================================================================
    -- TEST 23: Explicit NULL on UPDATE Successfully Clears Nullable Field
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    -- First create a task with notes
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_extra_task_id,
        0,
        'UPSERT',
        jsonb_build_object(
            'id', v_extra_task_id,
            'plan_id', v_plan_id,
            'title', 'Task With Notes',
            'notes', 'Initial notes to be cleared'
        )
    );

    -- Now update notes to explicit null
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_tasks',
        v_extra_task_id,
        1,
        'UPSERT',
        jsonb_build_object(
            'id', v_extra_task_id,
            'notes', null
        )
    );

    RETURN NEXT ok(
        (v_result->>'status') = 'SUCCESS' AND (v_result->'entity'->>'notes') IS NULL,
        'TEST 23: Explicit NULL on UPDATE successfully cleared nullable field.'
    );

    -- =========================================================================
    -- TEST 24: System-Managed Columns on INSERT Are Strictly Rejected
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_tasks',
            gen_random_uuid(),
            0,
            'UPSERT',
            jsonb_build_object(
                'plan_id', v_plan_id,
                'title', 'Task Attempting Fake Timestamp',
                'created_at', '2000-01-01 00:00:00+00'
            )
        );
    EXCEPTION WHEN insufficient_privilege THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 24: System-managed created_at on INSERT rejected with insufficient_privilege.');

    -- =========================================================================
    -- TEST 25: Immutable Fields on UPDATE Are Explicitly Rejected
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    SELECT server_revision INTO v_row_count FROM public.core_daily_plans WHERE id = v_plan_id;

    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_daily_plans',
            v_plan_id,
            v_row_count,
            'UPSERT',
            jsonb_build_object(
                'id', v_plan_id,
                'plan_date', '2099-01-01' -- Immutable field!
            )
        );
    EXCEPTION WHEN insufficient_privilege THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 25: Attempt to modify immutable plan_date on UPDATE rejected with insufficient_privilege.');

    -- =========================================================================
    -- TEST 26: Unknown and Misspelled JSON Keys Are Strictly Rejected
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_tasks',
            gen_random_uuid(),
            0,
            'UPSERT',
            jsonb_build_object(
                'plan_id', v_plan_id,
                'title', 'Misspelled Field Task',
                'priorty', 'P1' -- Misspelled priority!
            )
        );
    EXCEPTION WHEN undefined_column THEN
        v_error_caught := TRUE;
    END;

    RETURN NEXT ok(v_error_caught, 'TEST 26: Misspelled/unknown key rejected with undefined_column.');

    -- =========================================================================
    -- TEST 27: Empty/No-op UPDATE Rejected Without Incrementing Revision
    -- =========================================================================
    v_error_caught := FALSE;
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    SELECT server_revision INTO v_row_count FROM public.core_tasks WHERE id = v_extra_task_id;

    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_tasks',
            v_extra_task_id,
            v_row_count,
            'UPSERT',
            jsonb_build_object('id', v_extra_task_id)
        );
    EXCEPTION WHEN invalid_parameter_value THEN
        v_error_caught := TRUE;
    END;

    SELECT server_revision INTO v_current_rev FROM public.core_tasks WHERE id = v_extra_task_id;

    RETURN NEXT ok(
        v_error_caught AND (v_current_rev = v_row_count),
        'TEST 27: Empty/no-op UPDATE rejected (22023) and server_revision was NOT incremented.'
    );

    -- =========================================================================
    -- TEST 28: DAC Privilege Hardening — PUBLIC Role Lacks EXECUTE
    -- =========================================================================
    RESET ROLE;
    RETURN NEXT ok(
        NOT pg_catalog.has_function_privilege('public', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE'),
        'TEST 28: PUBLIC does not retain EXECUTE privilege on apply_entity_mutation at DAC layer.'
    );

    -- =========================================================================
    -- TEST 29: DAC Privilege Hardening — anon Role Lacks EXECUTE
    -- =========================================================================
    RETURN NEXT ok(
        NOT pg_catalog.has_function_privilege('anon', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE'),
        'TEST 29: Role anon does not possess EXECUTE privilege on apply_entity_mutation at DAC layer.'
    );

    -- =========================================================================
    -- TEST 30: DAC Privilege Hardening — authenticated Role Possesses EXECUTE
    -- =========================================================================
    RETURN NEXT ok(
        pg_catalog.has_function_privilege('authenticated', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE'),
        'TEST 30: Role authenticated possesses EXECUTE privilege on apply_entity_mutation at DAC layer.'
    );

    -- =========================================================================
    -- TEST 31: Stale UPSERT After Server DELETE Does Not Resurrect Deleted Row
    -- =========================================================================
    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

    -- Insert and then delete a project as Device B
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_projects',
        v_cascade_project_id,
        0,
        'UPSERT',
        jsonb_build_object('name', 'Project To Delete', 'priority_id', 1)
    );
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_projects',
        v_cascade_project_id,
        1,
        'DELETE',
        '{}'::jsonb
    );

    -- Device A attempts stale update (expected rev = 1) with all NOT NULL fields present
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_projects',
        v_cascade_project_id,
        1,
        'UPSERT',
        jsonb_build_object('name', 'Resurrection Attempt', 'priority_id', 1)
    );

    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE id = v_cascade_project_id;
    RETURN NEXT ok(
        (v_result->>'status') = 'CONFLICT'
        AND (v_result->>'reason') = 'DELETED_ON_SERVER'
        AND (v_result->'server_data') = 'null'::jsonb
        AND v_row_count = 0,
        'TEST 31: Stale UPSERT (expected_rev > 0) after server DELETE returns CONFLICT (DELETED_ON_SERVER) without resurrecting row.'
    );

    -- =========================================================================
    -- TEST 32: NULL Expected Revision Rejected & CREATE_VS_EXISTING Conflicts
    -- =========================================================================
    v_error_caught := FALSE;
    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_projects',
            v_project_id,
            NULL,
            'UPSERT',
            jsonb_build_object('name', 'Null Rev Bypass')
        );
    EXCEPTION WHEN invalid_parameter_value THEN
        v_error_caught := TRUE;
    END;

    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_projects',
        v_project_id,
        0,
        'UPSERT',
        jsonb_build_object('name', 'Duplicate Create', 'priority_id', 1)
    );

    RETURN NEXT ok(
        v_error_caught AND (v_result->>'status') = 'CONFLICT' AND (v_result->>'server_data') IS NOT NULL,
        'TEST 32: NULL expected revision rejected (22023) and CREATE (rev 0) against existing row returns CONFLICT with server_data.'
    );

    -- =========================================================================
    -- TEST 33: Pre-MFA Compatibility — User Without Verified Factors Allows AAL1
    -- =========================================================================
    SET LOCAL "request.jwt.claims" = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","aal":"aal1"}';
    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE user_id = v_founder_id;
    RETURN NEXT ok(
        public.has_required_auth_assurance() AND v_row_count >= 1,
        'TEST 33: User without verified MFA factors preserves cloud read/sync compatibility at AAL1.'
    );

    -- =========================================================================
    -- TEST 34: Enrolled Verified MFA Rejects AAL1 Bypass in RPC, RLS, & Sessions
    -- =========================================================================
    RESET ROLE;
    INSERT INTO auth.mfa_factors (
        id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret
    )
    VALUES (
        gen_random_uuid(), v_founder_id, 'Phone TOTP', 'totp', 'verified', NOW(), NOW(), 'dummy-encrypted-seed'
    );

    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal, user_agent)
    VALUES
        ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::UUID, v_founder_id, NOW(), NOW(), 'aal2', 'Windows Laptop Test'),
        ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::UUID, v_intruder_id, NOW(), NOW(), 'aal1', 'Intruder Session');

    SET LOCAL ROLE authenticated;
    SET LOCAL "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
    SET LOCAL "request.jwt.claims" = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","aal":"aal1","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}';

    v_error_caught := FALSE;
    BEGIN
        PERFORM public.apply_entity_mutation(
            gen_random_uuid(),
            'core_projects',
            v_project_id,
            1,
            'UPSERT',
            jsonb_build_object('name', 'AAL1 Bypass Attempt')
        );
    EXCEPTION WHEN insufficient_privilege THEN
        v_error_caught := TRUE;
    END;

    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE user_id = v_founder_id;
    RETURN NEXT ok(
        v_error_caught AND v_row_count = 0 AND NOT public.has_required_auth_assurance(),
        'TEST 34: Enrolled verified TOTP factor blocks AAL1 apply_entity_mutation (42501) and restrictive RLS hides rows (0).'
    );

    -- =========================================================================
    -- TEST 35: Verified AAL2 Session Unlocks RLS, RPC, and Own Active Sessions
    -- =========================================================================
    SET LOCAL "request.jwt.claims" = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","aal":"aal2","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}';
    SELECT count(*) INTO v_row_count FROM public.core_projects WHERE user_id = v_founder_id;
    v_result := public.apply_entity_mutation(
        gen_random_uuid(),
        'core_projects',
        v_project_id,
        1,
        'UPSERT',
        jsonb_build_object('name', 'Updated Under AAL2')
    );

    SELECT count(*) INTO v_current_rev
    FROM public.get_my_active_sessions() s
    WHERE s.session_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::UUID
      AND s.is_current = TRUE;

    RETURN NEXT ok(
        public.has_required_auth_assurance()
        AND v_row_count >= 1
        AND (v_result->>'status') = 'SUCCESS'
        AND v_current_rev = 1
        AND NOT EXISTS (
            SELECT 1 FROM public.get_my_active_sessions() s
            WHERE s.session_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::UUID
        ),
        'TEST 35: AAL2 session succeeds for RLS/RPC and get_my_active_sessions() isolates owner sessions.'
    );

    -- =========================================================================
    -- TEST 36: DAC Privilege Hardening on Assurance & Session Functions
    -- =========================================================================
    RESET ROLE;
    RETURN NEXT ok(
        NOT pg_catalog.has_function_privilege('public', 'public.has_required_auth_assurance()', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', 'public.has_required_auth_assurance()', 'EXECUTE')
        AND pg_catalog.has_function_privilege('authenticated', 'public.has_required_auth_assurance()', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('public', 'public.get_my_active_sessions()', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', 'public.get_my_active_sessions()', 'EXECUTE')
        AND pg_catalog.has_function_privilege('authenticated', 'public.get_my_active_sessions()', 'EXECUTE'),
        'TEST 36: PUBLIC and anon lack EXECUTE on has_required_auth_assurance() and get_my_active_sessions(); authenticated granted.'
    );

    -- Cleanup test users
    RESET ROLE;
    DELETE FROM public.core_profiles WHERE id IN (v_founder_id, v_intruder_id);
END;
$$;

-- Execute the entire test suite producing standard TAP output stream
SELECT * FROM pg_temp.run_yash_os_security_tests();

-- Finish test run and verify TAP plan assertions
SELECT * FROM finish();

-- Roll back transaction ensuring zero persistent test state
ROLLBACK;
