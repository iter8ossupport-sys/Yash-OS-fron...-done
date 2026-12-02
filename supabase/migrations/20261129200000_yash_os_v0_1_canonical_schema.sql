-- =============================================================================
-- Migration: 20261129200000_yash_os_v0_1_canonical_schema.sql
-- Description: Yash OS V0.1 Canonical Database Schema (ADR-006 Reconciliation)
-- Target Engine: PostgreSQL 17 (Supabase Managed Service)
--
-- IMPORTANT DEPLOYMENT INVARIANT:
--   THIS IS A STRICT GREENFIELD V0.1 MIGRATION.
--   It is architected for clean, dedicated database instances with 0 existing tables
--   (such as yash-os-production or a freshly reset staging database).
--   DO NOT run incrementally against legacy schemas without dropping existing objects.
--
-- Architectural Standards:
--   1. Single-owner private operating system with strict multi-tenant RLS isolation.
--   2. Composite Foreign Keys (parent_id, user_id) enforcing database-level ownership.
--   3. Column-specific ON DELETE SET NULL (col) preserving child user_id constraints.
--   4. Priority 2 (Cashflow / Trading Operation) is strictly deferred & excluded.
--   5. Optimistic Concurrency Control (OCC) via version and server_revision columns.
--   6. Hardened SECURITY DEFINER functions with SET search_path = '' and full qualification.
--   7. Operation deduplication table scoped to (operation_id, user_id) for sync idempotency.
-- =============================================================================

-- =============================================================================
-- 1. EXTENSIONS & UTILITIES
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER 
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

-- =============================================================================
-- 2. DOMAIN 1: OS CORE & SETTINGS (2 Tables)
-- =============================================================================

-- 2.1 Founder Operational Profile (Root User Identity)
CREATE TABLE IF NOT EXISTS public.core_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
    email TEXT NOT NULL UNIQUE,
    avatar_url TEXT,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    daily_target_minutes INT NOT NULL DEFAULT 480 CHECK (daily_target_minutes BETWEEN 60 AND 1200),
    north_star TEXT,
    mission TEXT,
    trajectory TEXT,
    phases TEXT[] DEFAULT ARRAY[]::TEXT[],
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.core_profiles IS 'Operational profile of the founder; root identity for all single-owner data.';

CREATE OR REPLACE TRIGGER trg_core_profiles_updated_at
BEFORE UPDATE ON public.core_profiles
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 2.2 Founder OS Settings & Operational Preferences
CREATE TABLE IF NOT EXISTS public.core_user_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('dark', 'light', 'system')),
    timer_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    default_view TEXT NOT NULL DEFAULT 'plan',
    default_day_type TEXT NOT NULL DEFAULT 'Non-College Day',
    week_start_day SMALLINT NOT NULL DEFAULT 1 CHECK (week_start_day BETWEEN 0 AND 6),
    day_type_hours JSONB NOT NULL DEFAULT '{"College Day": 6, "Non-College Day": 8, "Weekend/Holiday": 10, "Custom": 8}'::jsonb,
    constraints TEXT DEFAULT '',
    review_default_period TEXT NOT NULL DEFAULT 'weekly' CHECK (review_default_period IN ('daily', 'weekly', 'monthly', 'quarterly')),
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_user_settings_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.core_user_settings IS 'Founder operating constraints, target hours per day-type, and global preferences.';

CREATE OR REPLACE TRIGGER trg_core_user_settings_updated_at
BEFORE UPDATE ON public.core_user_settings
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 3. DOMAIN 2: PROJECTS & PRIORITY 1 FOUNDER EXECUTION (6 Tables)
-- =============================================================================

-- 3.1 Strategic Projects (P1 Capability Initiatives)
CREATE TABLE IF NOT EXISTS public.core_projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
    priority_id SMALLINT NOT NULL CHECK (priority_id IN (1, 2, 3)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'archived')),
    lifecycle_phase TEXT NOT NULL DEFAULT 'idea_discovery' CHECK (
        lifecycle_phase IN (
            'idea_discovery', 'problem_validation', 'solution_validation',
            'build_delivery', 'growth_scaling', 'fundraising_team'
        ) OR char_length(lifecycle_phase) <= 64
    ),
    objective TEXT,
    target_date DATE,
    budget NUMERIC(14,2),
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_projects_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.core_projects IS 'Strategic initiatives and ventures owned by the founder.';

CREATE OR REPLACE TRIGGER trg_core_projects_updated_at
BEFORE UPDATE ON public.core_projects
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.2 Project Strategic Goals
CREATE TABLE IF NOT EXISTS public.core_project_goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    text TEXT NOT NULL,
    metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_deadline DATE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'superseded', 'abandoned')),
    achievement_evidence TEXT,
    superseded_by_id UUID,
    transition_reason TEXT,
    notes TEXT,
    resolved_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_project_goals_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_project_goals_project_fk FOREIGN KEY (project_id, user_id) 
        REFERENCES public.core_projects(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_project_goals_superseded_fk FOREIGN KEY (superseded_by_id, user_id) 
        REFERENCES public.core_project_goals(id, user_id) ON DELETE SET NULL (superseded_by_id)
);

COMMENT ON TABLE public.core_project_goals IS 'Outcome milestones and measurable goals tied to strategic projects.';

