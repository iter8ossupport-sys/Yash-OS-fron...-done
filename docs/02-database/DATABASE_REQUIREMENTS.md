# Yash OS — Database Requirements & Domain Model Definition

> **Document ID:** REQ-DB-001  
> **Status:** APPROVED & DEFINITIVE  
> **Date:** 2026-11-25  
> **Author:** Antigravity Engineering (Senior Full-Stack Engineer & Database Architect)  
> **Branch:** `feature/database-requirements`  
> **Target Repositories:**  
> • Active Workspace: `d:\yash-os v0.1\os-by-yash` (Branch: `feature/database-requirements`)  
> • Canonical Architecture: `d:\yash-os v0.1\yash-os` (Branch: `feature/database-requirements`)  
> **Baseline Evidence:** Verified against 289 TypeScript/React source files, 31 Vitest suites (256/256 tests passing), 0 TypeScript errors, and production Vite+Nitro build.

---

## 1. Product and Database Purpose

### 1.1 Product Context

**Yash OS** is a private, single-owner personal operating system designed exclusively for one individual (**"Yash"**). It is **not** a multi-tenant SaaS application, not a collaborative workspace, and not a public web portal.

The application serves as the founder's daily strategic cockpit, orchestrating three core priorities into an integrated execution loop:

1. **Priority 1 (P1) — Founder Execution:** Strategic projects, multi-level goals, granular milestones, formal assessments, structured execution plans, compliance documentation, daily workload planning, active task timer execution, and output capture.
2. **Priority 2 (P2) — Cashflow Infrastructure:** Proprietary trading operations (LBES), operating profiles, market focus, risk parameters, quantitative execution systems, broker/prop accounts, trading execution journal, financial transition planning, milestone tracking, and risk incident remediation.
3. **Priority 3 (P3) — Learning & Knowledge Intelligence:** Scientific and academic inquiry system structured across permanent foundations (_Human Understanding_ and _Reality Understanding_), evolving domains, subjects, topics, core inquiry questions, deep investigation sessions, 6-section Knowledge Units (KUs) with revision histories, source catalogs, empirical evidence (supporting/challenging), semantic relationship graphs, real-world execution applications, and quick-capture inbox.
4. **Global Knowledge Library:** Cross-cutting founder strategic principles, operational methods, mental frameworks, and custom formats with interactive `@xyflow/react` graph visualization and direct task/plan linkage.
5. **Continuous Compounding & Reviews:** Daily closeout history, chronic bottleneck tracking, actionable improvements, periodic reviews (weekly, monthly, quarterly), milestone forecasting, AI/deterministic insight generation, and shareable reports.
6. **Settings & Preferences:** Founder identity profile, workspace foundations, daily operating hours per day-type, timezones, and UI appearance.

### 1.2 Current Operational Reality

Today, Yash OS functions **100% offline inside the browser**, persisting data across two primary LocalStorage keys:

- `"yash-os-v1"`: Monolithic `OSState` (~15 KB to ~150 KB JSON payload).
- `"yash-os-p3-v1"`: Modular `P3StorageSchema` (~20 KB to ~500 KB JSON payload).
- `"yash-os-p3-active-inquiry-*"`: Transient guided inquiry workflow drafts.

The frontend is complete, robust, and verified. However, relying exclusively on browser LocalStorage introduces severe risks:

- Vulnerability to browser cache wipes, private browsing isolation, or storage quotas (~5MB limit).
- Total inability to access the operating cockpit across multiple devices (e.g., laptop vs. mobile vs. dedicated workstation).
- Brittle data consistency: single JSON blob mutations mean that any concurrent tab or crash during JSON serialization risks corrupting the entire database.
- Lack of relational integrity: foreign key relations are enforced solely by client-side TypeScript logic without database-level referential guarantees.

### 1.3 Database Purpose and Scope Boundaries

The database's sole responsibility is to provide **authoritative, permanent, durable, multi-device persistence and referential integrity** via **Supabase PostgreSQL 17**, while preserving 100% of existing frontend functionality, UI components, routes, and interactions.

**Strict Scope Boundaries:**

- **Single-Owner Simplicity:** Enforce security for one authenticated founder user (`auth.uid() = user_id`). No complex multi-tenant organization hierarchies, team RBAC, or billing engines.
- **Zero Disruption to Frontend:** The database schema must be derived from the existing frontend data structures, NOT the other way around. No UI screens, routes, or workflows will be deprecated or redesigned to fit arbitrary database conventions.
- **Separation of State:** Ephemeral client state (live timer ticks, modal form buffers, wizard draft stages) must remain client-side. The database must only store permanent, historical, and configuration records.
- **Relational Rigor with Pragmatic JSONB:** Primary entities (Projects, Tasks, Milestones, Trading Accounts, Knowledge Units, Sessions) must be first-class relational tables with proper foreign keys and indexes. Nested unstructured documents (e.g., markdown content blocks, customizable checklist items, multi-factor metrics) are stored as typed JSONB columns where normalization would add friction without analytical benefit.

---

## 2. Verified Frontend Data Inventory

The following inventory is derived directly from the source code of `os-by-yash`:

| Domain                 | TypeScript Source File             | Core Interfaces / Types                                                                                                                                                                                                                                                                     | LocalStorage Key | Primary React Consumers                                                                                     |
| :--------------------- | :--------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------- | :---------------------------------------------------------------------------------------------------------- |
| **OS Core & Loop**     | `src/lib/os/types/core.ts`         | `Priority`, `DayContext`, `Task`, `Plan`, `Goals`, `Metric`, `OSState`                                                                                                                                                                                                                      | `yash-os-v1`     | `/plan`, `/execute`, `PlanWorkloadStep.tsx`, `ActiveTaskCard.tsx`                                           |
| **P1 Projects**        | `src/lib/os/types/projects.ts`     | `Project`, `ProjectGoal`, `Milestone`, `MilestoneAssessment`, `ProjectDocument`, `DocumentVersionSnapshot`, `StructuredExecutionPlan`, `LegalComplianceContent`                                                                                                                             | `yash-os-v1`     | `/projects`, `ProjectGoalsMilestonesTab.tsx`, `ProjectDocumentsTab.tsx`                                     |
| **P2 Trading**         | `src/lib/os/types/trading.ts`      | `TradingOperation`, `TradingOperatingProfile`, `FinancialTransitionPlan`, `TradingStrategy`, `TradingSystem`, `TradingAccount`, `TradingExecutionRecord`, `FinancialPerformanceRecord`, `TradingRiskIncident`                                                                               | `yash-os-v1`     | `TradingOperationView.tsx`, `TradingJournalTab.tsx`, `FinancialPlanTab.tsx`                                 |
| **Global Knowledge**   | `src/lib/os/types/knowledge.ts`    | `KnowledgeItem`, `PrincipleData`, `MethodData`, `FrameworkData`, `CustomData`, `KnowledgeSourceReference`                                                                                                                                                                                   | `yash-os-v1`     | `/knowledge`, `KnowledgeEditorModal.tsx`, `KnowledgeSelectModal.tsx`, `@xyflow/react` Graph                 |
| **Reviews & History**  | `src/lib/os/types/reviews.ts`      | `DayRecord`, `AuditRecord`, `PeriodReviewRecord`, `ReviewBottleneck`, `ReviewImprovement`, `ForecastSnapshot`, `ReviewAIInsight`, `ReviewAlert`, `ReportShareConfig`, `ReviewSettings`                                                                                                      | `yash-os-v1`     | `/reviews`, `DailyReviewView.tsx`, `WeeklyReviewView.tsx`, `MonthlyReviewView.tsx`, `HistoryReviewView.tsx` |
| **P3 Intelligence**    | `src/priority3/domain/entities.ts` | `FoundationEntity`, `DomainEntity`, `SubjectEntity`, `TopicEntity`, `LearningQuestionEntity`, `LearningSessionEntity`, `KnowledgeUnitEntity`, `SourceEntity`, `EvidenceEntity`, `KnowledgeRelationshipEntity`, `ApplicationRecordEntity`, `CaptureInboxItemEntity`, `LearningContextEntity` | `yash-os-p3-v1`  | `P3WorkspaceShell.tsx`, `P3OverviewWorkspace.tsx`, `KnowledgeUnitEditorModal.tsx`, `RecordSessionModal.tsx` |
| **Settings & Profile** | `src/lib/os/settings/types.ts`     | `ProfileSettingsData`, `AppearanceSettingsData`, `WorkspaceSettingsData`, `DailyPreferencesData`, `StorageDiagnostics`                                                                                                                                                                      | `yash-os-v1`     | `/settings`, `SettingsGeneralTab.tsx`, `SettingsBackupTab.tsx`                                              |

---

## 3. Persistent versus Temporary Data Classification

To eliminate unnecessary database writes and prevent UI latency, every data structure in the application is strictly classified into one of six persistence categories:

