# Yash OS — Existing Database Audit & Clean Rebuild Foundation

> **Document ID:** AUDIT-DB-001  
> **Status:** COMPLETED & VERIFIED  
> **Date:** 2026-11-25  
> **Author:** Antigravity Engineering (Senior Full-Stack Engineer & Database Architect)  
> **Branch:** `feature/database-foundation`  
> **Target Repositories:**  
> • Active Workspace: `d:\yash-os v0.1\os-by-yash` (Branch: `feature/database-foundation`, base: `37dfb8a`)  
> • Canonical Architecture: `d:\yash-os v0.1\yash-os` (Branch: `feature/database-foundation`, base: `88d5b92`)

---

## 1. Executive Summary

Yash OS is a private, single-owner personal operating system designed exclusively for one user ("Yash"). Its primary mission is to unify **Founder Execution (P1)**, **Cashflow Infrastructure & Financial Markets (P2)**, and **Learning & Knowledge Intelligence (P3)** into a seamless daily operating loop.

### 1.1 Current Technical State

1. **Frontend Foundation (100% Complete & Stable):**  
   The frontend is fully implemented, responsive, and robust. It passes **31 out of 31 Vitest test suites (256 of 256 unit/integration tests passing)**, compiles with **zero TypeScript errors (`tsc --noEmit`)**, and compiles a production bundle via Vite + Nitro / Cloudflare Modules in **1.72 seconds**.
2. **Authoritative Persistence Today (100% LocalStorage):**  
   The application operates entirely offline inside the browser. Data is persisted across two primary LocalStorage keys:
   - `"yash-os-v1"`: Contains the monolithic `OSState` (Profile, Preferences, Priorities, P1 Projects, P2 Trading Operation, Global Knowledge library, Daily Plans, Tasks, Day Records, and Period Reviews).
   - `"yash-os-p3-v1"`: Contains the modular `P3StorageSchema` (Foundations, Domains, Subjects, Topics, Learning Sessions, Knowledge Units, Sources, Evidence, Knowledge Relationships, Applications, and Capture Inbox).
   - `"yash-os-p3-active-inquiry-*"`: Ephemeral keys storing in-progress guided inquiry sessions.
3. **Database Architecture & Supabase Status (Disconnected Greenfield):**  
   Extensive database planning (24 documents, 47 SQL tables, 4 functions, 48 RLS policies) has been authored and tested in isolated validation. However:
   - **Zero application connection:** There is **no Supabase client initialized in the frontend** (`@supabase/supabase-js` is not imported anywhere in `src/`).
   - **Zero production database modifications:** The linked production project `yash-os-production` (`igjfhecguvamieivzgze`) contains **0 public tables** and is completely untouched.
   - **Architectural Mismatch & Gaps:** The 47-table schema omits dedicated storage for the frontend's top-level **Global Knowledge library** (`state.knowledge: KnowledgeItem[]`), while adding speculative enterprise infrastructure (e.g. 4 audit snapshot tables) that have no corresponding frontend UI, forms, or consumers.

---

## 2. Git and Repository State

To safeguard the existing frontend and ensure complete recovery safety, dedicated branches were created:

| Repository Directory                                   | Remote Repository URL                                            | Base Branch                     | Starting Commit | Audit Branch Created          | Working Tree State                                                 |
| :----------------------------------------------------- | :--------------------------------------------------------------- | :------------------------------ | :-------------- | :---------------------------- | :----------------------------------------------------------------- |
| **`d:\yash-os v0.1\os-by-yash`** (Active Workspace)    | `https://github.com/iter8ossupport-sys/Yash-OS-fron...-done.git` | `feature/priority-3-rebuild-v1` | `37dfb8a`       | `feature/database-foundation` | Untracked `supabase/`, uncommitted `vite.config.ts` (allowedHosts) |
| **`d:\yash-os v0.1\yash-os`** (Canonical Architecture) | `https://github.com/iter8ossupport-sys/yash-os.git`              | `main`                          | `88d5b92`       | `feature/database-foundation` | Untracked `docs/02-database/`, `scripts/`, `supabase/`             |

### Recovery & Isolation Guarantee

- **No frontend modifications:** Zero frontend component, route, or logic files were modified or deleted.
- **No uncommitted loss:** Working tree files were preserved without stashing, resetting, or rebasing.
- **Instant Rollback:** If this audit or subsequent database work is abandoned, checkout of `feature/priority-3-rebuild-v1` (in `os-by-yash`) or `main` (in `yash-os`) restores the pristine original state immediately.

---

## 3. Frontend Inventory

The frontend is built on **React 19**, **TanStack Router**, **TanStack React Start (Nitro SSR)**, **Tailwind CSS v4**, **Radix UI**, and **@xyflow/react**.

```mermaid
flowchart TD
    subgraph UI ["Yash OS Frontend Application (7 Routes)"]
        R1["/ (Today / Hero / Loop)"]
        R2["/plan (Daily Planning Wizard)"]
        R3["/execute (Focus Mode & Live Timer)"]
        R4["/projects (P1 Portfolio & P2 Cashflow)"]
        R5["/knowledge (Global Graph & P3 Learning)"]
        R6["/reviews (Period Reviews & Analytics Hub)"]
        R7["/settings (Profile, Security, Backup/Restore)"]
    end

    subgraph State ["Client State Management (React Context)"]
        S1["OSProvider (OSState)"]
        S2["P3Provider (P3StorageSchema)"]
    end

    subgraph Storage ["Browser LocalStorage (Current Truth)"]
        L1[("yash-os-v1")]
        L2[("yash-os-p3-v1")]
        L3[("yash-os-p3-active-inquiry-*")]
    end

    R1 & R2 & R3 & R4 & R6 & R7 --> S1 --> L1
    R5 --> S2 --> L2 & L3
```