CREATE OR REPLACE TRIGGER trg_core_project_goals_updated_at
BEFORE UPDATE ON public.core_project_goals
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.3 Project Milestones (Sequenced Execution Phases)
CREATE TABLE IF NOT EXISTS public.core_milestones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    objective TEXT,
    metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
    deadline DATE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'completed', 'blocked', 'abandoned')),
    order_index INT NOT NULL DEFAULT 0,
    is_primary_active BOOLEAN NOT NULL DEFAULT FALSE,
    completed_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_milestones_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_milestones_project_fk FOREIGN KEY (project_id, user_id) 
        REFERENCES public.core_projects(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_milestones IS 'Sequenced execution roadmap phases for projects.';

CREATE OR REPLACE TRIGGER trg_core_milestones_updated_at
BEFORE UPDATE ON public.core_milestones
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.4 Milestone Retrospective Assessments (Audit Trail)
CREATE TABLE IF NOT EXISTS public.core_milestone_assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    milestone_id UUID NOT NULL,
    assessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status_at_assessment TEXT NOT NULL CHECK (status_at_assessment IN ('completed', 'blocked', 'abandoned', 'in_progress')),
    achievement_score NUMERIC(3,2) CHECK (achievement_score BETWEEN 0.00 AND 1.00),
    deviation_reason TEXT,
    retrospective_notes TEXT,
    learnings_summary TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_milestone_assessments_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_milestone_assessments_milestone_fk FOREIGN KEY (milestone_id, user_id) 
        REFERENCES public.core_milestones(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_milestone_assessments IS 'Formal retrospective evaluations and post-mortems of completed milestones.';

-- 3.5 Project Living Documents (PRDs, Specs, Briefs)
CREATE TABLE IF NOT EXISTS public.core_project_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('brief', 'prd', 'architecture', 'strategy', 'legal', 'compliance', 'other')),
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    content_markdown TEXT NOT NULL DEFAULT '',
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_project_documents_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_project_documents_project_fk FOREIGN KEY (project_id, user_id) 
        REFERENCES public.core_projects(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_project_documents IS 'Live venture documentation, technical specifications, and PRDs.';

CREATE OR REPLACE TRIGGER trg_core_project_documents_updated_at
BEFORE UPDATE ON public.core_project_documents
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.6 Project Document Version Snapshots (Immutable History)
CREATE TABLE IF NOT EXISTS public.core_document_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    document_id UUID NOT NULL,
    snapshot_version INT NOT NULL,
    title TEXT NOT NULL,
    content_markdown TEXT NOT NULL,
    change_summary TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_document_snapshots_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_document_snapshots_doc_fk FOREIGN KEY (document_id, user_id) 
        REFERENCES public.core_project_documents(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_document_snapshots_version_uq UNIQUE (document_id, snapshot_version)
);

COMMENT ON TABLE public.core_document_snapshots IS 'Immutable markdown snapshots preserving historical revisions of project documents.';

-- =============================================================================
-- 4. DOMAIN 3: PLAN & EXECUTE DAILY OPERATING LOOP (2 Tables)
-- =============================================================================

-- 4.1 Daily Execution Plans (One Plan Per Day)
CREATE TABLE IF NOT EXISTS public.core_daily_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    plan_date DATE NOT NULL,
    day_type TEXT NOT NULL DEFAULT 'Non-College Day',
    energy_rating SMALLINT CHECK (energy_rating BETWEEN 1 AND 5),
    planned_hours NUMERIC(4,2) NOT NULL DEFAULT 8.00,
    morning_notes TEXT,
    evening_notes TEXT,
    alignment_score NUMERIC(3,2) CHECK (alignment_score BETWEEN 0.00 AND 1.00),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_daily_plans_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_daily_plans_date_uq UNIQUE (user_id, plan_date)
);

COMMENT ON TABLE public.core_daily_plans IS 'Founder daily operating plan, morning alignment, and energy tracking.';

CREATE OR REPLACE TRIGGER trg_core_daily_plans_updated_at
BEFORE UPDATE ON public.core_daily_plans
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 4.2 Atomic Execution Tasks
CREATE TABLE IF NOT EXISTS public.core_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    project_id UUID,
    milestone_id UUID,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    priority TEXT NOT NULL DEFAULT 'P1' CHECK (priority IN ('P1', 'P2', 'P3')),
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'completed', 'cancelled', 'migrated')),
    planned_duration_minutes INT NOT NULL DEFAULT 30 CHECK (planned_duration_minutes >= 0),
    elapsed_duration_seconds INT NOT NULL DEFAULT 0 CHECK (elapsed_duration_seconds >= 0),
    focus_score SMALLINT CHECK (focus_score BETWEEN 1 AND 5),
    notes TEXT,
    order_index INT NOT NULL DEFAULT 0,
    completed_at TIMESTAMPTZ,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_tasks_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_tasks_plan_fk FOREIGN KEY (plan_id, user_id) 
        REFERENCES public.core_daily_plans(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_tasks_project_fk FOREIGN KEY (project_id, user_id) 
        REFERENCES public.core_projects(id, user_id) ON DELETE SET NULL (project_id),
    CONSTRAINT core_tasks_milestone_fk FOREIGN KEY (milestone_id, user_id) 
        REFERENCES public.core_milestones(id, user_id) ON DELETE SET NULL (milestone_id)
);

COMMENT ON TABLE public.core_tasks IS 'Granular execution work units scheduled in daily plans.';

CREATE OR REPLACE TRIGGER trg_core_tasks_updated_at
BEFORE UPDATE ON public.core_tasks
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 5. DOMAIN 4: GLOBAL KNOWLEDGE INFRASTRUCTURE (3 Tables)
-- =============================================================================

-- 5.1 Global Knowledge Source Catalog (Literature, External Articles, Logs)
CREATE TABLE IF NOT EXISTS public.core_knowledge_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    author TEXT,
    source_type TEXT NOT NULL CHECK (source_type IN ('book', 'paper', 'article', 'meeting', 'founder_log', 'podcast', 'external_course', 'other')),
    url TEXT,
    publication_date DATE,
    notes TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_knowledge_sources_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.core_knowledge_sources IS 'Catalog of books, literature, podcasts, and logs cited in Global Knowledge.';

