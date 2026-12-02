-- =============================================================================
-- Migration: 20261129200001_fix_get_shared_report_resolution.sql
-- Description: Correct function resolution in get_shared_report (btrim and extensions.digest)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_shared_report(p_token_plaintext TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_token_hash TEXT;
    v_share RECORD;
    v_review RECORD;
BEGIN
    -- Enforce high-entropy token parameter (min 32 characters) using pg_catalog.btrim
    IF p_token_plaintext IS NULL OR pg_catalog.length(pg_catalog.btrim(p_token_plaintext)) < 32 THEN
        RAISE EXCEPTION 'Invalid token parameter: Minimum 32 high-entropy characters required' USING ERRCODE = 'P0001';
    END IF;

    -- Compute SHA-256 hash using extensions.digest from pgcrypto
    v_token_hash := pg_catalog.encode(extensions.digest(p_token_plaintext, 'sha256'), 'hex');

    -- Validate share record
    SELECT * INTO v_share
    FROM public.core_report_shares
    WHERE token_hash = v_token_hash
      AND is_active = TRUE
      AND (expires_at IS NULL OR expires_at > pg_catalog.now());

    IF v_share.id IS NULL THEN
        RAISE EXCEPTION 'Share token invalid, revoked, or expired' USING ERRCODE = 'P0002';
    END IF;

    -- Fetch strictly allowlisted period review summary fields
    SELECT period_id, period_type, start_date, end_date, summary_markdown, score, learnings_summary
    INTO v_review
    FROM public.core_period_reviews
    WHERE id = v_share.review_id;

    IF v_review.period_id IS NULL THEN
        RAISE EXCEPTION 'Referenced review record not found' USING ERRCODE = 'P0003';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'status', 'SUCCESS',
        'period_id', v_review.period_id,
        'period_type', v_review.period_type,
        'start_date', v_review.start_date,
        'end_date', v_review.end_date,
        'summary_markdown', v_review.summary_markdown,
        'score', v_review.score,
        'learnings_summary', v_review.learnings_summary,
        'retrieved_at', pg_catalog.now()
    );
END;
$$;

COMMENT ON FUNCTION public.get_shared_report(TEXT) IS 'Secure public token RPC returning strictly allowlisted review summary fields without table permissions.';

GRANT EXECUTE ON FUNCTION public.get_shared_report(TEXT) TO anon, authenticated;