### 3.1 Route Breakdown & Functional Inventory

#### 1. Today View (`/` — `src/routes/index.tsx`)

- **Purpose:** The primary daily cockpit for the founder.
- **Information Displayed:**
  - Hero greeting, North Star ("Build a lasting technological enterprise"), Trajectory, and North Star Long.
  - Daily Target progress gauge (e.g. 480 target minutes vs actual deep work completed).
  - Priority distribution breakdown (P1: Founder Execution, P2: Cashflow Infrastructure, P3: Learning Intelligence).
  - Daily Loop status cards: Plan (planning/approved), Execute (tasks remaining/in progress), Review (pending/finalized).
  - Active Task card with quick timer controls.
  - Strategic Context bar displaying active milestones.
- **User Actions:** Quick task creation, task completion toggle, switching active focus task.
- **Persistence Requirement:** Profile foundation, daily target, active task reference, day's plan status.

#### 2. Daily Planning (`/plan` — `src/routes/plan.tsx`)

- **Purpose:** Multi-step daily alignment wizard structured into 3 sequential steps:
  1. _Context Step:_ Plan Date, Day Type (`execution`, `review`, `rest`, `buffer`), Energy level (`high`, `med`, `low`).
  2. _Allocation Step:_ Defining up to 3 daily outcomes, task scheduling, priority selection (P1/P2/P3), estimated durations, and strategic alignment tags (`northStar`, `mission`, `trajectory`).
  3. _Approval Step:_ Outcome recommendation engine matches open project goals; founder locks and approves the plan.
- **User Actions:** Add/edit/delete tasks, adjust minutes, select strategic goals, approve plan.
- **Persistence Requirement:** `Plan` record with nested `Task[]`, updated `OSState.plan`, and historical retention.

#### 3. Focus Mode & Task Execution (`/execute` — `src/routes/execute.tsx`)

- **Purpose:** Real-time deep work execution environment.
- **Information Displayed:** Live stopwatch/timer (elapsed vs estimated time), active task details, linked knowledge item context, completion checklist, next recommended task.
- **User Actions:**
  - Start, pause, resume, reset live timer.
  - Progress task status: `pending` → `in_progress` → `done` | `blocked` | `cancelled`.
  - Open Task Closeout dialog: enter notes, log actual minutes, capture real-time learnings.
  - Link Global Knowledge item to the active task (`KnowledgeSelectModal`).
  - Trigger Emergency Pause modal (`EmergencyPauseModal`) to capture unexpected interruptions.
- **Persistence Requirement:** Task execution duration, task status transitions, task notes, completed timestamp, interrupt history.

#### 4. Project Portfolio & Cashflow (`/projects` — `src/routes/projects.tsx`)

- **Purpose:** Dual-engine portfolio management supporting both P1 Founder Projects and P2 Cashflow/Trading.
- **Subsections:**
  - _P1 Founder Projects:_ Project list filtered by status (`active`, `paused`, `completed`, `backlog`), Lifecycle phases (`inception`, `planning`, `execution`, `scaling`, `maintenance`, `transition`), Project Goals with target dates and metrics, Milestones with formal criteria, assessment records, and approval signoffs (`MilestoneAssessmentModal`), Project Documents (PRD, System Spec, Architecture, Legal Compliance).
  - _P2 Cashflow Infrastructure (`Priority2CashflowSection.tsx`):_
    - **Workstream A (Trading Execution):** Financial transition plan (current vs target monthly cashflow, runway, cash allocation policies), Trading Operating Profile (stage: paper/eval/funded, risk rules, daily drawdown limits, routines), Strategies & Execution Systems, Trading Accounts (balances, limits, prop firm rules), Trading Experiments & Session Records (`RecordTradingSessionModal`), Risk Incidents catalog.
    - **Workstream B (Quantitative Fintech):** Algorithmic systems, legal compliance tracker (`LegalComplianceEditorModal` covering jurisdiction, licensing, disclaimers, data governance).
- **Persistence Requirement:** Permanent project entities, milestones, assessments, documents, trading operations, trading accounts, trade execution logs, risk incidents.

#### 5. Learning Intelligence & Global Knowledge (`/knowledge` — `src/routes/knowledge.tsx`)

- **Purpose:** Complete dual-mode intelligence workspace:
  - _Tab 1 — Global Knowledge Library:_
    - Curated principles, methods, frameworks, and custom knowledge items (`KnowledgeItem[]`).
    - Interactive visual graph projection (`KnowledgeGraphView.tsx` powered by `@xyflow/react` and `KnowledgeMemoryAdapter.ts`).
    - Inspect node context, source references, format data (`KnowledgeContextInspector.tsx`).
    - Filter by priority (P1/P2/P3), tag, format, and confidence.
  - _Tab 2 — P3 Learning & Capability Intelligence (`src/priority3/`):_
    - 4 Core Foundations: `human_understanding`, `systems_construction`, `capital_markets`, `strategic_clarity`.
    - Hierarchical Taxonomy: Domains → Subjects → Topics.
    - Guided Inquiry Engine (`GuidedLearningEngine.tsx`): Socratic inquiry sessions, question formulation, resource synthesis.
    - Knowledge Units (KUs): Atomic verified insights with core thesis, confidence rating (1–5), and evidence citations.
    - Evidence Records: Source URLs, quotes, observation notes.
    - Knowledge Relationships: Directed edges (`builds_upon`, `contradicts`, `analogous_to`, `applies_to`, `requires`).
    - Application Records: Real-world execution trials validating theoretical KUs against reality.
    - Capture Inbox: Quick capture of unclassified notes awaiting synthesis.