CREATE OR REPLACE TRIGGER trg_core_knowledge_sources_updated_at
BEFORE UPDATE ON public.core_knowledge_sources
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 5.2 Canonical Knowledge Repository (Principles, Mental Models, Syntheses)
CREATE TABLE IF NOT EXISTS public.core_knowledge_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    summary TEXT,
    content_markdown TEXT NOT NULL DEFAULT '',
    knowledge_type TEXT NOT NULL CHECK (knowledge_type IN ('Concept', 'Principle', 'Framework', 'Method', 'Lesson', 'Insight', 'Hypothesis', 'Synthesis')),
    source_authority TEXT NOT NULL CHECK (source_authority IN ('Canonical', 'Current Working', 'Reference', 'Derived', 'Historical')),
    lifecycle_state TEXT NOT NULL DEFAULT 'draft' CHECK (lifecycle_state IN ('draft', 'in_review', 'ratified', 'deprecated', 'superseded')),
    source_reference_id UUID,
    source_uri TEXT,
    superseded_by_id UUID,
    raw_legacy_format TEXT,
    raw_legacy_type TEXT,
    raw_legacy_confidence TEXT,
    unmapped BOOLEAN NOT NULL DEFAULT FALSE,
    tags TEXT[] DEFAULT ARRAY[]::TEXT[],
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_knowledge_items_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_knowledge_items_slug_uq UNIQUE (user_id, slug),
    CONSTRAINT core_knowledge_items_source_fk FOREIGN KEY (source_reference_id, user_id) 
        REFERENCES public.core_knowledge_sources(id, user_id) ON DELETE SET NULL (source_reference_id),
    CONSTRAINT core_knowledge_items_superseded_fk FOREIGN KEY (superseded_by_id, user_id) 
        REFERENCES public.core_knowledge_items(id, user_id) ON DELETE SET NULL (superseded_by_id)
);

COMMENT ON TABLE public.core_knowledge_items IS 'Cross-domain cognitive repository: principles, mental models, lessons, and frameworks.';