```mermaid
flowchart TD
    subgraph DataClassification["Yash OS Data Persistence Classification"]
        A["Incoming State / Interaction"] --> B{"Nature of Data"}
        B -->|"Core Business Record"| C["1. Permanent Persistent Data<br/>(PostgreSQL Relational Tables)"]
        B -->|"UI Buffer / Live Clock"| D["2. Temporary Client State<br/>(In-Memory / React State Only)"]
        B -->|"Computed On-The-Fly"| E["3. Derived Data<br/>(Selectors / Dynamic Views)"]
        B -->|"Immutable Log / Closeout"| F["4. Historical Data<br/>(Append-Only / Audit Tables)"]
        B -->|"User Prefs / System Flags"| G["5. Configuration Data<br/>(Single-Row Settings Tables)"]
        B -->|"Legacy / Backup Dump"| H["6. Migration-Only Data<br/>(Transitional Staging)"]
    end
```

### Detailed Classification Matrix

| Category                         | Description                                                                                                             | Data Structures Included                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Storage Destination                                                                      | Write Trigger                                                   |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------- | :-------------------------------------------------------------- |
| **1. Permanent Persistent Data** | Mission-critical records that must survive browser closures, reboots, and cross-device syncing.                         | `Project`, `ProjectGoal`, `Milestone`, `ProjectDocument`, `DailyPlan`, `Task`, `TradingAccount`, `TradingStrategy`, `TradingExecutionSystem`, `KnowledgeItem`, `FoundationEntity`, `DomainEntity`, `SubjectEntity`, `TopicEntity`, `LearningQuestionEntity`, `KnowledgeUnitEntity`, `SourceEntity`, `EvidenceEntity`, `KnowledgeRelationshipEntity`, `ApplicationRecordEntity`, `CaptureInboxItemEntity`                                                                              | PostgreSQL Relational Tables (with user ownership & foreign keys)                        | Explicit user save, modal submission, or debounced form input.  |
| **2. Temporary Client State**    | Ephemeral interaction state that exists solely during an active session and must never generate remote database writes. | • Live task timer ticks (`activeTaskId`, `interruptedTaskId`, `elapsedMs`, 1-second interval loop)<br>• Daily plan creation wizard (`draft: Plan \| null`, `draftStage: 0..3`)<br>• In-progress modal input buffers<br>• Guided inquiry drafts (`yash-os-p3-active-inquiry-*`)<br>• Knowledge Graph camera viewport, zoom level, node drag coordinates                                                                                                                                | React State / LocalStorage cache only                                                    | Timer tick, drag event, step transition. **0 Remote DB Calls.** |
| **3. Derived Data**              | Analytical aggregates, velocity calculations, and projections computed deterministically from underlying records.       | • `ProjectPerformanceSummary` (hours, completion %)<br>• Review period aggregates (total hours, task completion rate, workstream A/B splits)<br>• `P3ProjectionOutput` (graph nodes/edges dynamically projected from P3 into Global Knowledge)<br>• Calculated financial runway months and yield targets                                                                                                                                                                              | Computed in frontend selectors / memoized hooks / database views                         | Calculated on demand when reading records.                      |
| **4. Historical Data**           | Immutable or append-only records capturing historical execution, past closeouts, and change logs.                       | • `DayRecord` (finalized daily closeouts)<br>• `AuditRecord` / `auditHistory` (corrections to finalized day records)<br>• `PeriodReviewRecord` (finalized weekly/monthly/quarterly reviews)<br>• `DocumentVersionSnapshot` (project document version snapshots)<br>• `MilestoneAssessment` (milestone evaluations)<br>• `KnowledgeRevision` (KU development history)<br>• `TradingExecutionRecord` (journal entries)<br>• `FinancialPerformanceRecord` (monthly cashflow performance) | PostgreSQL Append-Only Historical Tables / JSONB Arrays                                  | Finalize review, close day, create revision snapshot.           |
| **5. Configuration Data**        | User-specific environment settings, foundations, and operational parameters.                                            | • Founder profile (`userName`, `userAvatar`, `foundation`)<br>• UI preferences (`theme`, `timer`, `notifications`, `defaultView`)<br>• Operating parameters (`dayTypeHours`, `timeZone`, `constraints`)<br>• `ReviewSettings` (`weekStartDay`, `customViews`, `alertSettings`)<br>• `TradingOperatingProfile` (risk rules, routines)                                                                                                                                                  | PostgreSQL 1:1 Configuration Tables (`core_profiles`, `core_user_settings`)              | Settings tab updates, profile edits.                            |
| **6. Migration-Only Data**       | Data required solely to transfer legacy schema versions into current relational models.                                 | • `yash-os-v1` raw JSON payload<br>• `yash-os-p3-v1` raw JSON payload<br>• `P3BackupSnapshot[]` (local JSON snapshot history)<br>• Legacy `learningSystem` v1 structure                                                                                                                                                                                                                                                                                                               | Client-side migration runner $\rightarrow$ Relational tables $\rightarrow$ Local archive | Executed once during initial Supabase migration.                |

---

## 4. Priority 1 (P1) — Founder Execution Database Requirements

### 4.1 P1 Domain Responsibilities

Priority 1 orchestrates the founder's active engineering, product development, and execution workload. The database must maintain strict referential hierarchies while allowing flexible document modeling.

### 4.2 Entity Specifications

#### Entity 1: `core_projects` (`Project`)

- **Purpose:** Root entity for all founder projects across P1, P2 (fintech capability), and P3.
- **Source:** `src/lib/os/types/projects.ts` -> `interface Project`
- **Fields:**
  - `id`: `UUID` (Primary Key, client-generated or server-default)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `name`: `TEXT` (Not Null)
  - `objective`: `TEXT` (Not Null)
  - `priority_id`: `SMALLINT` (Not Null, Check `priority_id IN (1, 2, 3)`)
  - `status`: `TEXT` (Not Null, Check `status IN ('active', 'paused', 'completed', 'archived')`)
  - `hypothesis`: `TEXT` (Default `''`)
  - `lifecycle_phase`: `TEXT` (Check predefined `idea_discovery`..`fundraising_team` or custom string)
  - `workstream`: `TEXT` (Optional, `'A'` | `'B'` for P2 projects)
  - `learning_foundation`: `TEXT` (Optional, `'human_understanding'` | `'reality_understanding'` | `'custom'`)
  - `active_goal_id`: `UUID` (Optional, Foreign Key -> `core_project_goals(id)`)
  - `custom_phases`: `JSONB` (Array of `{ id, name, description, order }`)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)
- **Relationships:**
  - Has Many `core_project_goals` (CASCADE on delete)
  - Has Many `core_milestones` (CASCADE on delete)
  - Has Many `core_project_documents` (CASCADE on delete)
  - Has Many `core_tasks` (SET NULL or CASCADE on delete)

#### Entity 2: `core_project_goals` (`ProjectGoal`)