- **Persistence Requirement:** Full relational persistence of both Global Knowledge items and P3 taxonomy, KUs, evidence, relationships, and inquiry sessions.

#### 6. Period Reviews & Analytics Hub (`/reviews` — `src/routes/reviews.tsx`)

- **Purpose:** Multi-horizon retrospective analysis and bottleneck elimination.
- **Subsections:**
  - _Period Reviews:_ Daily, weekly, monthly, quarterly, and annual review workflows (`ReviewOverview.tsx`, `DailyReviewView.tsx`, `MonthlyReviewView.tsx`).
  - _Day Records:_ Planned vs actual minutes, deep work ratio, focus score, energy ratings, wins, bottlenecks, improvements.
  - _Bottlenecks Catalog (`BottlenecksView.tsx`):_ Severity (`low`, `medium`, `high`, `critical`), status (`active`, `mitigated`, `resolved`), affected projects/workstreams.
  - _Actionable Improvements (`ImprovementsView.tsx`):_ Proposed, in-progress, implemented, and verified actions.
  - _Analytics Hub (`AnalyticsHubView.tsx`):_ Historical deep work trends, P1/P2/P3 time allocation splits, milestone forecasts, AI insight cards, system alerts.
  - _Report Sharing & Settings:_ Review cadence settings, custom metric definitions, export configurations.
- **Persistence Requirement:** Day records, period reviews, bottleneck logs, improvement items, forecast snapshots, alert configurations.

#### 7. Workspace Settings (`/settings` — `src/routes/settings.tsx`)

- **Purpose:** Configuration, profile management, and data lifecycle operations.
- **Subsections:**
  - _Founder Profile:_ Name, email, timezone, daily deep work target (minutes), North Star and Mission.
  - _Appearance & Daily Preferences:_ Theme (`dark`, `light`, `system`), timer sound, notifications, day-type hour allocations.
  - _Security & Privacy:_ Application lock PIN (4-digit hash), biometric authentication (WebAuthn credentials).
  - _Storage Diagnostic:_ Quota calculation, byte size inspector.
  - _Backup & Export:_ Unified JSON export bundling primary OSState, P3 intelligence, and active inquiries.
  - _Restore & Import:_ JSON schema validator and state restorer.
  - _Reset:_ Selective or complete factory wipe of browser storage.
- **Persistence Requirement:** Founder profile, user preferences, security hash, backup/restore payloads.

---

## 4. Existing Database Inventory

The canonical repository `yash-os` contains extensive database assets developed in previous phases:

### 4.1 SQL Migration Assets

- **File:** `supabase/migrations/20261123203000_yash_os_initial_schema.sql` (1,375 lines, 74.2 KB)
- **Contents:**
  - **47 Tables:**
    - 1 System Registry: `system_schema_migrations`
    - 16 Core Domain: `core_profiles`, `core_user_settings`, `core_projects`, `core_project_goals`, `core_milestones`, `core_project_documents`, `core_daily_plans`, `core_tasks`, `core_day_records`, `core_period_reviews`, `core_review_bottlenecks`, `core_review_improvements`, `core_forecast_snapshots`, `core_review_ai_insights`, `core_review_alerts`, `core_report_shares`
    - 9 Trading Domain: `trading_profiles`, `trading_financial_transition_plans`, `trading_strategies`, `trading_execution_systems`, `trading_accounts`, `trading_experiments`, `trading_execution_records`, `trading_performance_history`, `trading_risk_incidents`
    - 13 Intelligence Entities: `intelligence_foundations`, `intelligence_domains`, `intelligence_subjects`, `intelligence_topics`, `intelligence_sources`, `intelligence_learning_questions`, `intelligence_learning_sessions`, `intelligence_knowledge_units`, `intelligence_evidence`, `intelligence_knowledge_relationships`, `intelligence_application_records`, `intelligence_capture_inbox`, `intelligence_learning_context`
    - 4 Intelligence Junctions: `intelligence_session_questions`, `intelligence_session_knowledge_units`, `intelligence_session_sources`, `intelligence_application_knowledge_units`
    - 4 Audit History Tables: `audit_knowledge_revisions`, `audit_document_snapshots`, `audit_milestone_assessments`, `audit_day_record_corrections`
  - **4 Functions:** `handle_updated_at()`, `get_global_knowledge_graph(UUID)`, `approve_daily_plan(UUID, JSONB)`, `run_integrity_audit()`
  - **29 Secondary Indexes + 47 PK Indexes + 10 Unique Indexes = 86 Total Indexes**
  - **48 Row Level Security Policies** (47 tables with forced RLS)
  - **235 Constraints** (47 PKs, 76 FKs, 102 CHECK constraints, 10 UNIQUE constraints)

### 4.2 Security Test Suite

- **File:** `supabase/tests/security_tests.sql` (318 lines, 12.4 KB)
- **Contents:** 14 automated assertions (SEC-01 through SEC-11) verifying RLS blocking, cross-tenant isolation, parent-child inheritance, and RPC execution security.