CREATE OR REPLACE TRIGGER trg_core_knowledge_items_updated_at
BEFORE UPDATE ON public.core_knowledge_items
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 5.3 Knowledge Semantic Graph Edges
CREATE TABLE IF NOT EXISTS public.core_knowledge_relations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    source_item_id UUID NOT NULL,
    target_item_id UUID NOT NULL,
    relation_type TEXT NOT NULL CHECK (relation_type IN ('supports', 'refutes', 'extends', 'instantiates', 'supersedes', 'relates_to')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_knowledge_relations_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_knowledge_relations_source_fk FOREIGN KEY (source_item_id, user_id) 
        REFERENCES public.core_knowledge_items(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_knowledge_relations_target_fk FOREIGN KEY (target_item_id, user_id) 
        REFERENCES public.core_knowledge_items(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_knowledge_relations_no_self_loop CHECK (source_item_id != target_item_id),
    CONSTRAINT core_knowledge_relations_pair_uq UNIQUE (source_item_id, target_item_id, relation_type)
);

COMMENT ON TABLE public.core_knowledge_relations IS 'Semantic graph relations connecting knowledge items (supports, refutes, extends).';

-- =============================================================================
-- 6. DOMAIN 5: REVIEWS & COMPOUNDING (7 Tables)
-- =============================================================================

-- 6.1 Daily Review & Closeout Records
CREATE TABLE IF NOT EXISTS public.core_day_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    record_date DATE NOT NULL,
    planned_minutes INT NOT NULL DEFAULT 480,
    actual_minutes INT NOT NULL DEFAULT 0,
    deep_work_minutes INT NOT NULL DEFAULT 0,
    sleep_score SMALLINT CHECK (sleep_score BETWEEN 1 AND 100),
    mood_score SMALLINT CHECK (mood_score BETWEEN 1 AND 5),
    energy_score SMALLINT CHECK (energy_score BETWEEN 1 AND 5),
    shutdown_completed BOOLEAN NOT NULL DEFAULT FALSE,
    reflections TEXT,
    blockers_encountered TEXT,
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_day_records_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_day_records_date_uq UNIQUE (user_id, record_date)
);

COMMENT ON TABLE public.core_day_records IS 'Daily shutdown reflections, deep work actuals, sleep score, and closeout metrics.';

CREATE OR REPLACE TRIGGER trg_core_day_records_updated_at
BEFORE UPDATE ON public.core_day_records
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 6.2 Retrospective Daily Record Corrections (Audit Trail)
CREATE TABLE IF NOT EXISTS public.core_day_record_corrections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    day_record_id UUID NOT NULL,
    field_corrected TEXT NOT NULL,
    previous_value TEXT NOT NULL,
    new_value TEXT NOT NULL,
    correction_reason TEXT NOT NULL CHECK (char_length(trim(correction_reason)) > 0),
    corrected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_day_record_corrections_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_day_record_corrections_fk FOREIGN KEY (day_record_id, user_id) 
        REFERENCES public.core_day_records(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_day_record_corrections IS 'Immutable audit log for retrospective edits to completed daily closeouts.';

-- 6.3 Strategic Period Reviews (Weekly, Monthly, Quarterly Syntheses)
CREATE TABLE IF NOT EXISTS public.core_period_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    period_id TEXT NOT NULL,
    period_type TEXT NOT NULL CHECK (period_type IN ('weekly', 'monthly', 'quarterly', 'annual')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    planned_minutes INT NOT NULL DEFAULT 0,
    actual_minutes INT NOT NULL DEFAULT 0,
    deep_work_minutes INT NOT NULL DEFAULT 0,
    adherence_rate NUMERIC(4,2),
    score NUMERIC(3,2) CHECK (score BETWEEN 0.00 AND 1.00),
    summary_markdown TEXT NOT NULL DEFAULT '',
    learnings_summary TEXT,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('in_progress', 'completed', 'reviewed')),
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_period_reviews_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_period_reviews_period_uq UNIQUE (user_id, period_id)
);

COMMENT ON TABLE public.core_period_reviews IS 'Strategic period reviews synthesizing execution trends, adherence, and compounding velocity.';

CREATE OR REPLACE TRIGGER trg_core_period_reviews_updated_at
BEFORE UPDATE ON public.core_period_reviews
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 6.4 Review Friction Bottlenecks
CREATE TABLE IF NOT EXISTS public.core_review_bottlenecks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    review_id UUID NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('operational', 'psychological', 'technical', 'biological', 'strategic', 'external')),
    description TEXT NOT NULL CHECK (char_length(trim(description)) > 0),
    impact_level TEXT NOT NULL DEFAULT 'medium' CHECK (impact_level IN ('low', 'medium', 'high', 'critical')),
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    resolution_notes TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_review_bottlenecks_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_review_bottlenecks_review_fk FOREIGN KEY (review_id, user_id) 
        REFERENCES public.core_period_reviews(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_review_bottlenecks IS 'Execution obstacles, psychological traps, and cognitive friction cataloged during reviews.';

CREATE OR REPLACE TRIGGER trg_core_review_bottlenecks_updated_at
BEFORE UPDATE ON public.core_review_bottlenecks
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 6.5 Review Commitments & System Improvements
CREATE TABLE IF NOT EXISTS public.core_review_improvements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    review_id UUID NOT NULL,
    commitment TEXT NOT NULL CHECK (char_length(trim(commitment)) > 0),
    target_mechanism TEXT,
    status TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'tested', 'adopted', 'abandoned')),
    outcome_evaluation TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_review_improvements_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_review_improvements_review_fk FOREIGN KEY (review_id, user_id) 
        REFERENCES public.core_period_reviews(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_review_improvements IS 'Actionable system changes and operating commitments adopted from reviews.';

CREATE OR REPLACE TRIGGER trg_core_review_improvements_updated_at
BEFORE UPDATE ON public.core_review_improvements
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 6.6 Forward Capacity & Velocity Forecast Snapshots
CREATE TABLE IF NOT EXISTS public.core_forecast_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    review_id UUID NOT NULL,
    projected_hours_available NUMERIC(6,2) NOT NULL,
    projected_velocity NUMERIC(6,2),
    confidence_score NUMERIC(3,2) CHECK (confidence_score BETWEEN 0.00 AND 1.00),
    forecast_assumptions JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_forecast_snapshots_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_forecast_snapshots_review_fk FOREIGN KEY (review_id, user_id) 
        REFERENCES public.core_period_reviews(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_forecast_snapshots IS 'Forward-looking capacity models and execution forecasts calculated at period boundaries.';

-- 6.7 Secure Report Share Configurations
CREATE TABLE IF NOT EXISTS public.core_report_shares (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    review_id UUID NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_report_shares_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_report_shares_review_fk FOREIGN KEY (review_id, user_id) 
        REFERENCES public.core_period_reviews(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.core_report_shares IS 'Cryptographically hashed tokens permitting secure read-only public sharing of curated reviews.';

CREATE OR REPLACE TRIGGER trg_core_report_shares_updated_at
BEFORE UPDATE ON public.core_report_shares
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 7. DOMAIN 6: PRIORITY 3 KNOWLEDGE & LEARNING INTELLIGENCE (18 Tables)
-- =============================================================================

-- 7.1 Shared Epistemic Foundations (System Reference Pillar - Shared Ownership)
CREATE TABLE IF NOT EXISTS public.intelligence_foundations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.intelligence_foundations IS 'Foundational pillars (Human Understanding, Reality Understanding); system reference data readable by all authenticated users.';

CREATE OR REPLACE TRIGGER trg_intelligence_foundations_updated_at
BEFORE UPDATE ON public.intelligence_foundations
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.2 Broad Study Domains
CREATE TABLE IF NOT EXISTS public.intelligence_domains (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    foundation_id TEXT NOT NULL REFERENCES public.intelligence_foundations(id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
    description TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_domains_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.intelligence_domains IS 'Broad knowledge domains categorized under foundations (e.g. Systems Engineering, Economics).';

CREATE OR REPLACE TRIGGER trg_intelligence_domains_updated_at
BEFORE UPDATE ON public.intelligence_domains
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.3 Focused Subjects within Domains
CREATE TABLE IF NOT EXISTS public.intelligence_subjects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    domain_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
    description TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_subjects_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_subjects_domain_fk FOREIGN KEY (domain_id, user_id) 
        REFERENCES public.intelligence_domains(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_subjects IS 'Subject areas within learning domains.';

CREATE OR REPLACE TRIGGER trg_intelligence_subjects_updated_at
BEFORE UPDATE ON public.intelligence_subjects
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.4 Granular Topics Guiding Inquiry
CREATE TABLE IF NOT EXISTS public.intelligence_topics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
    description TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_topics_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_topics_subject_fk FOREIGN KEY (subject_id, user_id) 
        REFERENCES public.intelligence_subjects(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_topics IS 'Granular topics guiding active inquiry and synthesis.';

CREATE OR REPLACE TRIGGER trg_intelligence_topics_updated_at
BEFORE UPDATE ON public.intelligence_topics
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.5 Guiding Learning Questions
CREATE TABLE IF NOT EXISTS public.intelligence_learning_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL,
    question TEXT NOT NULL CHECK (char_length(trim(question)) > 0),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'exploring', 'answered', 'dormant')),
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_learning_questions_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_learning_questions_topic_fk FOREIGN KEY (topic_id, user_id) 
        REFERENCES public.intelligence_topics(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_learning_questions IS 'Inquiry questions driving dedicated study sessions.';

CREATE OR REPLACE TRIGGER trg_intelligence_learning_questions_updated_at
BEFORE UPDATE ON public.intelligence_learning_questions
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.6 Dedicated Study Sessions
CREATE TABLE IF NOT EXISTS public.intelligence_learning_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    start_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    end_time TIMESTAMPTZ,
    duration_seconds INT NOT NULL DEFAULT 0,
    focus_notes TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_learning_sessions_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.intelligence_learning_sessions IS 'Dedicated study and synthesis blocks.';

CREATE OR REPLACE TRIGGER trg_intelligence_learning_sessions_updated_at
BEFORE UPDATE ON public.intelligence_learning_sessions
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.7 Atomic Synthesized Knowledge Units (KUs)
CREATE TABLE IF NOT EXISTS public.intelligence_knowledge_units (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    statement TEXT NOT NULL,
    confidence_score NUMERIC(3,2) NOT NULL DEFAULT 0.50 CHECK (confidence_score BETWEEN 0.00 AND 1.00),
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_knowledge_units_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_knowledge_units_topic_fk FOREIGN KEY (topic_id, user_id) 
        REFERENCES public.intelligence_topics(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_knowledge_units IS 'Atomic, synthesized units of understanding distilled in P3.';

CREATE OR REPLACE TRIGGER trg_intelligence_knowledge_units_updated_at
BEFORE UPDATE ON public.intelligence_knowledge_units
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.8 Knowledge Unit Version Revisions (Immutable History)
CREATE TABLE IF NOT EXISTS public.intelligence_knowledge_revisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    ku_id UUID NOT NULL,
    revision_number INT NOT NULL,
    statement TEXT NOT NULL,
    confidence_score NUMERIC(3,2) NOT NULL,
    revision_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_knowledge_revisions_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_knowledge_revisions_ku_fk FOREIGN KEY (ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_knowledge_revisions_rev_uq UNIQUE (ku_id, revision_number)
);

COMMENT ON TABLE public.intelligence_knowledge_revisions IS 'Immutable version history preserving evolving understanding of Knowledge Units.';

-- 7.9 Learning Sources Catalog
CREATE TABLE IF NOT EXISTS public.intelligence_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
    author TEXT,
    source_type TEXT NOT NULL CHECK (source_type IN ('book', 'paper', 'article', 'lecture', 'video', 'podcast', 'experience', 'other')),
    url TEXT,
    publication_date DATE,
    reliability_score NUMERIC(3,2) CHECK (reliability_score BETWEEN 0.00 AND 1.00),
    notes TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_sources_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.intelligence_sources IS 'Catalog of learning sources studied in P3 (books, academic papers, lectures).';

CREATE OR REPLACE TRIGGER trg_intelligence_sources_updated_at
BEFORE UPDATE ON public.intelligence_sources
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.10 Empirical Evidence Grounding
CREATE TABLE IF NOT EXISTS public.intelligence_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    ku_id UUID NOT NULL,
    source_id UUID NOT NULL,
    evidence_text TEXT NOT NULL,
    stance TEXT NOT NULL CHECK (stance IN ('supports', 'refutes', 'qualifies', 'neutral')),
    strength NUMERIC(3,2) CHECK (strength BETWEEN 0.00 AND 1.00),
    page_or_location TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_evidence_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_evidence_ku_fk FOREIGN KEY (ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_evidence_source_fk FOREIGN KEY (source_id, user_id) 
        REFERENCES public.intelligence_sources(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_evidence IS 'Empirical and theoretical evidence corroborating or challenging Knowledge Units.';

CREATE OR REPLACE TRIGGER trg_intelligence_evidence_updated_at
BEFORE UPDATE ON public.intelligence_evidence
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.11 Knowledge Semantic Relationships
CREATE TABLE IF NOT EXISTS public.intelligence_relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    source_ku_id UUID NOT NULL,
    target_ku_id UUID NOT NULL,
    relationship_type TEXT NOT NULL CHECK (relationship_type IN ('derives_from', 'contradicts', 'reinforces', 'specializes', 'generalizes', 'correlates_with')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_relationships_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_relationships_source_fk FOREIGN KEY (source_ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_relationships_target_fk FOREIGN KEY (target_ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_relationships_no_self CHECK (source_ku_id != target_ku_id),
    CONSTRAINT intelligence_relationships_pair_uq UNIQUE (source_ku_id, target_ku_id, relationship_type)
);

COMMENT ON TABLE public.intelligence_relationships IS 'Semantic links between P3 Knowledge Units (derives_from, contradicts, reinforces).';

-- 7.12 Real-World Application Records
CREATE TABLE IF NOT EXISTS public.intelligence_application_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    context TEXT NOT NULL,
    outcome TEXT NOT NULL,
    success_rating SMALLINT CHECK (success_rating BETWEEN 1 AND 5),
    notes TEXT,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_application_records_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.intelligence_application_records IS 'Records of real-world application validating theoretical understanding.';

CREATE OR REPLACE TRIGGER trg_intelligence_application_records_updated_at
BEFORE UPDATE ON public.intelligence_application_records
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.13 Unstructured Capture Inbox
CREATE TABLE IF NOT EXISTS public.intelligence_capture_inbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    raw_content TEXT NOT NULL,
    source_hint TEXT,
    is_processed BOOLEAN NOT NULL DEFAULT FALSE,
    processed_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_capture_inbox_id_user_id_uq UNIQUE (id, user_id)
);

COMMENT ON TABLE public.intelligence_capture_inbox IS 'Quick unorganized thoughts and raw notes awaiting synthesis into the learning hierarchy.';

CREATE OR REPLACE TRIGGER trg_intelligence_capture_inbox_updated_at
BEFORE UPDATE ON public.intelligence_capture_inbox
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.14 Active Learning State & Singleton Context
CREATE TABLE IF NOT EXISTS public.intelligence_learning_context (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    active_session_id UUID,
    active_topic_id UUID,
    active_question_id UUID,
    state JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INT NOT NULL DEFAULT 1,
    server_revision INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_learning_context_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_learning_context_session_fk FOREIGN KEY (active_session_id, user_id) 
        REFERENCES public.intelligence_learning_sessions(id, user_id) ON DELETE SET NULL (active_session_id),
    CONSTRAINT intelligence_learning_context_topic_fk FOREIGN KEY (active_topic_id, user_id) 
        REFERENCES public.intelligence_topics(id, user_id) ON DELETE SET NULL (active_topic_id),
    CONSTRAINT intelligence_learning_context_question_fk FOREIGN KEY (active_question_id, user_id) 
        REFERENCES public.intelligence_learning_questions(id, user_id) ON DELETE SET NULL (active_question_id)
);

COMMENT ON TABLE public.intelligence_learning_context IS 'Singleton active study context (currently active session, focus topic, and question).';

CREATE OR REPLACE TRIGGER trg_intelligence_learning_context_updated_at
BEFORE UPDATE ON public.intelligence_learning_context
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 7.15 Junction: Session <-> Learning Questions
CREATE TABLE IF NOT EXISTS public.intelligence_session_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    session_id UUID NOT NULL,
    question_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_session_questions_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_session_questions_pair_uq UNIQUE (session_id, question_id),
    CONSTRAINT intelligence_session_questions_session_fk FOREIGN KEY (session_id, user_id) 
        REFERENCES public.intelligence_learning_sessions(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_session_questions_question_fk FOREIGN KEY (question_id, user_id) 
        REFERENCES public.intelligence_learning_questions(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_session_questions IS 'Junction associating questions addressed during a specific learning session.';

-- 7.16 Junction: Session <-> Knowledge Units Produced/Refined
CREATE TABLE IF NOT EXISTS public.intelligence_session_kus (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    session_id UUID NOT NULL,
    ku_id UUID NOT NULL,
    action_taken TEXT NOT NULL DEFAULT 'synthesized' CHECK (action_taken IN ('created', 'synthesized', 'refined', 'reviewed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_session_kus_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_session_kus_pair_uq UNIQUE (session_id, ku_id),
    CONSTRAINT intelligence_session_kus_session_fk FOREIGN KEY (session_id, user_id) 
        REFERENCES public.intelligence_learning_sessions(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_session_kus_ku_fk FOREIGN KEY (ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_session_kus IS 'Junction associating Knowledge Units synthesized or revised during a study session.';

-- 7.17 Junction: Session <-> Sources Consulted
CREATE TABLE IF NOT EXISTS public.intelligence_session_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    session_id UUID NOT NULL,
    source_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_session_sources_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_session_sources_pair_uq UNIQUE (session_id, source_id),
    CONSTRAINT intelligence_session_sources_session_fk FOREIGN KEY (session_id, user_id) 
        REFERENCES public.intelligence_learning_sessions(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_session_sources_source_fk FOREIGN KEY (source_id, user_id) 
        REFERENCES public.intelligence_sources(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_session_sources IS 'Junction associating literature sources consulted during a study session.';

-- 7.18 Junction: Application Records <-> Knowledge Units Tested
CREATE TABLE IF NOT EXISTS public.intelligence_application_kus (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    application_id UUID NOT NULL,
    ku_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT intelligence_application_kus_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT intelligence_application_kus_pair_uq UNIQUE (application_id, ku_id),
    CONSTRAINT intelligence_application_kus_app_fk FOREIGN KEY (application_id, user_id) 
        REFERENCES public.intelligence_application_records(id, user_id) ON DELETE CASCADE,
    CONSTRAINT intelligence_application_kus_ku_fk FOREIGN KEY (ku_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.intelligence_application_kus IS 'Junction associating Knowledge Units verified in a practical application record.';

-- =============================================================================
-- 8. CROSS-DOMAIN JUNCTION: TASKS <-> KNOWLEDGE (Table 39)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.core_task_knowledge_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    task_id UUID NOT NULL,
    knowledge_item_id UUID,
    p3_knowledge_unit_id UUID,
    link_type TEXT NOT NULL DEFAULT 'applied' CHECK (link_type IN ('applied', 'referenced', 'derived_lesson', 'inquiry')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_task_knowledge_links_id_user_id_uq UNIQUE (id, user_id),
    CONSTRAINT core_task_knowledge_links_task_fk FOREIGN KEY (task_id, user_id) 
        REFERENCES public.core_tasks(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_task_knowledge_links_knowledge_fk FOREIGN KEY (knowledge_item_id, user_id) 
        REFERENCES public.core_knowledge_items(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_task_knowledge_links_p3_ku_fk FOREIGN KEY (p3_knowledge_unit_id, user_id) 
        REFERENCES public.intelligence_knowledge_units(id, user_id) ON DELETE CASCADE,
    CONSTRAINT core_task_knowledge_links_target_chk CHECK (
        (knowledge_item_id IS NOT NULL AND p3_knowledge_unit_id IS NULL) OR
        (knowledge_item_id IS NULL AND p3_knowledge_unit_id IS NOT NULL)
    )
);

COMMENT ON TABLE public.core_task_knowledge_links IS 'Polymorphic association linking execution tasks to either Global Knowledge or P3 Knowledge Units.';

-- =============================================================================
-- 9. SYNC INFRASTRUCTURE & OPERATION DEDUPLICATION (Table 40)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.core_sync_operations (
    operation_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE,
    operation_type TEXT NOT NULL CHECK (operation_type IN ('UPSERT', 'DELETE', 'RPC')),
    entity_type TEXT NOT NULL,
    entity_id UUID NOT NULL,
    processing_result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT core_sync_operations_pkey PRIMARY KEY (operation_id, user_id)
);

COMMENT ON TABLE public.core_sync_operations IS 'Idempotent operation log tracking client mutation UUIDs per user to prevent duplicate execution.';


-- =============================================================================
-- 10. ROW LEVEL SECURITY (RLS) POLICIES
-- =============================================================================

-- Enable and Force RLS on all 40 tables
ALTER TABLE public.core_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_user_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_projects FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_project_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_project_goals FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_milestones FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_milestone_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_milestone_assessments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_project_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_project_documents FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_document_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_document_snapshots FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_daily_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_daily_plans FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_tasks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_knowledge_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_knowledge_sources FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_knowledge_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_knowledge_items FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_knowledge_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_knowledge_relations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_day_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_day_records FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_day_record_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_day_record_corrections FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_period_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_period_reviews FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_review_bottlenecks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_review_bottlenecks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_review_improvements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_review_improvements FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_forecast_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_forecast_snapshots FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_report_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_report_shares FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_foundations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_foundations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_domains FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_subjects FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_topics FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_learning_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_learning_questions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_learning_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_learning_sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_knowledge_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_knowledge_units FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_knowledge_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_knowledge_revisions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_sources FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_evidence FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_relationships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_application_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_application_records FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_capture_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_capture_inbox FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_learning_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_learning_context FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_session_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_session_questions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_session_kus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_session_kus FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_session_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_session_sources FORCE ROW LEVEL SECURITY;

ALTER TABLE public.intelligence_application_kus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_application_kus FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_task_knowledge_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_task_knowledge_links FORCE ROW LEVEL SECURITY;

ALTER TABLE public.core_sync_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.core_sync_operations FORCE ROW LEVEL SECURITY;

-- 10.1 Root Profile Ownership Policy (Matches auth.uid() with profile ID)
CREATE POLICY core_profiles_owner_policy ON public.core_profiles
    FOR ALL TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 10.2 Shared Reference Policy for Foundational Pillars (All Authenticated Read, System Write)
CREATE POLICY intelligence_foundations_read_policy ON public.intelligence_foundations
    FOR SELECT TO authenticated
    USING (true);

-- 10.3 Standard User-Owned Entity Policies
CREATE POLICY core_user_settings_owner_policy ON public.core_user_settings
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_projects_owner_policy ON public.core_projects
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_project_goals_owner_policy ON public.core_project_goals
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_milestones_owner_policy ON public.core_milestones
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_milestone_assessments_owner_policy ON public.core_milestone_assessments
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_project_documents_owner_policy ON public.core_project_documents
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_document_snapshots_owner_policy ON public.core_document_snapshots
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_daily_plans_owner_policy ON public.core_daily_plans
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_tasks_owner_policy ON public.core_tasks
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_knowledge_sources_owner_policy ON public.core_knowledge_sources
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_knowledge_items_owner_policy ON public.core_knowledge_items
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_knowledge_relations_owner_policy ON public.core_knowledge_relations
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_day_records_owner_policy ON public.core_day_records
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_day_record_corrections_owner_policy ON public.core_day_record_corrections
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_period_reviews_owner_policy ON public.core_period_reviews
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_review_bottlenecks_owner_policy ON public.core_review_bottlenecks
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_review_improvements_owner_policy ON public.core_review_improvements
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_forecast_snapshots_owner_policy ON public.core_forecast_snapshots
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_report_shares_owner_policy ON public.core_report_shares
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_domains_owner_policy ON public.intelligence_domains
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_subjects_owner_policy ON public.intelligence_subjects
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_topics_owner_policy ON public.intelligence_topics
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_learning_questions_owner_policy ON public.intelligence_learning_questions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_learning_sessions_owner_policy ON public.intelligence_learning_sessions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_knowledge_units_owner_policy ON public.intelligence_knowledge_units
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_knowledge_revisions_owner_policy ON public.intelligence_knowledge_revisions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_sources_owner_policy ON public.intelligence_sources
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_evidence_owner_policy ON public.intelligence_evidence
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_relationships_owner_policy ON public.intelligence_relationships
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_application_records_owner_policy ON public.intelligence_application_records
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_capture_inbox_owner_policy ON public.intelligence_capture_inbox
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_learning_context_owner_policy ON public.intelligence_learning_context
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_session_questions_owner_policy ON public.intelligence_session_questions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_session_kus_owner_policy ON public.intelligence_session_kus
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_session_sources_owner_policy ON public.intelligence_session_sources
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY intelligence_application_kus_owner_policy ON public.intelligence_application_kus
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_task_knowledge_links_owner_policy ON public.core_task_knowledge_links
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY core_sync_operations_owner_policy ON public.core_sync_operations
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Explicitly revoke public/anonymous access to private tables
REVOKE ALL ON TABLE public.core_report_shares FROM anon;
REVOKE ALL ON TABLE public.core_profiles FROM anon;
REVOKE ALL ON TABLE public.core_user_settings FROM anon;
REVOKE ALL ON TABLE public.core_projects FROM anon;
REVOKE ALL ON TABLE public.core_tasks FROM anon;
REVOKE ALL ON TABLE public.core_knowledge_items FROM anon;
REVOKE ALL ON TABLE public.core_day_records FROM anon;
REVOKE ALL ON TABLE public.core_period_reviews FROM anon;
REVOKE ALL ON TABLE public.core_sync_operations FROM anon;

-- =============================================================================
-- 11. PERFORMANCE INDEXES
-- =============================================================================

-- 11.1 User ID Direct Ownership Indexes (Accelerates RLS Filters)
CREATE INDEX IF NOT EXISTS idx_core_projects_user_id ON public.core_projects (user_id);
CREATE INDEX IF NOT EXISTS idx_core_daily_plans_user_id ON public.core_daily_plans (user_id);
CREATE INDEX IF NOT EXISTS idx_core_tasks_user_id ON public.core_tasks (user_id);
CREATE INDEX IF NOT EXISTS idx_core_knowledge_items_user_id ON public.core_knowledge_items (user_id);
CREATE INDEX IF NOT EXISTS idx_core_day_records_user_id ON public.core_day_records (user_id);
CREATE INDEX IF NOT EXISTS idx_core_period_reviews_user_id ON public.core_period_reviews (user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_domains_user_id ON public.intelligence_domains (user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_knowledge_units_user_id ON public.intelligence_knowledge_units (user_id);
CREATE INDEX IF NOT EXISTS idx_core_sync_operations_user_id ON public.core_sync_operations (user_id);

-- 11.2 Foreign Key & Composite Lookup Indexes
CREATE INDEX IF NOT EXISTS idx_core_project_goals_composite ON public.core_project_goals (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_milestones_composite ON public.core_milestones (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_milestone_assessments_composite ON public.core_milestone_assessments (milestone_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_project_documents_composite ON public.core_project_documents (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_document_snapshots_composite ON public.core_document_snapshots (document_id, user_id);

CREATE INDEX IF NOT EXISTS idx_core_tasks_plan_composite ON public.core_tasks (plan_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_tasks_project_composite ON public.core_tasks (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_tasks_milestone_composite ON public.core_tasks (milestone_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_tasks_status ON public.core_tasks (user_id, status);

CREATE INDEX IF NOT EXISTS idx_core_task_knowledge_links_task ON public.core_task_knowledge_links (task_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_task_knowledge_links_item ON public.core_task_knowledge_links (knowledge_item_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_task_knowledge_links_p3 ON public.core_task_knowledge_links (p3_knowledge_unit_id, user_id);

CREATE INDEX IF NOT EXISTS idx_core_knowledge_items_type ON public.core_knowledge_items (user_id, knowledge_type, source_authority);
CREATE INDEX IF NOT EXISTS idx_core_knowledge_items_tags ON public.core_knowledge_items USING gin (tags);
CREATE INDEX IF NOT EXISTS idx_core_knowledge_relations_src ON public.core_knowledge_relations (source_item_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_knowledge_relations_tgt ON public.core_knowledge_relations (target_item_id, user_id);

CREATE INDEX IF NOT EXISTS idx_core_day_record_corrections_composite ON public.core_day_record_corrections (day_record_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_review_bottlenecks_composite ON public.core_review_bottlenecks (review_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_review_improvements_composite ON public.core_review_improvements (review_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_forecast_snapshots_composite ON public.core_forecast_snapshots (review_id, user_id);
CREATE INDEX IF NOT EXISTS idx_core_report_shares_token_hash ON public.core_report_shares (token_hash) WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_intelligence_subjects_composite ON public.intelligence_subjects (domain_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_topics_composite ON public.intelligence_topics (subject_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_learning_questions_composite ON public.intelligence_learning_questions (topic_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_knowledge_units_composite ON public.intelligence_knowledge_units (topic_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_knowledge_revisions_composite ON public.intelligence_knowledge_revisions (ku_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_evidence_ku ON public.intelligence_evidence (ku_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_evidence_source ON public.intelligence_evidence (source_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_relationships_src ON public.intelligence_relationships (source_ku_id, user_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_relationships_tgt ON public.intelligence_relationships (target_ku_id, user_id);

CREATE INDEX IF NOT EXISTS idx_intelligence_session_questions_pair ON public.intelligence_session_questions (session_id, question_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_session_kus_pair ON public.intelligence_session_kus (session_id, ku_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_session_sources_pair ON public.intelligence_session_sources (session_id, source_id);
CREATE INDEX IF NOT EXISTS idx_intelligence_application_kus_pair ON public.intelligence_application_kus (application_id, ku_id);

-- =============================================================================
-- 12. RPC FUNCTIONS & CONCURRENCY CONTROL (HARDENED SECURITY DEFINER)
-- =============================================================================

-- 12.1 Cryptographically Secure Anonymous Report Sharing RPC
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

-- 12.2 Atomic Optimistic Concurrency Control (OCC) & Idempotent Mutation RPC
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
    p_payload := pg_catalog.jsonb_set(p_payload, '{user_id}', pg_catalog.to_jsonb(v_user_id));
    p_payload := pg_catalog.jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id));

    -- Query current server revision
    EXECUTE pg_catalog.format('SELECT server_revision FROM public.%I WHERE id = $1 AND user_id = $2', p_table_name)
    INTO v_current_rev
    USING p_entity_id, v_user_id;

    -- Operation: UPSERT
    IF p_operation = 'UPSERT' THEN
        -- Case A: Entity does not exist -> Insert new record
        IF v_current_rev IS NULL THEN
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
            IF v_current_rev != p_expected_server_revision THEN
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
        ELSIF v_current_rev != p_expected_server_revision THEN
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

COMMENT ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) IS 'Atomic OCC update and idempotent operation deduplication for client sync queue with strict column allowlists.';

REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_entity_mutation(UUID, TEXT, UUID, INT, TEXT, JSONB) TO authenticated;

-- =============================================================================
-- 13. SEED DATA (Shared Foundational Doctrine)
-- =============================================================================

INSERT INTO public.intelligence_foundations (id, name, description)
VALUES 
    ('human_understanding', 'Human Understanding', 'Pillar exploring biology, cognitive psychology, decision making, mental models, and human behavior.'),
    ('reality_understanding', 'Reality Understanding', 'Pillar exploring physics, computer science, mathematics, economics, systems, and universal realities.')
ON CONFLICT (id) DO UPDATE 
SET name = EXCLUDED.name, description = EXCLUDED.description;