- **Purpose:** Canonical major objectives for a project. Supports status progression and superseding.
- **Source:** `src/lib/os/types/projects.ts` -> `interface ProjectGoal`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `project_id`: `UUID` (Foreign Key -> `core_projects(id)`, Not Null, On Delete Cascade)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `text`: `TEXT` (Not Null)
  - `metrics`: `JSONB` (Not Null, Default `'[]'`, Array of `{ label, target, current }`)
  - `target_deadline`: `DATE` (Optional)
  - `status`: `TEXT` (Not Null, Check `status IN ('active', 'achieved', 'superseded', 'abandoned')`)
  - `achievement_evidence`: `TEXT` (Optional, required if status = `'achieved'`)
  - `superseded_by`: `UUID` (Optional, Self-reference Foreign Key -> `core_project_goals(id)`)
  - `transition_reason`: `TEXT` (Optional)
  - `notes`: `TEXT` (Default `''`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `resolved_at`: `TIMESTAMPTZ` (Optional)

#### Entity 3: `core_milestones` (`Milestone`)

- **Purpose:** Actionable project execution milestones with sequencing and concurrency governance.
- **Source:** `src/lib/os/types/projects.ts` -> `interface Milestone`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `project_id`: `UUID` (Foreign Key -> `core_projects(id)`, Not Null, On Delete Cascade)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `title`: `TEXT` (Not Null)
  - `objective`: `TEXT` (Not Null)
  - `metrics`: `JSONB` (Not Null, Default `'[]'`)
  - `deadline`: `DATE` (Not Null)
  - `status`: `TEXT` (Not Null, Check `status IN ('pending', 'active', 'completed', 'blocked', 'abandoned')`)
  - `order_index`: `INTEGER` (Not Null, Default `0`)
  - `is_primary_active`: `BOOLEAN` (Not Null, Default `false`)
  - `additional_active_approval`: `JSONB` (Optional, `{ approvedBy, approvedAt, reason }` when multiple active)
  - `current_assessment`: `JSONB` (Optional, latest `{ status, actualMetrics, actualResultsSummary, evidenceReferences, founderNotes }`)
  - `completed_at`: `TIMESTAMPTZ` (Optional)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
- **Historical Child:** `core_milestone_assessments` (stores chronological `assessmentHistory: MilestoneAssessment[]`).

#### Entity 4: `core_project_documents` (`ProjectDocument`)

- **Purpose:** Project documentation spanning 6 strictly classified types plus legacy docs.
- **Source:** `src/lib/os/types/projects.ts` -> `interface ProjectDocument`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `project_id`: `UUID` (Foreign Key -> `core_projects(id)`, Not Null, On Delete Cascade)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `doc_type`: `TEXT` (Not Null, Check `doc_type IN ('project_brief', 'execution_plan', 'evidence_experiments', 'decisions_history', 'methods_knowledge', 'legal_compliance', 'legacy_unclassified')`)
  - `title`: `TEXT` (Not Null)
  - `content`: `TEXT` (Not Null, Markdown/text content)
  - `flexible_content`: `JSONB` (Optional, `{ markdown, lastEditedBy, tags }`)
  - `execution_plan`: `JSONB` (Optional, `StructuredExecutionPlan` containing `originalBaseline`, `currentApproved`, `proposedRevisions`)
  - `compliance_content`: `JSONB` (Optional, `LegalComplianceContent` containing `frameworkSummary`, `productClassification`, `jurisdictions`, `licensing`, `disclosures`, etc.)
  - `version`: `INTEGER` (Not Null, Default `1`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `updated_at`: `TIMESTAMPTZ` (Not Null)
- **Historical Child:** `core_document_snapshots` (stores explicit version history `history: DocumentVersionSnapshot[]`).

#### Entity 5: `core_daily_plans` (`Plan`)

- **Purpose:** Approved daily execution plans setting the day's focus, capacity, and outcomes.
- **Source:** `src/lib/os/types/core.ts` -> `interface Plan`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `plan_date`: `DATE` (Not Null, Unique per user)
  - `day_type`: `TEXT` (Not Null, Check `day_type IN ('College Day', 'Non-College Day', 'Weekend/Holiday', 'Custom')`)
  - `available_hours`: `NUMERIC(4,2)` (Not Null)
  - `commitments`: `TEXT` (Default `''`)
  - `energy`: `TEXT` (Not Null, Check `energy IN ('Low', 'Medium', 'High')`)
  - `allocation`: `JSONB` (Not Null, e.g. `{"1": 4, "2": 2, "3": 2}`)
  - `outcomes`: `JSONB` (Not Null, e.g. `{"1": "Complete parser", "2": "Backtest LBES", "3": "Read paper"}`)
  - `outcome_knowledge_ids`: `JSONB` (Optional, Record of `PriorityId -> string[]` pointing to Global Knowledge items)
  - `approved_at`: `TIMESTAMPTZ` (Optional)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 6: `core_tasks` (`Task`)

- **Purpose:** Discrete execution units scheduled for daily execution or scoped under projects/milestones.
- **Source:** `src/lib/os/types/core.ts` -> `interface Task`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `plan_id`: `UUID` (Optional, Foreign Key -> `core_daily_plans(id)`, On Delete Set Null)
  - `project_id`: `UUID` (Optional, Foreign Key -> `core_projects(id)`, On Delete Set Null)
  - `milestone_id`: `UUID` (Optional, Foreign Key -> `core_milestones(id)`, On Delete Set Null)
  - `priority_id`: `SMALLINT` (Not Null, Check `priority_id IN (1, 2, 3)`)
  - `title`: `TEXT` (Not Null)
  - `duration_min`: `INTEGER` (Not Null, Planned duration in minutes)
  - `time_block`: `TEXT` (Default `''`)
  - `expected_output`: `TEXT` (Not Null)
  - `success_criteria`: `TEXT` (Default `''`)
  - `what`: `TEXT` (Default `''`)
  - `how`: `TEXT` (Default `''`)
  - `where`: `TEXT` (Default `''`)
  - `kind`: `TEXT` (Not Null, Check `kind IN ('simple', 'measurable', 'validation')`)
  - `status`: `TEXT` (Not Null, Check `status IN ('pending', 'active', 'paused', 'done')`)
  - `selected`: `BOOLEAN` (Not Null, Default `true`)
  - `elapsed_ms`: `BIGINT` (Not Null, Default `0`, Committed timer elapsed duration)
  - `started_at`: `TIMESTAMPTZ` (Optional)
  - `output`: `JSONB` (Optional, `{ [key: string]: string }`)
  - `outcome_achieved`: `BOOLEAN` (Optional)
  - `scope`: `TEXT` (Optional, Check `scope IN ('milestone_execution', 'project_scoping')`)
  - `knowledge_ids`: `JSONB` (Optional, Array of Global Knowledge item UUIDs, e.g. `["uuid-1", "uuid-2"]`)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)
- **Critical Correction from Previous 47-Table Schema:** The previous schema mistakenly specified `knowledge_unit_id UUID REFERENCES intelligence_knowledge_units(id)`. In reality, `Task.knowledgeIds` is an array of IDs pointing to **Global Knowledge Items** (`KnowledgeItem`). The database must store this as a JSONB array or via `core_task_knowledge_links` junction table!

---

## 5. Priority 2 (P2) — Cashflow Infrastructure Database Requirements

### 5.1 P2 Domain Responsibilities

Priority 2 governs the founder's financial trading operation (LBES) and capital transition plan. It demands high integrity, precise tracking of risk parameters, and protection of sensitive financial metrics.

### 5.2 Entity Specifications

#### Entity 7: `trading_profiles` (`TradingOperatingProfile`)

- **Purpose:** Operating parameters, risk limits, pre/post-market routines, and trading edge playbooks.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingOperatingProfile`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null, Unique)
  - `title`: `TEXT` (Not Null, Default `'Trading Operating Profile'`)
  - `market_focus`: `TEXT[]` (Not Null, e.g. `ARRAY['NQ Futures', 'ES', 'FX']`)
  - `core_edge_description`: `TEXT` (Not Null)
  - `development_stage`: `TEXT` (Check `development_stage IN ('research', 'backtesting', 'paper_simulation', 'evaluation', 'live_funded', 'scaling')`)
  - `risk_rules`: `JSONB` (Not Null, `{ maxDailyDrawdownCurrency, maxTrailingDrawdownPercent, maxRiskPerTradePercent, hardStopRequired, leverageOrContractLimit, maxConsecutiveLosses, circuitBreakerAction }`)
  - `routines`: `JSONB` (Not Null, `{ preMarketPrepChecklist, postMarketReviewChecklist, inTradeExecutionChecklist }`)
  - `flexible_content`: `TEXT` (Playbooks and setup rules in markdown)
  - `version`: `INTEGER` (Not Null, Default `1`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 8: `trading_financial_transition_plans` (`FinancialTransitionPlan`)

- **Purpose:** Multi-phase capital accumulation model funding founder runway from trading cashflow.
- **Source:** `src/lib/os/types/trading.ts` -> `interface FinancialTransitionPlan`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null, Unique)
  - `title`: `TEXT` (Not Null, Default `'Financial & Transition Plan'`)
  - `target_monthly_cashflow`: `NUMERIC(12,2)` (Not Null)
  - `current_monthly_cashflow`: `NUMERIC(12,2)` (Not Null, Default `0`)
  - `monthly_living_expenses`: `NUMERIC(12,2)` (Optional)
  - `startup_runway_months_target`: `INTEGER` (Not Null)
  - `estimated_current_runway_months`: `INTEGER` (Not Null, Default `0`)
  - `cash_allocation_policy`: `JSONB` (Optional, `{ livingExpensesPercent, startupReinvestmentPercent, capitalBufferPercent, taxReservePercent }`)
  - `transition_milestones`: `JSONB` (Not Null, Default `'[]'`, Array of `TransitionMilestone`)
  - `flexible_content`: `TEXT` (Default `''`)
  - `version`: `INTEGER` (Not Null, Default `1`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 9: `trading_strategies` (`TradingStrategy`)

- **Purpose:** Core trading strategies (e.g., LBES, Opening Range Breakout).
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingStrategy`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `name`: `TEXT` (Not Null)
  - `asset_class`: `TEXT` (Not Null, Check `asset_class IN ('futures', 'equities', 'forex', 'crypto', 'options')`)
  - `timeframe`: `TEXT` (Not Null)
  - `rules_markdown`: `TEXT` (Not Null)
  - `status`: `TEXT` (Not Null, Check `status IN ('incubating', 'active', 'paused', 'retired')`)
  - `stage`: `TEXT` (Check `stage IN ('research', 'backtesting', 'paper_simulation', 'evaluation', 'live_funded', 'scaling')`)
  - `expected_win_rate`: `NUMERIC(5,2)` (Optional)
  - `expected_risk_reward`: `NUMERIC(5,2)` (Optional)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 10: `trading_execution_systems` (`TradingSystem`)

- **Purpose:** Technical implementation engines executing specific strategies.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingSystem`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `strategy_id`: `UUID` (Foreign Key -> `trading_strategies(id)`, Not Null, On Delete Cascade)
  - `name`: `TEXT` (Not Null)
  - `automation_level`: `TEXT` (Not Null, Check `automation_level IN ('manual', 'semi_automated', 'fully_automated')`)
  - `platform_or_tech`: `TEXT` (Not Null, e.g. "TradingView / PineScript", "Python / IBKR")
  - `status`: `TEXT` (Not Null, Check `status IN ('development', 'live', 'deprecated')`)
  - `documentation_url`: `TEXT` (Optional)

#### Entity 11: `trading_accounts` (`TradingAccount`)

- **Purpose:** Brokerage, simulation, and prop firm accounts.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingAccount`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `institution_or_firm`: `TEXT` (Not Null)
  - `account_type`: `TEXT` (Not Null, Check `account_type IN ('simulation', 'research', 'prop_firm_evaluation', 'prop_firm_funded', 'live_personal', 'corporate')`)
  - `identifier_masked`: `TEXT` (Not Null, e.g. `****-8831`. Plaintext broker passwords/API secrets must NEVER be stored)
  - `account_size`: `NUMERIC(14,2)` (Not Null)
  - `currency`: `TEXT` (Not Null, Default `'USD'`)
  - `is_funded`: `BOOLEAN` (Not Null, Default `false`)
  - `status`: `TEXT` (Not Null, Check `status IN ('active', 'evaluating', 'suspended', 'closed', 'passed')`)
  - `max_drawdown_limit`: `NUMERIC(14,2)` (Optional)
  - `daily_loss_limit`: `NUMERIC(14,2)` (Optional)
  - `profit_target`: `NUMERIC(14,2)` (Optional)
  - `current_balance`: `NUMERIC(14,2)` (Optional)
  - `payout_eligibility_notes`: `TEXT` (Optional)

#### Entity 12: `trading_experiments` (`TradingExperiment`)

- **Purpose:** Hypotheses tested across set numbers of trades.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingExperiment`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `hypothesis`: `TEXT` (Not Null)
  - `strategy_id`: `UUID` (Foreign Key -> `trading_strategies(id)`, Optional, On Delete Set Null)
  - `system_id`: `UUID` (Foreign Key -> `trading_execution_systems(id)`, Optional, On Delete Set Null)
  - `start_date`: `DATE` (Not Null)
  - `end_date`: `DATE` (Optional)
  - `trades_planned`: `INTEGER` (Not Null)
  - `trades_executed`: `INTEGER` (Not Null, Default `0`)
  - `findings`: `TEXT` (Default `''`)
  - `validated`: `BOOLEAN` (Not Null, Default `false`)

#### Entity 13: `trading_execution_records` (`TradingExecutionRecord`)

- **Purpose:** Daily session trading journal and performance records.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingExecutionRecord`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `date`: `DATE` (Not Null)
  - `strategy_id`: `UUID` (Foreign Key -> `trading_strategies(id)`, Optional)
  - `system_id`: `UUID` (Foreign Key -> `trading_execution_systems(id)`, Optional)
  - `account_id`: `UUID` (Foreign Key -> `trading_accounts(id)`, Optional)
  - `session_type`: `TEXT` (Not Null, Check `session_type IN ('London', 'New York', 'Asian', 'Off-Hours')`)
  - `trades_count`: `INTEGER` (Not Null, Default `0`)
  - `discipline_score`: `SMALLINT` (Not Null, Check `discipline_score BETWEEN 1 AND 5`)
  - `rule_adherence`: `BOOLEAN` (Not Null)
  - `rule_breach_reason`: `TEXT` (Optional)
  - `net_pnl`: `NUMERIC(12,2)` (Optional, sensitive financial field)
  - `is_verified`: `BOOLEAN` (Not Null, Default `false`)
  - `is_confidential`: `BOOLEAN` (Not Null, Default `true`)
  - `screenshot_url`: `TEXT` (Optional)
  - `notes`: `TEXT` (Default `''`)

#### Entity 14: `trading_performance_history` (`FinancialPerformanceRecord`)

- **Purpose:** Reconciled periodic capital extraction and runway records.
- **Source:** `src/lib/os/types/trading.ts` -> `interface FinancialPerformanceRecord`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `period_ref`: `TEXT` (Not Null, e.g. `'2026-M11'`)
  - `gross_pnl`: `NUMERIC(12,2)` (Optional)
  - `fees_and_commissions`: `NUMERIC(12,2)` (Optional)
  - `total_net_cash_extracted`: `NUMERIC(12,2)` (Not Null, Default `0`)
  - `injected_to_startup_fund`: `NUMERIC(12,2)` (Not Null, Default `0`)
  - `living_expenses_covered`: `NUMERIC(12,2)` (Optional)
  - `tax_reserve_allocated`: `NUMERIC(12,2)` (Optional)
  - `runway_months_calculated`: `INTEGER` (Not Null, Default `0`)
  - `is_verified`: `BOOLEAN` (Not Null, Default `false`)
  - `confidential`: `BOOLEAN` (Not Null, Default `true`)

#### Entity 15: `trading_risk_incidents` (`TradingRiskIncident`)

- **Purpose:** Risk breaches and prevention countermeasures.
- **Source:** `src/lib/os/types/trading.ts` -> `interface TradingRiskIncident`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `date`: `DATE` (Not Null)
  - `severity`: `TEXT` (Not Null, Check `severity IN ('warning', 'breach', 'critical')`)
  - `rule_type`: `TEXT` (Not Null, Check `rule_type IN ('daily_drawdown', 'max_risk', 'missing_stop', 'overleverage', 'discipline')`)
  - `description`: `TEXT` (Not Null)
  - `immediate_action_taken`: `TEXT` (Not Null)
  - `prevention_measure`: `TEXT` (Not Null)
  - `account_id`: `UUID` (Foreign Key -> `trading_accounts(id)`, Optional)

---

## 6. Priority 3 (P3) — Learning & Knowledge Intelligence Database Requirements

### 6.1 P3 Domain Responsibilities

Priority 3 is an epistemologically structured inquiry engine. It follows a rigorous taxonomy:
$$\text{Foundations} \longrightarrow \text{Domains} \longrightarrow \text{Subjects} \longrightarrow \text{Topics} \longrightarrow \text{Questions} \longrightarrow \text{Sessions} \longrightarrow \text{Knowledge Units (KUs)}$$

### 6.2 Entity Specifications

#### Entity 16: `intelligence_foundations` (`FoundationEntity`)

- **Purpose:** Permanent epistemological pillars (`human_understanding`, `reality_understanding`).
- **Source:** `src/priority3/domain/entities.ts` -> `interface FoundationEntity`
- **Fields:**
  - `id`: `TEXT` (Primary Key, e.g. `'human_understanding'`, `'reality_understanding'`)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `name`: `TEXT` (Not Null)
  - `description`: `TEXT` (Not Null)
  - `examples`: `TEXT[]` (Not Null, Default `'{}'`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `updated_at`: `TIMESTAMPTZ` (Not Null)

#### Entities 17–19: `intelligence_domains`, `intelligence_subjects`, `intelligence_topics`

- **Purpose:** Hierarchical taxonomy categorization of research.
- **Source:** `src/priority3/domain/entities.ts` -> `DomainEntity`, `SubjectEntity`, `TopicEntity`
- **Fields (`domains`):** `id` (UUID), `user_id` (UUID), `name` (TEXT), `description` (TEXT), `foundation_id` (TEXT -> `intelligence_foundations(id)`), `is_archived` (BOOL), timestamps.
- **Fields (`subjects`):** `id` (UUID), `user_id` (UUID), `name` (TEXT), `description` (TEXT), `domain_id` (UUID -> `intelligence_domains(id)`), `is_archived` (BOOL), timestamps.
- **Fields (`topics`):** `id` (UUID), `user_id` (UUID), `name` (TEXT), `description` (TEXT), `subject_id` (UUID -> `intelligence_subjects(id)`), `is_archived` (BOOL), timestamps.

#### Entity 20: `intelligence_learning_questions` (`LearningQuestionEntity`)

- **Purpose:** Central inquiry driver connecting sessions and KUs.
- **Source:** `src/priority3/domain/entities.ts` -> `interface LearningQuestionEntity`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `question`: `TEXT` (Not Null)
  - `description`: `TEXT` (Default `''`)
  - `origin`: `TEXT` (Not Null, Check `origin IN ('curiosity', 'project_blocker', 'review_finding', 'observation', 'first_principles')`)
  - `priority`: `TEXT` (Not Null, Check `priority IN ('low', 'medium', 'high', 'critical')`)
  - `status`: `TEXT` (Not Null, Check `status IN ('open', 'active_inquiry', 'answered', 'dormant', 'abandoned')`)
  - `foundation_id`: `TEXT` (Optional)
  - `domain_id`: `UUID` (Optional)
  - `subject_id`: `UUID` (Optional)
  - `topic_id`: `UUID` (Optional)
  - `current_understanding`: `TEXT` (Default `''`)
  - `remaining_gaps`: `TEXT` (Default `''`)
  - `next_logical_step`: `TEXT` (Default `''`)
  - `classification`: `TEXT` (Not Null, Default `'internal'`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `updated_at`: `TIMESTAMPTZ` (Not Null)

#### Entity 21: `intelligence_learning_sessions` (`LearningSessionEntity`)

- **Purpose:** Discrete investigation blocks capturing learning effort.
- **Source:** `src/priority3/domain/entities.ts` -> `interface LearningSessionEntity`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `title`: `TEXT` (Not Null)
  - `status`: `TEXT` (Not Null, Check `status IN ('in_progress', 'completed', 'abandoned')`)
  - `learning_context`: `TEXT` (Not Null)
  - `investigation`: `TEXT` (Not Null)
  - `explanation_in_own_words`: `TEXT` (Not Null)
  - `findings`: `TEXT` (Default `''`)
  - `remaining_gaps`: `TEXT` (Default `''`)
  - `duration_minutes`: `INTEGER` (Optional)
  - `start_time`: `TIMESTAMPTZ` (Not Null)
  - `completion_time`: `TIMESTAMPTZ` (Optional)
  - `next_logical_step`: `TEXT` (Default `''`)
  - `classification`: `TEXT` (Not Null, Default `'internal'`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `updated_at`: `TIMESTAMPTZ` (Not Null)

#### Entity 22: `intelligence_knowledge_units` (`KnowledgeUnitEntity`)

- **Purpose:** Canonical reusable knowledge records with 6 structured sections.
- **Source:** `src/priority3/domain/entities.ts` -> `interface KnowledgeUnitEntity`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `title`: `TEXT` (Not Null)
  - `summary`: `TEXT` (Not Null)
  - `perspective`: `TEXT` (Not Null, Check `perspective IN ('foundational', 'scientific_academic', 'engineering_practitioner')`)
  - `status`: `TEXT` (Not Null, Check `status IN ('seed', 'developing', 'tested', 'established', 'deprecated')`)
  - `classification`: `TEXT` (Not Null, Default `'internal'`)
  - `foundation_id`: `TEXT` (Optional)
  - `domain_id`: `UUID` (Optional)
  - `subject_id`: `UUID` (Optional)
  - `topic_id`: `UUID` (Optional)
  - `identity`: `JSONB` (Not Null, Section 1: `{ id, title, perspective, classification, tags, ... }`)
  - `core_understanding`: `JSONB` (Not Null, Section 2: `{ plainEnglishExplanation, corePrinciples, mentalModels }`)
  - `deeper_understanding`: `JSONB` (Not Null, Section 3: `{ nuancedMechanisms, boundaryConditions, counterExamples }`)
  - `sources_and_evidence`: `JSONB` (Not Null, Section 4: `{ sourceIds, evidenceIds, competingTheories }`)
  - `relationships_and_applications`: `JSONB` (Not Null, Section 5: `{ relationshipIds, applicationRecordIds, operationalNotes }`)
  - `development_history`: `JSONB` (Not Null, Section 6: `{ revisions: KnowledgeRevision[] }`)
  - `is_archived`: `BOOLEAN` (Not Null, Default `false`)
  - `created_at`: `TIMESTAMPTZ` (Not Null)
  - `updated_at`: `TIMESTAMPTZ` (Not Null)

#### Entities 23–27: Supporting P3 Entities

- `intelligence_sources` (`SourceEntity`): Source catalog, author, publication date, reliability assessment.
- `intelligence_evidence` (`EvidenceEntity`): Empirical proof linked to a KU with polarity (`supports` | `challenges`) and quality assessment.
- `intelligence_knowledge_relationships` (`KnowledgeRelationshipEntity`): Semantic edges between KUs (`prerequisite`, `specializes`, `applies`, `generalizes`, `analogizes`, `contradicts`, `extends`, `complements`) with mandatory explanation.
- `intelligence_application_records` (`ApplicationRecordEntity`): Practical application tests linking KUs to P1 tasks or P2 trading, recording intended action, expected vs actual outcome, and reflection.
- `intelligence_capture_inbox` (`CaptureInboxItemEntity`): Quick capture inbox with classification status (`unprocessed`, `converted`, `discarded`).
- `intelligence_learning_context` (`LearningContextEntity`): Active workflow pointer for continuity.
- Junction tables: `intelligence_session_questions`, `intelligence_session_knowledge_units`, `intelligence_session_sources`, `intelligence_application_knowledge_units`.

---

## 7. Global Knowledge Library Requirements

### 7.1 Critical Epistemological Distinction

```mermaid
graph LR
    subgraph GlobalKnowledge["Global Knowledge Library (OS Core)"]
        G1["KnowledgeItem<br/>(Principles, Methods, Frameworks)"]
        G2["Task / Plan Linkage<br/>(knowledgeIds, outcomeKnowledgeIds)"]
        G3["Graph Projection<br/>(@xyflow/react Graph)"]
    end
    subgraph P3Intelligence["Priority 3 Intelligence System"]
        P1["KnowledgeUnitEntity<br/>(6 Formal Sections)"]
        P2["Epistemological Hierarchy<br/>(Foundation > Domain > Subject > Topic)"]
        P3["Formal Evidence & Revisions<br/>(Polarity, Revisions, Applications)"]
    end
    G1 -.->|"Source Reference Pointer<br/>(URI: gkn://p3/...)"| P1
```

- **Global Knowledge** (`KnowledgeItem`) is the founder's top-level, everyday cognitive library. It contains actionable rules, execution heuristics, mental models, and frameworks that are directly selected during daily planning and attached to active execution tasks.
- **P3 Knowledge Units** (`KnowledgeUnitEntity`) represent academic and scientific deep-dive inquiry units, governed by formal 6-section schemas, epistemological perspectives, and evidence citations.
- In the previous 47-table migration, **Global Knowledge was completely omitted**, creating a catastrophic impedance mismatch with the frontend.

### 7.2 Entity Specifications

#### Entity 28: `core_knowledge_items` (`KnowledgeItem`)

- **Purpose:** Canonical storage for the founder's Global Knowledge library.
- **Source:** `src/lib/os/types/knowledge.ts` -> `interface KnowledgeItem`
- **Fields:**
  - `id`: `UUID` (Primary Key, client-generated or server-default)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `title`: `TEXT` (Not Null)
  - `type`: `TEXT` (Not Null, Check `type IN ('Note', 'Research', 'Learning', 'Documentation', 'Book/Resource', 'User Feedback', 'Market Insight', 'Lesson', 'Decision', 'Document')`)
  - `body`: `TEXT` (Not Null, Markdown/text content)
  - `priority_id`: `SMALLINT` (Optional, Check `priority_id IN (1, 2, 3)`)
  - `project_id`: `UUID` (Optional, Foreign Key -> `core_projects(id)`, On Delete Set Null)
  - `tags`: `TEXT` (Not Null, Default `''`, Comma-separated or space-separated tags)
  - `knowledge_format`: `TEXT` (Not Null, Check `knowledge_format IN ('principle', 'method', 'framework', 'custom')`)
  - `format_data`: `JSONB` (Not Null, Default `'{}'`, Stores `{ principle?: PrincipleData, method?: MethodData, framework?: FrameworkData, custom?: CustomData }`)
  - `confidence`: `TEXT` (Optional, Check `confidence IN ('experimental', 'supported', 'established')`)
  - `source_references`: `JSONB` (Optional, Array of `KnowledgeSourceReference` linking to P1 projects, P2 trading, or P3 KUs)
  - `promoted_from_review_id`: `TEXT` (Optional, Links to review improvement promotion)
  - `schema_version`: `INTEGER` (Not Null, Default `1`)
  - `demo`: `BOOLEAN` (Default `false`)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 29: `core_task_knowledge_links`

- **Purpose:** Normalized M:N junction table supporting `Task.knowledgeIds: string[]` linking active tasks to Global Knowledge items.
- **Fields:**
  - `task_id`: `UUID` (Foreign Key -> `core_tasks(id)`, Not Null, On Delete Cascade)
  - `knowledge_item_id`: `UUID` (Foreign Key -> `core_knowledge_items(id)`, Not Null, On Delete Cascade)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `created_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)
  - `PRIMARY KEY (task_id, knowledge_item_id)`

---

## 8. Reviews, Settings, and Profile Database Requirements

### 8.1 Daily Closeouts and Compounding

Continuous compounding is driven by daily closeout records, chronic bottleneck resolution, and periodic reflection summaries.

### 8.2 Entity Specifications

#### Entity 30: `core_profiles` (`Profile` & Foundation)

- **Purpose:** Single founder identity, North Star, mission statement, and multi-phase trajectory.
- **Source:** `src/lib/os/types/core.ts` -> `OSState.foundation`, `userName`, `userAvatar`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null, Unique)
  - `user_name`: `TEXT` (Not Null, Default `'Founder'`)
  - `user_avatar`: `TEXT` (Optional, base64 or storage URL)
  - `north_star`: `TEXT` (Not Null, Default `''`)
  - `north_star_long`: `TEXT` (Default `''`)
  - `mission`: `TEXT` (Default `''`)
  - `trajectory`: `TEXT` (Default `''`)
  - `phases`: `TEXT[]` (Not Null, Default `'{}'`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 31: `core_user_settings` (`OSState.prefs` & `ReviewSettings`)

- **Purpose:** System-wide UI preferences, day-type operating hours, and review configuration.
- **Source:** `src/lib/os/types/core.ts` -> `OSState.prefs`, `ReviewSettings`
- **Fields:**
  - `user_id`: `UUID` (Primary Key, Foreign Key -> `auth.users(id)`)
  - `theme`: `TEXT` (Not Null, Default `'system'`, Check `theme IN ('dark', 'light', 'system')`)
  - `timer_enabled`: `BOOLEAN` (Not Null, Default `true`)
  - `notifications_enabled`: `BOOLEAN` (Not Null, Default `false`)
  - `default_view`: `TEXT` (Not Null, Default `'plan'`)
  - `default_day_type`: `TEXT` (Not Null, Default `'Non-College Day'`)
  - `time_zone`: `TEXT` (Not Null, Default `'UTC'`)
  - `week_start_day`: `SMALLINT` (Not Null, Default `1`, Check `week_start_day IN (0, 1)`)
  - `day_type_hours`: `JSONB` (Not Null, Default `'{"College Day": 4, "Non-College Day": 8, "Weekend/Holiday": 6, "Custom": 6}'`)
  - `constraints`: `TEXT` (Default `''`)
  - `review_settings`: `JSONB` (Optional, stores `customViews`, `customMetrics`, `alertSettings`, `reflectionTemplates`)
  - `updated_at`: `TIMESTAMPTZ` (Not Null, Default `NOW()`)

#### Entity 32: `core_day_records` (`DayRecord`)

- **Purpose:** Immutable daily execution records created during daily closeout.
- **Source:** `src/lib/os/types/reviews.ts` -> `interface DayRecord`
- **Fields:**
  - `id`: `UUID` (Primary Key)
  - `user_id`: `UUID` (Foreign Key -> `auth.users(id)`, Not Null)
  - `record_date`: `DATE` (Not Null, Unique per user)
  - `planned_min`: `JSONB` (Not Null, `{ "1": 240, "2": 120, "3": 120 }`)
  - `actual_min`: `JSONB` (Not Null, `{ "1": 210, "2": 130, "3": 90 }`)
  - `tasks_done`: `INTEGER` (Not Null, Default `0`)
  - `tasks_planned`: `INTEGER` (Not Null, Default `0`)
  - `outputs`: `JSONB` (Not Null, Default `'[]'`, Array of `{ title, priorityId, text, workstream, projectId }`)
  - `outcomes_achieved`: `SMALLINT[]` (Not Null, Default `'{}'`)
  - `unfinished`: `TEXT[]` (Not Null, Default `'{}'`)
  - `learning`: `TEXT` (Default `''`)
  - `state`: `TEXT` (Not Null, Default `'live'`, Check `state IN ('live', 'finalized', 'corrected')`)
  - `source`: `TEXT` (Optional, `'closeout' | 'manual' | 'corrected'`)
  - `day_type`: `TEXT` (Optional)
  - `available_hours`: `NUMERIC(4,2)` (Optional)
  - `energy`: `TEXT` (Optional)
  - `task_snapshots`: `JSONB` (Optional, Array of `TaskExecutionSnapshot`)
  - `p2_workstream_minutes`: `JSONB` (Optional, `{ workstreamA: number, workstreamB: number }`)
  - `bottlenecks_noted`: `TEXT[]` (Default `'{}'`)
  - `reflections`: `JSONB` (Optional, `{ whatWorked, whatStalled, frictionNotes }`)
  - `finalized_at`: `TIMESTAMPTZ` (Optional)
  - `corrected_at`: `TIMESTAMPTZ` (Optional)
- **Historical Child:** `core_day_record_corrections` (stores `auditHistory: AuditRecord[]`).

#### Entities 33–37: Reviews and Strategic Guidance

- `core_period_reviews` (`PeriodReviewRecord`): Weekly, monthly, and quarterly reflection summaries capturing metrics snapshots, executive summaries, and approved improvements.
- `core_review_bottlenecks` (`ReviewBottleneck`): Chronic friction items with severity (`low`..`critical`), occurrence count, and mitigation plans.
- `core_review_improvements` (`ReviewImprovement`): Actionable kaizen improvements progressing through `proposed` $\rightarrow$ `approved` $\rightarrow$ `implemented` $\rightarrow$ `evaluated` $\rightarrow$ promoted to Global Knowledge.
- `core_forecast_snapshots` (`ForecastSnapshot`): Statistical milestone delivery predictions and variance tracking.
- `core_review_ai_insights` (`ReviewAIInsight`): Synthesized actionable intelligence (`fact`, `insight`, `recommendation`).
- `core_review_alerts` (`ReviewAlert`): System drift warnings (workstream imbalance, realism drift, data gaps).
- `core_report_shares` (`ReportShareConfig`): External client share tokens with permission redactions.

---

## 9. Complete Proposed Entity Inventory

The complete database schema comprises **39 normalized relational tables**:

```
├── Priority 1 (Founder Execution) — 7 Tables
│   ├── core_projects
│   ├── core_project_goals
│   ├── core_milestones
│   ├── core_milestone_assessments (Historical)
│   ├── core_project_documents
│   ├── core_document_snapshots (Historical)
│   ├── core_daily_plans
│   └── core_tasks
│
├── Priority 2 (Cashflow Infrastructure) — 9 Tables
│   ├── trading_profiles
│   ├── trading_financial_transition_plans
│   ├── trading_strategies
│   ├── trading_execution_systems
│   ├── trading_accounts
│   ├── trading_experiments
│   ├── trading_execution_records (Historical)
│   ├── trading_performance_history (Historical)
│   └── trading_risk_incidents (Historical)
│
├── Priority 3 (Learning & Intelligence) — 15 Tables
│   ├── intelligence_foundations
│   ├── intelligence_domains
│   ├── intelligence_subjects
│   ├── intelligence_topics
│   ├── intelligence_learning_questions
│   ├── intelligence_learning_sessions (Historical)
│   ├── intelligence_knowledge_units
│   ├── intelligence_knowledge_revisions (Historical)
│   ├── intelligence_sources
│   ├── intelligence_evidence
│   ├── intelligence_knowledge_relationships
│   ├── intelligence_application_records (Historical)
│   ├── intelligence_capture_inbox
│   ├── intelligence_learning_context
│   └── intelligence_junctions (4 relational link tables)
│
├── Global Knowledge Library — 2 Tables
│   ├── core_knowledge_items
│   └── core_task_knowledge_links
│
└── OS Core, Reviews & Settings — 6 Tables
    ├── core_profiles
    ├── core_user_settings
    ├── core_day_records (Historical)
    ├── core_day_record_corrections (Historical)
    ├── core_period_reviews (Historical)
    └── core_review_feedback (bottlenecks, improvements, forecasts, alerts, shares)
```

---

## 10. Relationships and Cardinality Matrix

| Parent Table                   | Child Table                            | Cardinality | Foreign Key Column              | On Delete Action | Business Justification                                                   |
| :----------------------------- | :------------------------------------- | :---------: | :------------------------------ | :--------------- | :----------------------------------------------------------------------- |
| `auth.users`                   | _All Public Tables_                    |     1:N     | `user_id`                       | CASCADE          | Strict single-owner isolation. Deleting the user purges all user data.   |
| `core_projects`                | `core_project_goals`                   |     1:N     | `project_id`                    | CASCADE          | Goals belong to a project; removing a project purges its goals.          |
| `core_projects`                | `core_milestones`                      |     1:N     | `project_id`                    | CASCADE          | Milestones belong exclusively to a project.                              |
| `core_milestones`              | `core_milestone_assessments`           |     1:N     | `milestone_id`                  | CASCADE          | Assessment history belongs to the milestone.                             |
| `core_projects`                | `core_project_documents`               |     1:N     | `project_id`                    | CASCADE          | Project docs belong exclusively to the project.                          |
| `core_project_documents`       | `core_document_snapshots`              |     1:N     | `document_id`                   | CASCADE          | Document snapshots belong to the parent document.                        |
| `core_daily_plans`             | `core_tasks`                           |     1:N     | `plan_id`                       | SET NULL         | Tasks may exist independently of a plan (e.g. project backlog).          |
| `core_projects`                | `core_tasks`                           |     1:N     | `project_id`                    | SET NULL         | Preserves task execution history even if a project is archived/deleted.  |
| `core_milestones`              | `core_tasks`                           |     1:N     | `milestone_id`                  | SET NULL         | Preserves task records if milestone is deleted.                          |
| `core_tasks`                   | `core_task_knowledge_links`            |     1:N     | `task_id`                       | CASCADE          | Removing a task removes its knowledge links.                             |
| `core_knowledge_items`         | `core_task_knowledge_links`            |     1:N     | `knowledge_item_id`             | CASCADE          | Removing a knowledge item removes its task link associations.            |
| `trading_strategies`           | `trading_execution_systems`            |     1:N     | `strategy_id`                   | CASCADE          | Systems execute specific strategies; deleting strategy removes systems.  |
| `trading_strategies`           | `trading_execution_records`            |     1:N     | `strategy_id`                   | SET NULL         | Preserves journal history if a strategy is retired.                      |
| `trading_accounts`             | `trading_execution_records`            |     1:N     | `account_id`                    | SET NULL         | Preserves financial journal history if an account is closed.             |
| `intelligence_foundations`     | `intelligence_domains`                 |     1:N     | `foundation_id`                 | RESTRICT         | Permanent foundations must never be deleted while domains point to them. |
| `intelligence_domains`         | `intelligence_subjects`                |     1:N     | `domain_id`                     | CASCADE          | Removing a domain cleans up its taxonomy hierarchy.                      |
| `intelligence_subjects`        | `intelligence_topics`                  |     1:N     | `subject_id`                    | CASCADE          | Removing a subject cleans up child topics.                               |
| `intelligence_knowledge_units` | `intelligence_evidence`                |     1:N     | `knowledge_unit_id`             | CASCADE          | Evidence is evaluated directly against a KU.                             |
| `intelligence_knowledge_units` | `intelligence_knowledge_relationships` |     1:N     | `source_ku_id` / `target_ku_id` | CASCADE          | Deleting a KU purges its relationship edges.                             |
| `core_day_records`             | `core_day_record_corrections`          |     1:N     | `day_record_id`                 | CASCADE          | Corrections belong strictly to the target day record.                    |

---

## 11. CRUD and Lifecycle Rules

### 11.1 Immutability and State Transitions

1. **Daily Plans:**
   - Transition: `draft` (client state) $\longrightarrow$ `approved` (database row inserted).
   - Once `approved_at` is set, a plan cannot be overwritten. Only its constituent tasks can have their execution status and `elapsed_ms` updated.
2. **Day Records:**
   - Transition: `live` $\longrightarrow$ `finalized` $\longrightarrow$ `corrected`.
   - Finalized records represent authoritative historical performance. Any post-closeout modification requires appending an `AuditRecord` to `core_day_record_corrections`.
3. **Project Documents:**
   - Content edits update `core_project_documents.content` and `updated_at`.
   - Explicit founder milestone saves increment `version` and append a snapshot to `core_document_snapshots`.
4. **Knowledge Units (P3):**
   - Transition: `seed` $\longrightarrow$ `developing` $\longrightarrow$ `tested` $\longrightarrow$ `established` $\longrightarrow$ `deprecated`.
   - Any change to status or core summary triggers an immutable append to `intelligence_knowledge_revisions`.
5. **Soft Delete vs. Hard Delete:**
   - Operational entities (`core_projects`, `trading_strategies`, `trading_accounts`, `intelligence_domains`, `intelligence_knowledge_units`) support soft deletion via `status = 'archived'` or `is_archived = true` to preserve analytical continuity.
   - Ephemeral items (`capture_inbox`, unapproved task templates) support hard deletion (`DELETE`).

---

## 12. Security and Ownership Requirements

### 12.1 Single-Owner RLS Architecture

Because Yash OS is exclusively for one founder, security must be **foolproof, leak-free, and computationally lightweight**:

- **Owner Identity:** All records carry `user_id UUID REFERENCES auth.users(id) DEFAULT auth.uid()`.
- **Canonical RLS Policy Pattern:**
  ```sql
  ALTER TABLE public.<table_name> ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.<table_name> FORCE ROW LEVEL SECURITY;

  CREATE POLICY <table_name>_owner_policy ON public.<table_name>
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
  ```
- **Elimination of Deep Subquery Overhead:** The previous 47-table migration implemented complex 3-table and 4-table JOIN subqueries inside RLS policies for child tables (e.g. checking project ownership via goals and milestones). In a single-owner application where every child row carries `user_id`, this added pure latency without security benefit. Direct `auth.uid() = user_id` checks execute in constant time with 0 table joins.

### 12.2 Financial & Personal Data Protection

- **Masked Identifiers Only:** Brokerage and prop account numbers are strictly stored as masked tokens (`****-8831`). Plaintext passwords, API keys, or banking credentials must **never** be stored in PostgreSQL.
- **Confidentiality Toggles:** Sensitive financial fields (`net_pnl`, `total_net_cash_extracted`) carry `is_confidential = true`, instructing client export utilities and report sharing generators (`core_report_shares`) to redact them unless explicitly authorized.

---

## 13. LocalStorage Migration Requirements

### 13.1 Source Payloads

1. Primary payload: `localStorage.getItem("yash-os-v1")` (`OSState`)
2. P3 payload: `localStorage.getItem("yash-os-p3-v1")` (`P3StorageSchema`)
3. Ephemeral inquiry keys: `yash-os-p3-active-inquiry-*` (read and discarded or archived)

### 13.2 Migration Execution Sequence (FK Insertion Order)

To satisfy foreign key constraints, migration records must be transformed and inserted in strict topological order:

```mermaid
flowchart TD
    S1["1. core_profiles & core_user_settings"] --> S2["2. intelligence_foundations"]
    S2 --> S3["3. intelligence_domains > subjects > topics"]
    S3 --> S4["4. core_projects & trading_profiles"]
    S4 --> S5["5. core_project_goals & core_milestones"]
    S5 --> S6["6. core_project_documents & trading_strategies"]
    S6 --> S7["7. trading_execution_systems & trading_accounts"]
    S7 --> S8["8. core_knowledge_items"]
    S8 --> S9["9. core_daily_plans & intelligence_knowledge_units"]
    S9 --> S10["10. core_tasks & core_task_knowledge_links"]
    S10 --> S11["11. core_day_records & trading_execution_records"]
    S11 --> S12["12. core_period_reviews & audit historical records"]
```

### 13.3 Data Parity and Reconciliation

- **ID Preservation:** Client-generated UUIDs from LocalStorage must be preserved identically in PostgreSQL to prevent breaking cross-entity references.
- **Integrity Reconciliation:** The migration engine must verify post-migration record counts:
  $$\text{Count}_{\text{PostgreSQL}}(Table) = \text{Count}_{\text{LocalStorage}}(Array)$$
- **Rollback Safety:** LocalStorage data is **never deleted or mutated** during the initial migration. LocalStorage remains intact as an immediate offline fallback until the founder confirms successful remote operation.

---

## 14. Existing 47-Table Assessment

Every table in `supabase/migrations/20261123203000_yash_os_initial_schema.sql` was evaluated against the verified requirements:

| #     | Existing Table Name                        |   Classification   | Assessment & Rationale                                                                                                                                                                        |
| :---- | :----------------------------------------- | :----------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `system_schema_migrations`                 |      **KEEP**      | Standard Supabase/PostgreSQL migration tracking.                                                                                                                                              |
| 2     | `core_profiles`                            |      **KEEP**      | Directly backs `OSState.foundation`, `userName`, `userAvatar`.                                                                                                                                |
| 3     | `core_user_settings`                       |     **MODIFY**     | Retain, but ensure `time_zone`, `week_start_day`, and `day_type_hours` map cleanly.                                                                                                           |
| 4     | `core_projects`                            |      **KEEP**      | Core project entity; maps 100% to `Project`.                                                                                                                                                  |
| 5     | `core_project_goals`                       |      **KEEP**      | Maps to `ProjectGoal` collection with status and metrics.                                                                                                                                     |
| 6     | `core_milestones`                          |      **KEEP**      | Maps to `Milestone` collection.                                                                                                                                                               |
| 7     | `core_project_documents`                   |      **KEEP**      | Maps to 6 strictly classified project documents.                                                                                                                                              |
| 8     | `core_daily_plans`                         |      **KEEP**      | Maps to approved daily `Plan`.                                                                                                                                                                |
| 9     | `core_tasks`                               |     **MODIFY**     | **CRITICAL FIX:** Remove foreign key `knowledge_unit_id -> intelligence_knowledge_units(id)`. Replace with `knowledge_ids JSONB` or link via `core_task_knowledge_links` to Global Knowledge. |
| 10    | `core_day_records`                         |      **KEEP**      | Maps to `DayRecord` daily closeouts.                                                                                                                                                          |
| 11    | `core_period_reviews`                      |      **KEEP**      | Maps to `PeriodReviewRecord`.                                                                                                                                                                 |
| 12    | `core_review_bottlenecks`                  |      **KEEP**      | Maps to `ReviewBottleneck`.                                                                                                                                                                   |
| 13    | `core_review_improvements`                 |      **KEEP**      | Maps to `ReviewImprovement`.                                                                                                                                                                  |
| 14    | `core_forecast_snapshots`                  |      **KEEP**      | Maps to `ForecastSnapshot`.                                                                                                                                                                   |
| 15    | `core_review_ai_insights`                  |      **KEEP**      | Maps to `ReviewAIInsight`.                                                                                                                                                                    |
| 16    | `core_review_alerts`                       |      **KEEP**      | Maps to `ReviewAlert`.                                                                                                                                                                        |
| 17    | `core_report_shares`                       |      **KEEP**      | Maps to `ReportShareConfig`.                                                                                                                                                                  |
| 18    | `trading_profiles`                         |      **KEEP**      | Maps to `TradingOperatingProfile`.                                                                                                                                                            |
| 19    | `trading_financial_transition_plans`       |      **KEEP**      | Maps to `FinancialTransitionPlan`.                                                                                                                                                            |
| 20    | `trading_strategies`                       |      **KEEP**      | Maps to `TradingStrategy`.                                                                                                                                                                    |
| 21    | `trading_execution_systems`                |      **KEEP**      | Maps to `TradingSystem`.                                                                                                                                                                      |
| 22    | `trading_accounts`                         |      **KEEP**      | Maps to `TradingAccount`.                                                                                                                                                                     |
| 23    | `trading_experiments`                      |      **KEEP**      | Maps to `TradingExperiment`.                                                                                                                                                                  |
| 24    | `trading_execution_records`                |      **KEEP**      | Maps to `TradingExecutionRecord`.                                                                                                                                                             |
| 25    | `trading_performance_history`              |      **KEEP**      | Maps to `FinancialPerformanceRecord`.                                                                                                                                                         |
| 26    | `trading_risk_incidents`                   |      **KEEP**      | Maps to `TradingRiskIncident`.                                                                                                                                                                |
| 27    | `intelligence_foundations`                 |      **KEEP**      | Maps to P3 permanent foundations.                                                                                                                                                             |
| 28    | `intelligence_domains`                     |      **KEEP**      | Maps to P3 taxonomy domains.                                                                                                                                                                  |
| 29    | `intelligence_subjects`                    |      **KEEP**      | Maps to P3 taxonomy subjects.                                                                                                                                                                 |
| 30    | `intelligence_topics`                      |      **KEEP**      | Maps to P3 taxonomy topics.                                                                                                                                                                   |
| 31    | `intelligence_sources`                     |      **KEEP**      | Maps to P3 bibliography/source catalog.                                                                                                                                                       |
| 32    | `intelligence_learning_questions`          |      **KEEP**      | Maps to P3 inquiry questions.                                                                                                                                                                 |
| 33    | `intelligence_learning_sessions`           |      **KEEP**      | Maps to P3 learning sessions.                                                                                                                                                                 |
| 34    | `intelligence_knowledge_units`             |      **KEEP**      | Maps to P3 academic 6-section Knowledge Units.                                                                                                                                                |
| 35    | `intelligence_evidence`                    |      **KEEP**      | Maps to P3 empirical evidence items.                                                                                                                                                          |
| 36    | `intelligence_knowledge_relationships`     |      **KEEP**      | Maps to P3 semantic graph edges.                                                                                                                                                              |
| 37    | `intelligence_application_records`         |      **KEEP**      | Maps to P3 execution application records.                                                                                                                                                     |
| 38    | `intelligence_capture_inbox`               |      **KEEP**      | Maps to P3 capture inbox items.                                                                                                                                                               |
| 39    | `intelligence_learning_context`            |      **KEEP**      | Maps to P3 workflow continuity context.                                                                                                                                                       |
| 40    | `intelligence_session_questions`           |      **KEEP**      | Junction table for session-question M:N link.                                                                                                                                                 |
| 41    | `intelligence_session_knowledge_units`     |      **KEEP**      | Junction table for session-KU M:N link.                                                                                                                                                       |
| 42    | `intelligence_session_sources`             |      **KEEP**      | Junction table for session-source M:N link.                                                                                                                                                   |
| 43    | `intelligence_application_knowledge_units` |      **KEEP**      | Junction table for application-KU M:N link.                                                                                                                                                   |
| 44    | `audit_knowledge_revisions`                |  **KEEP / ADAPT**  | Verified usage in `KnowledgeRevision`. Retain as normalized table or JSONB history.                                                                                                           |
| 45    | `audit_document_snapshots`                 |  **KEEP / ADAPT**  | Verified usage in `DocumentVersionSnapshot`. Retain as normalized table.                                                                                                                      |
| 46    | `audit_milestone_assessments`              |  **KEEP / ADAPT**  | Verified usage in `MilestoneAssessment` and `assessmentHistory`. Retain as normalized table.                                                                                                  |
| 47    | `audit_day_record_corrections`             |  **KEEP / ADAPT**  | Verified usage in `AuditRecord` and `auditHistory`. Retain as normalized table.                                                                                                               |
| **+** | `core_knowledge_items`                     | **ADD (CRITICAL)** | **MISSING FROM SCHEMA:** Canonical table for Global Knowledge Library (`KnowledgeItem`).                                                                                                      |
| **+** | `core_task_knowledge_links`                | **ADD (CRITICAL)** | **MISSING FROM SCHEMA:** Junction table linking active tasks to Global Knowledge items.                                                                                                       |

---

## 15. End-to-End Test Scenarios

The following 13 real-world test scenarios must pass against the database foundation before full production cutover:

1. **Project & Goals Lifecycle:**
   - Create a new P1 Project $\rightarrow$ Create 2 Project Goals $\rightarrow$ Mark Goal 1 as `'achieved'` with evidence $\rightarrow$ Supersede Goal 2 with Goal 3.
   - _Expected:_ Referential integrity preserved; goal resolution timestamps recorded.
2. **Milestone Governance & Concurrency:**
   - Create 3 milestones for a project $\rightarrow$ Set Milestone 1 as primary active $\rightarrow$ Attempt to set Milestone 2 active $\rightarrow$ Verify concurrency approval record is required and stored.
3. **Daily Planning to Task Execution:**
   - Generate a Daily Plan with 3 tasks across P1, P2, and P3 $\rightarrow$ Attach a Global Knowledge Principle to Task 1 $\rightarrow$ Commit task execution elapsed duration (e.g. 45 min) $\rightarrow$ Mark task `'done'` with output.
   - _Expected:_ Task links to Global Knowledge item; live ticks remain client-side; final elapsed time persists.
4. **Daily Closeout & Finalization:**
   - Complete closeout wizard $\rightarrow$ Insert `DayRecord` in `'finalized'` state $\rightarrow$ Attempt to modify actual minutes directly.
   - _Expected:_ Correction requires appending an `AuditRecord` to `core_day_record_corrections`.
5. **Trading Operation Journaling:**
   - Record a New York session execution record with 2 trades, rule adherence, and net PnL $\rightarrow$ Check confidentiality masking.
   - _Expected:_ Net PnL is protected; strategy and account relations are linked correctly.
6. **Trading Risk Incident Logging:**
   - Trigger a daily drawdown breach $\rightarrow$ Record `TradingRiskIncident` with immediate action and prevention measures $\rightarrow$ Confirm linkage to trading account.
7. **P3 Scientific Inquiry Flow:**
   - Create inquiry question under Subject `'Algorithmic Systems'` $\rightarrow$ Record investigation session referencing 2 sources $\rightarrow$ Synthesize findings into a new 6-section Knowledge Unit.
   - _Expected:_ Junction tables (`session_questions`, `session_sources`, `session_kus`) populate accurately.
8. **P3 Revision History Append:**
   - Update KU core explanation and elevate status from `'developing'` to `'tested'`.
   - _Expected:_ Immutable `KnowledgeRevision` is appended without overwriting historical summaries.
9. **Empirical Evidence & Polarities:**
   - Attach supporting evidence from an academic paper to a KU $\rightarrow$ Attach challenging evidence from live market execution to the same KU.
   - _Expected:_ Both evidence rows persist with correct polarities and quality ratings.
10. **Application Record Cross-Linkage:**
    - Create an `ApplicationRecord` linking a P3 KU to a P1 project task and real-world execution evidence.
    - _Expected:_ Cross-priority linkage resolves correctly in both P3 and P1 views.
11. **Settings & Foundation Mutation:**
    - Update founder North Star and customize day-type operating hours for `'College Day'`.
    - _Expected:_ `core_profiles` and `core_user_settings` update atomically.
12. **Single-Owner Access Enforcement:**
    - Authenticate as Founder User A $\rightarrow$ Read records $\rightarrow$ Attempt to read records as unauthenticated or User B.
    - _Expected:_ RLS blocks cross-user read/write completely (0 rows returned).
13. **LocalStorage Migration Parity:**
    - Ingest test `yash-os-v1` and `yash-os-p3-v1` fixtures $\rightarrow$ Run migration sequence $\rightarrow$ Reconcile record counts.
    - _Expected:_ 100% count and field parity across all 39 entities.

---

## 16. Unresolved Decisions and Assumptions

### 16.1 Explicit Design Choices for Confirmation

1. **Global Knowledge Item Tags Storage:**
   - _Option A (Recommended):_ Store tags as a native PostgreSQL array `TEXT[]` with a GIN index for ultra-fast tag search, while providing a backward-compatible comma-separated getter for the frontend.
   - _Option B:_ Store as a plain `TEXT` string matching the frontend's raw `item.tags: string`.
2. **Audit & Revision Normalization vs. JSONB:**
   - _Recommendation:_ Keep `core_milestone_assessments`, `core_document_snapshots`, `core_day_record_corrections`, and `intelligence_knowledge_revisions` as normalized relational tables. They match explicit TypeScript types, maintain queryable auditability, and prevent parent table row bloating.
3. **Timer Elapsed Ticks Persistence Policy:**
   - _Definitive Decision:_ Live timer ticks (second-by-second updates) are **strictly client-side**. The database is updated ONLY on explicit pause, stop, task completion, or debounced interval (e.g., every 60 seconds of continuous run time) to safeguard Supabase connection limits.
4. **Offline Capability & Sync Strategy:**
   - _Recommendation:_ Maintain LocalStorage as an immediate local cache / offline fallback. Mutations write to LocalStorage immediately (optimistic UI update) and sync asynchronously to Supabase via a clean repository adapter.

---

## 17. Final Recommended Database Scope

The definitive database architecture for Yash OS is defined as follows:

1. **Database Engine:** Supabase PostgreSQL 17.12.0
2. **Total Tables:** 39 relational tables (fully supporting P1, P2, P3, Global Knowledge, Reviews, and Settings).
3. **New Additions:**
   - `core_knowledge_items`: First-class storage for Global Knowledge library.
   - `core_task_knowledge_links`: Clean M:N junction between tasks and knowledge items.
4. **Remediated Defects:**
   - Fixed `core_tasks` knowledge link from P3 KUs to Global Knowledge items.
   - Simplified RLS policies to direct `auth.uid() = user_id` checks, eliminating deep subquery join overhead.
5. **Preservation Guarantee:**
   - **100% Frontend Code Preserved:** Zero modifications to existing UI components, routes, styles, or state hooks.
   - **100% Test Stability:** Full compatibility with the existing 31 Vitest test suites (256 unit tests).
   - **Zero Production Risk:** Linked production database (`yash-os-production`) remains completely untouched during this specification stage.