### 4.3 Database Architecture Documentation Suite

Located in `docs/02-database/` (24 files totaling over 4,000 lines of specifications):

1. `SUPABASE_DATABASE_ARCHITECTURE.md`: High-level multi-tier cloud vision.
2. `POSTGRESQL_SCHEMA_DESIGN.md`: Detailed table definitions and data dictionaries.
3. `RLS_POLICY_MATRIX.md`: Security policies and permission matrix.
4. `DATABASE_DECISIONS.md`: Architectural decisions log (ADRs 001–009).
5. `DATA_MIGRATION_PLAN.md`: LocalStorage to PostgreSQL transition plan.
6. `BACKUP_AND_RECOVERY_PLAN.md`: Logical export and disaster recovery procedures.
7. `SUPABASE_MIGRATION_EXECUTION_GUIDE.md`: Step-by-step CLI deployment runbook.
8. `ISOLATED_MIGRATION_VALIDATION_REPORT.md`: Phase 2.7 validation results on test project `zkmazghktxystigyqgki`.

---

## 5. Implementation Status

| Component / Layer              |    Status Classification     | Evidence & Actual Technical Reality                                                                    |
| :----------------------------- | :--------------------------: | :----------------------------------------------------------------------------------------------------- |
| **Frontend UI & Components**   |   **COMPLETED & WORKING**    | All 7 routes functional; 256/256 tests passing; builds cleanly.                                        |
| **LocalStorage State Engines** |   **COMPLETED & WORKING**    | `store.tsx` (`yash-os-v1`), `storageEngine.ts` (`yash-os-p3-v1`), schema v1–v5 migrations active.      |
| **JSON Export / Restore**      |   **COMPLETED & WORKING**    | `exportService.ts` and `settings/service.ts` serialize complete state.                                 |
| **PIN & Biometric Security**   |   **COMPLETED & WORKING**    | SHA-256 PIN hashing and WebAuthn biometrics implemented in `settings/service.ts`.                      |
| **Supabase SQL Schema**        |  **COMPLETED BUT UNLINKED**  | 47 tables validated in isolated DB; passes all 14 security tests.                                      |
| **Frontend Supabase Client**   |     **NOT IMPLEMENTED**      | Zero `@supabase/supabase-js` imports in `src/`. Zero environment variables connected.                  |
| **Persistence Repositories**   |    **PLANNED / PARTIAL**     | `contracts.ts` defines `IRepository` and `IPersistenceAdapter`, but no Supabase concrete class exists. |
| **Audit Table Integration**    | **OVER-ENGINEERED / UNUSED** | 4 audit tables in SQL have zero corresponding frontend UI, forms, or queries.                          |
| **Global Knowledge Table**     |   **MISSING IN DATABASE**    | `KnowledgeItem[]` in `OSState.knowledge` was omitted from the relational schema.                       |
| **Cloud Automated Backup**     |     **NOT IMPLEMENTED**      | Scripts exist (`scripts/database/backup-database.ps1`), but no cloud cron or storage sync exists.      |

---

## 6. Reusable Work

The following work is sound, verified, and must be retained:

1. **Frontend Domain Types (`src/lib/os/types/*.ts`):**  
   The TypeScript models for Core, Projects, Trading, Learning, Knowledge, and Reviews represent the exact, authoritative domain model of the application.
2. **Validated Core Relational DDL:**  
   The table definitions for `core_projects`, `core_milestones`, `core_daily_plans`, `core_tasks`, `core_day_records`, and `trading_*` in `20261123203000_yash_os_initial_schema.sql` are structurally sound, enforce strict foreign key integrity, and have been proven in isolated execution.
3. **P3 Modular Taxonomy Schema:**  
   The relational structure for `intelligence_foundations`, `domains`, `subjects`, `topics`, `sessions`, `knowledge_units`, `evidence`, and `relationships` accurately mirrors `P3StorageSchema`.
4. **Security & RPC Patterns:**  
   The `SECURITY DEFINER` hardening pattern (`SET search_path = ''`, internal `auth.uid() = caller_id` verification, least-privilege grants/revokes) is robust and reusable for backend operations.
5. **Decoupled Architecture Principle:**  
   The architecture's insistence on preserving offline LocalStorage execution while preparing a clean database backend allows progressive rollout with zero user-facing downtime.

---

## 7. Conflicts, Problems, and Technical Debt

### 7.1 Conflict 1: The Omission of Global Knowledge (`KnowledgeItem[]`)

- **Problem:** In the frontend, `OSState.knowledge` holds curated principles, methods, frameworks, and custom guidelines used across Plan, Execute, and Reviews. It is projected into the ReactFlow visual graph via `KnowledgeMemoryAdapter.ts`.
- **Database Defect:** The 47-table SQL schema only defined `intelligence_knowledge_units` (P3 KUs). It did **not** create a table for `core_knowledge_items`. Furthermore, `core_tasks.knowledge_unit_id` in SQL points to `intelligence_knowledge_units(id)`, whereas the frontend `Task.knowledgeItemId` links to `state.knowledge.id`.
- **Resolution Required:** Add a clean `core_knowledge_items` table (or normalize Global Knowledge into a unified entity) with a format JSONB column for `formatData` (Principle/Method/Framework/Custom).

### 7.2 Conflict 2: Speculative Audit Tables with No Frontend Consumers

