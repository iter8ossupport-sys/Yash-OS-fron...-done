-- =============================================================================
-- Migration: 20261129200003_harden_apply_entity_mutation_privileges.sql
-- Description: Harden Discretionary Access Control (DAC) on apply_entity_mutation
-- Target: Revoke default PUBLIC and anon execution grants; grant strictly to authenticated
-- =============================================================================

-- 1. Revoke execute from PUBLIC (removes default PostgreSQL =X/postgres ACL)
REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM PUBLIC;

-- 2. Revoke execute explicitly from anon
REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM anon;

-- 3. Explicitly grant execute strictly to authenticated
GRANT EXECUTE ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) TO authenticated;

-- 4. Automated catalog assertions within migration to verify effective permissions
DO $$
BEGIN
    -- Verify PUBLIC does not retain effective EXECUTE
    IF pg_catalog.has_function_privilege('public', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: PUBLIC retains EXECUTE privilege on apply_entity_mutation';
    END IF;

    -- Verify anon role lacks EXECUTE
    IF pg_catalog.has_function_privilege('anon', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: anon retains EXECUTE privilege on apply_entity_mutation';
    END IF;

    -- Verify authenticated role possesses EXECUTE
    IF NOT pg_catalog.has_function_privilege('authenticated', 'public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MIGRATION ASSERTION FAILED: authenticated lacks EXECUTE privilege on apply_entity_mutation';
    END IF;
END;
$$;