- **Problem:** Previous architectural drafts created 4 separate audit tables (`audit_knowledge_revisions`, `audit_document_snapshots`, `audit_milestone_assessments`, `audit_day_record_corrections`).
- **Reality:** The frontend does not record, query, or display historic diffs for these tables. In `OSState`, assessments and snapshots are stored as nested JSON arrays on the parent entity.
- **Resolution Required:** Consolidate audit snapshots into JSONB history columns on parent tables (`milestones`, `documents`), or retain only if minimal triggers are used. Avoid adding relational overhead that no UI reads.

### 7.3 Conflict 3: Multi-Tenant RLS Overhead for a Single-Owner Personal OS

- **Problem:** Yash OS is exclusively for one founder. The SQL schema implements 48 RLS policies with complex correlated subqueries on child and junction tables to prevent cross-tenant leakage.
- **Reality:** While RLS is valuable defense-in-depth, treating Yash OS like a multi-tenant SaaS application created subtle bugs (such as the 17 table qualification errors caught in Phase 2.7) and adds unnecessary query planning overhead.
- **Resolution Required:** Retain simple owner-check RLS (`auth.uid() = user_id`), but avoid overly elaborate multi-join subqueries where foreign key cascades already enforce integrity.

### 7.4 Conflict 4: Storage Fragmentation (Two Disconnected LocalStorage Trees)

- **Problem:** The frontend currently maintains two completely disconnected storage drivers:
  - `store.tsx` updates `yash-os-v1` via standard React state.
  - `storageEngine.ts` updates `yash-os-p3-v1` via an independent `P3StorageEngine` and `P3Provider`.
  - Active inquiry drafts live under dynamic keys `yash-os-p3-active-inquiry-*`.
- **Resolution Required:** The backend database should unify these into a coherent relational schema under a single `user_id`, eliminating the dual-storage rift.

### 7.5 Conflict 5: Ephemeral Active Timer State in Persistent Store

- **Problem:** `OSState` in LocalStorage stores `activeTaskId`, `interruptedTaskId`, `draft`, and `draftStage`.
- **Database Defect:** If the frontend writes to Supabase on every state change, running a 1-second live execution timer would trigger hundreds of database write calls or network requests.
- **Resolution Required:** Transient timer ticks, stopwatch elapsed milliseconds, and uncommitted form drafts must remain client-side state. The database should only receive state transitions (`task_started`, `task_paused`, `task_completed`).

---

## 8. Frontend-to-Database Mapping Matrix

This matrix maps every frontend section, state property, and TypeScript model to its relational database counterpart:

| Frontend Section            | Frontend State Property                     | TypeScript Domain Model                     | Relational Target Table                                  | Mapping Status & Notes                                                                                            |
| :-------------------------- | :------------------------------------------ | :------------------------------------------ | :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **Profile & Foundation**    | `state.userName`, `state.foundation`        | `OSState['foundation']`                     | `public.core_profiles`                                   | **Mapped:** Name, timezone, target, mission, trajectory.                                                          |
| **User Settings**           | `state.theme`, `state.prefs`                | `OSState['prefs']`                          | `public.core_user_settings`                              | **Mapped:** Day-type hours, timer, notifications.                                                                 |
| **Strategic Priorities**    | `state.priorities`                          | `Priority[]`                                | `public.core_user_settings.priorities` _(or table)_      | **Consolidate:** 3 fixed priorities (P1, P2, P3); best stored as configuration JSONB or enum.                     |
| **Strategic Goals**         | `state.goals`                               | `Goals` (Level A/B/C)                       | `public.core_project_goals` / `core_profiles`            | **Partially Mapped:** High-level Level A/B/C goals need clear home in profile or goals table.                     |
| **Daily Plans**             | `state.plan`                                | `Plan` (`src/lib/os/types/core.ts`)         | `public.core_daily_plans`                                | **Mapped:** Date, day_type, energy, outcomes, review.                                                             |
| **Tasks**                   | `state.plan.tasks`                          | `Task` (`src/lib/os/types/core.ts`)         | `public.core_tasks`                                      | **Mapped:** Title, duration, status, project_id, milestone_id. _(Fix: point knowledge link to Global Knowledge)_. |
| **Execution Timer**         | `state.activeTaskId`, `elapsed`             | Live Timer State                            | _Client-Side Only_                                       | **Exclude:** Ephemeral timer state; only persist completed duration.                                              |
| **Projects**                | `state.projects`                            | `Project` (`src/lib/os/types/projects.ts`)  | `public.core_projects`                                   | **Mapped:** Name, objective, status, priority_id, deadline.                                                       |
| **Project Milestones**      | `project.milestones`                        | `Milestone`                                 | `public.core_milestones`                                 | **Mapped:** Title, target_date, status, criteria.                                                                 |
| **Project Documents**       | `project.documents` / `docs`                | `ProjectDocument`                           | `public.core_project_documents`                          | **Mapped:** Type, title, content (JSONB), version.                                                                |
| **P2 Trading Profile**      | `state.tradingOperation.operatingProfile`   | `TradingOperatingProfile`                   | `public.trading_profiles`                                | **Mapped:** Stage, risk_rules, routines.                                                                          |
| **P2 Transition Plan**      | `state.tradingOperation.transitionPlan`     | `FinancialTransitionPlan`                   | `public.trading_financial_transition_plans`              | **Mapped:** Runway, target cashflow, allocation policy.                                                           |
| **P2 Strategies & Systems** | `state.tradingOperation.strategies`         | `TradingStrategy[]`                         | `public.trading_strategies`, `trading_execution_systems` | **Mapped:** Instruments, timeframes, rules.                                                                       |
| **P2 Accounts & Trades**    | `tradingOperation.accounts / records`       | `TradingAccount[]`, `ExecutionRecord[]`     | `public.trading_accounts`, `trading_execution_records`   | **Mapped:** Balance, broker, entries/exits, PnL, adherence.                                                       |
| **Global Knowledge**        | `state.knowledge`                           | `KnowledgeItem[]`                           | `public.core_knowledge_items`                            | ⚠️ **MISSING:** Must be added to database schema.                                                                 |
| **P3 Taxonomy**             | `p3.foundations, domains, subjects, topics` | `FoundationEntity[]`, etc.                  | `public.intelligence_foundations` .. `topics`            | **Mapped:** 4 foundations, hierarchical tree.                                                                     |
| **P3 Inquiry Sessions**     | `p3.sessions, questions`                    | `LearningSessionEntity[]`                   | `public.intelligence_learning_sessions`, `questions`     | **Mapped:** Goals, active questions, reflections.                                                                 |
| **P3 Knowledge Units**      | `p3.knowledgeUnits`                         | `KnowledgeUnitEntity[]`                     | `public.intelligence_knowledge_units`                    | **Mapped:** Title, summary, thesis, confidence.                                                                   |
| **P3 Evidence & Graph**     | `p3.evidence, relationships`                | `EvidenceEntity[]`, `RelationshipEntity[]`  | `public.intelligence_evidence`, `relationships`          | **Mapped:** Citations, graph edges (`source_ku` → `target_ku`).                                                   |
| **P3 Applications**         | `p3.applications`                           | `ApplicationRecordEntity[]`                 | `public.intelligence_application_records`                | **Mapped:** Real-world execution trials.                                                                          |
| **Reviews & History**       | `state.history`                             | `DayRecord[]`                               | `public.core_day_records`                                | **Mapped:** Date, minutes, score, wins, metrics.                                                                  |
| **Period Reviews**          | `state.periodReviews`                       | `PeriodReviewRecord[]`                      | `public.core_period_reviews`                             | **Mapped:** Period type, start/end date, summary.                                                                 |
| **Bottlenecks & Actions**   | `state.bottlenecks`, `improvements`         | `ReviewBottleneck[]`, `ReviewImprovement[]` | `public.core_review_bottlenecks`, `improvements`         | **Mapped:** Severity, status, action items.                                                                       |
| **Analytics & Alerts**      | `state.aiInsights`, `reviewAlerts`          | `ReviewAIInsight[]`, `ReviewAlert[]`        | `public.core_review_ai_insights`, `alerts`               | **Mapped:** Insight type, alert severity.                                                                         |

---

## 9. Proposed Database Requirements

Derived strictly from the actual frontend implementation:

1. **Single-Owner Authentication & Authorization:**
   - One authoritative founder user (`auth.users`).
   - Explicit owner check on all read/write operations (`user_id = auth.uid()`).
   - Zero multi-tenant complexity; clean and fast query execution.
2. **Authoritative Cloud Source of Truth:**
   - Supabase PostgreSQL 17 is the primary persistent store.
   - LocalStorage becomes a resilient offline read cache and fallback, not the primary truth.
3. **Relational Integrity with Cascading Deletions:**
   - Child entities (Tasks, Milestones, Documents, Evidence, Knowledge Relationships) must cascade delete when parent entities (Plan, Project, KU) are deleted.
4. **First-Class Global Knowledge Support:**
   - The database must include a dedicated `core_knowledge_items` table supporting Principles, Methods, Frameworks, and Custom guidelines, with source references linking to P1 projects/tasks and P2 strategies.
5. **Separation of Ephemeral and Persistent State:**
   - The database must NOT store transient timer seconds or live in-memory form drafts.
6. **Unified P3 Intelligence Schema:**
   - P3 Learning taxonomy, sessions, KUs, and relationships must be directly queryable alongside Core projects, enabling cross-priority analytics.

---

## 10. Proposed Entity and Relationship Inventory

```mermaid
erDiagram
    core_profiles ||--o{ core_projects : owns
    core_profiles ||--o{ core_daily_plans : plans
    core_profiles ||--o{ core_day_records : logs
    core_profiles ||--o{ core_knowledge_items : curates
    core_profiles ||--o{ trading_strategies : develops
    core_profiles ||--o{ intelligence_learning_sessions : conducts
    core_profiles ||--o{ intelligence_knowledge_units : verifies

    core_projects ||--o{ core_milestones : contains
    core_projects ||--o{ core_project_documents : attaches

    core_daily_plans ||--o{ core_tasks : schedules
    core_projects ||--o{ core_tasks : references
    core_knowledge_items ||--o{ core_tasks : informs

    trading_strategies ||--o{ trading_execution_systems : implements
    trading_strategies ||--o{ trading_execution_records : executes

    intelligence_knowledge_units ||--o{ intelligence_evidence : supported_by
    intelligence_knowledge_units ||--o{ intelligence_knowledge_relationships : source_target
    intelligence_learning_sessions ||--o{ intelligence_learning_questions : explores
```

### Proposed Consolidated Entities (Practical Foundation)

| Domain      | Entity Name                    | Primary Purpose                                    | Key Foreign Keys                   | Frontend Justification         |
| :---------- | :----------------------------- | :------------------------------------------------- | :--------------------------------- | :----------------------------- |
| **Core**    | `core_profiles`                | Founder profile, North Star, daily target          | `auth.users(id)`                   | Settings, Today Hero           |
| **Core**    | `core_user_settings`           | Theme, day-type hours, preferences                 | `user_id` → `core_profiles(id)`    | Workspace Settings             |
| **Core**    | `core_projects`                | P1 Founder Projects & P2 Fintech Projects          | `user_id` → `core_profiles(id)`    | `/projects` Portfolio          |
| **Core**    | `core_milestones`              | Project milestone criteria & assessments           | `project_id` → `core_projects(id)` | Project Details                |
| **Core**    | `core_project_documents`       | PRDs, specs, legal compliance docs                 | `project_id` → `core_projects(id)` | Project Document Editor        |
| **Core**    | `core_daily_plans`             | Daily plans, day type, energy, outcomes            | `user_id` → `core_profiles(id)`    | `/plan` Wizard                 |
| **Core**    | `core_tasks`                   | Actionable scheduled tasks                         | `plan_id` → `core_daily_plans(id)` | `/plan`, `/execute`            |
| **Core**    | `core_knowledge_items`         | **Global Knowledge library** (Principles, Methods) | `user_id` → `core_profiles(id)`    | `/knowledge`, Knowledge Modals |
| **Core**    | `core_day_records`             | Daily execution history, minutes, score            | `user_id` → `core_profiles(id)`    | `/reviews` History             |
| **Reviews** | `core_period_reviews`          | Weekly, monthly, quarterly reviews                 | `user_id` → `core_profiles(id)`    | `/reviews` Overview            |
| **Reviews** | `core_review_bottlenecks`      | Bottleneck tracking & mitigation                   | `user_id` → `core_profiles(id)`    | `/reviews` Bottlenecks         |
| **Reviews** | `core_review_improvements`     | Actionable process improvements                    | `user_id` → `core_profiles(id)`    | `/reviews` Improvements        |
| **Trading** | `trading_profiles`             | Operating stage, routines, risk rules              | `user_id` → `core_profiles(id)`    | P2 Workstream A                |
| **Trading** | `trading_transition_plans`     | Financial runway & target cashflow                 | `user_id` → `core_profiles(id)`    | P2 Transition Tab              |
| **Trading** | `trading_strategies`           | Strategies, setups, markets                        | `user_id` → `core_profiles(id)`    | P2 Strategies Tab              |
| **Trading** | `trading_accounts`             | Broker & prop accounts, drawdown limits            | `user_id` → `core_profiles(id)`    | P2 Accounts Tab                |
| **Trading** | `trading_execution_records`    | Live trades, PnL, rule adherence                   | `user_id` → `core_profiles(id)`    | Record Session Modal           |
| **Intel**   | `intelligence_taxonomy`        | Foundations, domains, subjects, topics             | `user_id` → `core_profiles(id)`    | P2/P3 Taxonomy Browser         |
| **Intel**   | `intelligence_sessions`        | Socratic inquiry & learning sessions               | `user_id` → `core_profiles(id)`    | Guided Learning Engine         |
| **Intel**   | `intelligence_knowledge_units` | Atomic verified insights (KUs)                     | `user_id` → `core_profiles(id)`    | Knowledge Hub                  |
| **Intel**   | `intelligence_evidence`        | Source citations, quotes, URLs                     | `ku_id` → `knowledge_units(id)`    | Evidence Inspector             |
| **Intel**   | `intelligence_relationships`   | Graph edges between KUs                            | `source_ku`, `target_ku`           | ReactFlow Graph                |

---

## 11. Missing Information (Open Architectural Questions)

The following questions cannot be answered by code inspection alone and require founder decisions:

1. **Global Knowledge vs P3 Knowledge Units:**  
   Should `state.knowledge` (Global Knowledge: principles/methods/frameworks) remain a separate table from `intelligence_knowledge_units` (P3 academic/research KUs), or should they be unified into a single polymorphic knowledge unit table with a `system_origin` tag (`global` vs `p3`)?
   - _Architect's Recommendation:_ Keep them separate initially (`core_knowledge_items` vs `intelligence_knowledge_units`) to mirror the current frontend components with zero regressions, then link them via relationships.
2. **Offline-First Synchronization Model:**  
   When offline, should Yash OS queue mutations in an IndexedDB/LocalStorage outbox and flush to Supabase on reconnection, or should it follow a simpler "online-authoritative, offline-read-only" model?
   - _Architect's Recommendation:_ Start with an online-authoritative model with local cache fallback; avoid building complex two-way CRDT sync until basic connectivity is proven.
3. **Single Founder Identity Provisioning:**  
   How should the single founder authenticate?
   - Option A: Magic Link / Email OTP to Yash's personal email via Supabase Auth.
   - Option B: Single pre-seeded founder account with session token auto-refresh.

---

## 12. Recommended Implementation Sequence

A practical, staged sequence to complete the database cleanly:

```mermaid
flowchart LR
    S1["1. Schema Adjustment<br/>(Add core_knowledge_items,<br/>prune unused audit tables)"] --> S2["2. Push to Supabase<br/>(Apply clean schema<br/>to yash-os-production)"]
    S2 --> S3["3. Supabase Client SDK<br/>(Initialize @supabase/supabase-js<br/>in src/lib/supabase)"]
    S3 --> S4["4. Data Migration Utility<br/>(One-click push from<br/>LocalStorage to Supabase)"]
    S4 --> S5["5. Hybrid Persistence<br/>(Wire React Context<br/>to cloud adapter)"]
    S5 --> S6["6. Automated Backup<br/>(Logical JSON export<br/>+ PG dumps)"]
```

1. **Step 1 — Adjust Migration SQL:**
   - Add `core_knowledge_items` table to support Global Knowledge.
   - Wire `core_tasks.knowledge_item_id` to `core_knowledge_items(id)`.
   - Prune the 4 speculative audit tables to keep the schema lean.
2. **Step 2 — Deploy Clean Schema to Hosted Supabase:**
   - Apply migration to `yash-os-production` (`igjfhecguvamieivzgze`) via `npx supabase db push --remote`.
   - Generate canonical TypeScript types: `npx supabase gen types typescript`.
3. **Step 3 — Initialize Frontend Supabase Client:**
   - Install/verify `@supabase/supabase-js`.
   - Create `src/lib/supabase/client.ts` consuming `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. **Step 4 — Build One-Click Data Migration Utility:**
   - Add a migration button in `/settings` under "Storage & Persistence".
   - Reads existing `yash-os-v1` and `yash-os-p3-v1` from LocalStorage, maps records to relational rows, and inserts them atomically.
5. **Step 5 — Connect Persistence Layer:**
   - Implement `SupabasePersistenceAdapter` fulfilling `IPersistenceAdapter`.
   - Switch `OSProvider` to fetch initial state from Supabase when online, falling back to LocalStorage when offline.
6. **Step 6 — Establish Independent Logical Backups:**
   - Wire scheduled backup exports to download or send JSON snapshots independently.

---

## 13. Preservation and Risk Report

### What Was Preserved

- **100% of Frontend Code:** Zero modifications to React components, styling, routing, or domain logic.
- **100% of Test Coverage:** 31 test files and 256 unit/integration tests remain passing.
- **Existing Git Branches:** `feature/priority-3-rebuild-v1` (in `os-by-yash`) and `main` (in `yash-os`) remain untouched at their respective head commits (`37dfb8a` and `88d5b92`).
- **Existing LocalStorage Data:** The user's browser storage remains 100% intact.
- **Production Database:** The linked Supabase project `igjfhecguvamieivzgze` contains zero modifications and 0 public tables.

### Risk Assessment

- **Low Risk:** All findings are based on direct AST and static analysis of the running codebase.
- **Zero Disruption Guarantee:** Because no frontend code was modified and no production migrations were pushed, the application is in an identical working state to before the audit began.

---

## 14. Evidence and Source File References

| Evidence Item                  | Source File Path                                                                                                                             | Line Range       | Verification Status |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- | :--------------- | :-----------------: |
| Primary Storage Key            | [types.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/settings/types.ts)                                                                | Lines 4–5        |    **Verified**     |
| LocalStorage Hook              | [store.tsx](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/store.tsx)                                                                       | Lines 14, 32, 49 |    **Verified**     |
| P3 Storage Engine              | [storageEngine.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/priority3/infrastructure/persistence/storageEngine.ts)                           | Lines 13, 52–67  |    **Verified**     |
| P3 Active Inquiry Keys         | [GuidedLearningEngine.tsx](file:///d:/yash-os%20v0.1/os-by-yash/src/priority3/presentation/components/inquiry/GuidedLearningEngine.tsx)      | Lines 191, 209   |    **Verified**     |
| OSState Definition             | [core.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/types/core.ts)                                                                     | Lines 87–134     |    **Verified**     |
| Project & Legal Types          | [projects.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/types/projects.ts)                                                             | Lines 1–350      |    **Verified**     |
| P2 Trading Operation           | [trading.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/types/trading.ts)                                                               | Lines 1–190      |    **Verified**     |
| P2 Cashflow Section            | [Priority2CashflowSection.tsx](file:///d:/yash-os%20v0.1/os-by-yash/src/components/os/projects/Priority2CashflowSection.tsx)                 | Lines 27–72      |    **Verified**     |
| Global Knowledge Item          | [knowledge.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/types/knowledge.ts)                                                           | Lines 1–110      |    **Verified**     |
| Knowledge Graph Adapter        | [KnowledgeMemoryAdapter.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/knowledge/infrastructure/adapters/KnowledgeMemoryAdapter.ts)            | Lines 37–70      |    **Verified**     |
| Reviews & History Types        | [reviews.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/types/reviews.ts)                                                               | Lines 1–250      |    **Verified**     |
| Settings & Backup Service      | [service.ts](file:///d:/yash-os%20v0.1/os-by-yash/src/lib/os/settings/service.ts)                                                            | Lines 290–360    |    **Verified**     |
| Canonical SQL Migration        | [20261123203000_yash_os_initial_schema.sql](file:///d:/yash-os%20v0.1/yash-os/supabase/migrations/20261123203000_yash_os_initial_schema.sql) | Lines 1–1378     |    **Verified**     |
| Supabase Security Tests        | [security_tests.sql](file:///d:/yash-os%20v0.1/yash-os/supabase/tests/security_tests.sql)                                                    | Lines 1–318      |    **Verified**     |
| Phase 2.7 Isolated Test Report | [ISOLATED_MIGRATION_VALIDATION_REPORT.md](file:///d:/yash-os%20v0.1/yash-os/docs/02-database/ISOLATED_MIGRATION_VALIDATION_REPORT.md)        | Lines 1–177      |    **Verified**     |
