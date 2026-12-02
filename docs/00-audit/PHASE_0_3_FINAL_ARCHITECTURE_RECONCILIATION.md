# Yash OS — Phase 0.3: Final V0.1 Architecture Reconciliation

> **Document ID:** SPEC-ARCH-003  
> **Status:** COMPLETED & READY FOR APPROVAL (READ-ONLY ARCHITECTURE SPECIFICATION)  
> **Date:** 2026-11-29  
> **Roles:** Principal Database Architect, Distributed Systems Engineer, Security Architect, Senior Full-Stack Engineer  
> **Execution Scope:** 100% Read-Only, Zero Source Code Mutations, Zero Infrastructure Writes, Zero Production Changes  
> **Target Repositories:**  
> • Active Workspace: `D:\yash-os v0.1\os-by-yash` (Branch: `feature/database-requirements`, HEAD: `37dfb8a`)  
> • Canonical Architecture: `D:\yash-os v0.1\yash-os` (Branch: `feature/database-requirements`, HEAD: `88d5b92`)  
> **Target Cloud Environments:**  
> • Production Supabase: `yash-os-production` (`igjfhecguvamieivzgze`) — _Untouched & Pristine_  
> • Staging / Validation Supabase: `yash-os-validation-test` (`zkmazghktxystigyqgki`) — _Validated Sandbox_

---

## Executive Summary & Verification of Evidence

This document establishes the definitive, implementation-ready V0.1 data and synchronization architecture for **Yash OS**, a private, single-owner personal operating system. It synthesizes the empirical findings of Phase 0 (Development Reality Audit), Phase 0.1 (Audit Validation), and Phase 0.2 (Data Model & Synchronization Review), resolving all remaining contradictions between the legacy frontend implementation and canonical product specifications.

### Core Architectural Invariants

1. **Preservation of Existing Frontend Code:** 100% of existing React components, custom hooks, Zustand/Context stores, UI layouts, and styling remain untouched. No functionality is simplified, redesigned, or deprecated.
2. **Strict Exclusion of Deferred Priority 2 (P2):** Priority 2 (Cashflow Infrastructure / Quantitative Trading Operation) remains strictly confined to client-side LocalStorage. Zero P2-specific tables are introduced into the V0.1 cloud database schema.
3. **Unified ACID Local Transaction Boundary:** Resolves the split-brain hazard between LocalStorage and an outbox queue by designating **IndexedDB** as the durable local transaction authority (`yash-os-db-v1`), where state changes and outbox mutations commit atomically within a single transaction. LocalStorage is retained strictly as an ephemeral, read-only hydration cache for 0ms cold boot.
4. **Optimistic Concurrency Control (OCC) with Version Vectors:** Naive Last-Write-Wins (LWW) is rejected in favor of an explicit, version-checked sync protocol (`expected_server_revision`). Strategic founder decisions, markdown project briefs, and canonical principles can never be silently overwritten by clock skew or concurrent offline mutations.
5. **Structural Multi-Tenant Isolation via Composite Foreign Keys:** To guarantee absolute relational isolation in PostgreSQL, child tables enforce composite foreign keys `(parent_id, user_id) REFERENCES parent_table(id, user_id)` alongside Table-Level Row Level Security (RLS). This structural constraint mathematically prevents relational injection across user accounts.
6. **Seven-Step Non-Destructive Account Linking Protocol:** Local unauthenticated records are never silently assigned to an authenticated account upon login. The system requires an automatic pre-migration backup download, record inventory display, explicit founder confirmation, atomic local stamping, topological ingestion, and relational integrity reconciliation.

---

## Deliverable A: Architecture Decision Record (ADR)

### ADR-006: Canonical V0.1 Relational Schema & Distributed Local-First Sync Architecture

- **Status:** Proposed & Fully Specified (Pending User Approval)
- **Date:** 2026-11-29
- **Deciders:** Principal Database Architect, Distributed Systems Engineer, Security Architect, Senior Full-Stack Engineer

#### Context & Problem Statement

Yash OS has accumulated multiple rounds of architectural planning, partial migrations, and frontend implementations. The local application (`os-by-yash`) operates completely offline via LocalStorage (`yash-os-v1` and `yash-os-p3-v1`), backed by 256 passing unit and integration tests. A previous 47-table migration in `yash-os-validation-test` contained 17 RLS table-qualification bugs, mixed deferred P2 financial tables with core OS tables, and lacked an atomic synchronization contract with the client. We require a clean, secure, scalable database architecture that preserves 100% of frontend behavior while preparing for rock-solid Supabase cloud persistence.

#### Decision Drivers

- **Data Sovereignty:** Private founder operating system data must never leak across account boundaries.
- **Offline Resiliency:** Zero latency or network unavailability may block the founder from logging thoughts, managing tasks, or reviewing execution.
- **Zero Data Loss:** Silent overwrites of strategic roadmaps, daily reflections, or canonical knowledge are strictly unacceptable.
- **Migration Safety:** The path from browser LocalStorage to PostgreSQL must be atomic, dry-runnable, verifiable, and fully reversible.

#### Considered Options

1. **Option 1: Direct Supabase Client Calls (CRUD via SDK in React Components)**
   - _Pros:_ Simple to code; standard Supabase tutorial pattern.
   - _Cons:_ Breaks offline capability completely; creates tight coupling between UI and network availability; impossible to guarantee local atomicity. **REJECTED.**
2. **Option 2: LocalStorage State + IndexedDB Outbox (Phase 0.2 Proposal)**
   - _Pros:_ Preserves LocalStorage hydration; queues mutations asynchronously.
   - _Cons:_ Non-atomic storage split. If browser crashes between LocalStorage write and IndexedDB enqueue, local state and sync queue diverge permanently. **REJECTED.**
3. **Option 3: Unified IndexedDB Transactional Outbox + Synchronous LocalStorage Boot Cache (Approved Canonical Architecture)**
   - _Pros:_ Guarantees atomic commits between entity updates and sync mutations; provides 500MB+ storage quota; preserves 0ms initial render via LocalStorage hydration cache; robust against browser crashes. **ACCEPTED.**

#### Decision Details & Invariants

- **Database Engine:** PostgreSQL 17 (Supabase Managed).
- **Schema Topology:** Exactly **39 Canonical Tables** across 6 functional domains (OS Core, Projects/P1, Daily Loop, Global Knowledge, Reviews, P3 Intelligence). P2 Cashflow is 100% excluded.
- **Referential Integrity:** Parent tables enforce `UNIQUE (id, user_id)`. Child tables enforce composite foreign keys `FOREIGN KEY (parent_id, user_id) REFERENCES parent(id, user_id) ON DELETE CASCADE`.
- **Sync Semantics:** Client pushes mutation queue with `(entity_id, expected_server_revision)`. Server executes conditional updates with `RETURNING server_revision`. Status 409 triggers user-guided or rule-based non-destructive conflict resolution.
- **Timer Loop Isolation:** The 1-second active task timer executes strictly in browser RAM. Persistence occurs only on lifecycle events (Start, Pause, Stop, Task Completion, or 5-minute debounced checkpoints).

---

## Deliverable B: Canonical Entity Inventory (V0.1 Scope)

The canonical V0.1 architecture defines exactly **39 tables**. Every entity is categorized by domain owner, lifecycle classification, sensitivity, and structural referential constraints.

### 1. Domain Ownership Breakdown

- **OS Core & Settings (2 Tables):** `core_profiles`, `core_user_settings`
- **Projects & Priority 1 Founder Execution (6 Tables):** `core_projects`, `core_project_goals`, `core_milestones`, `core_milestone_assessments`, `core_project_documents`, `core_document_snapshots`
- **Plan & Execute Daily Loop (3 Tables):** `core_daily_plans`, `core_tasks`, `core_task_knowledge_links`
- **Global Knowledge Infrastructure (3 Tables):** `core_knowledge_items`, `core_knowledge_sources`, `core_knowledge_relations`
- **Reviews & Compounding (7 Tables):** `core_day_records`, `core_day_record_corrections`, `core_period_reviews`, `core_review_bottlenecks`, `core_review_improvements`, `core_forecast_snapshots`, `core_report_shares`
- **Priority 3 Knowledge & Learning Intelligence (18 Tables):**
  - _Shared Foundation Reference (1 Table):_ `intelligence_foundations`
  - _User-Owned Core Learning Entities (13 Tables):_ `intelligence_domains`, `intelligence_subjects`, `intelligence_topics`, `intelligence_learning_questions`, `intelligence_learning_sessions`, `intelligence_knowledge_units`, `intelligence_knowledge_revisions`, `intelligence_sources`, `intelligence_evidence`, `intelligence_relationships`, `intelligence_application_records`, `intelligence_capture_inbox`, `intelligence_learning_context`
  - _Junction Associations (4 Tables):_ `intelligence_session_questions`, `intelligence_session_kus`, `intelligence_session_sources`, `intelligence_application_kus`

```
Total Schema Tables: 2 + 6 + 3 + 3 + 7 + 18 = 39 Tables
```

---

### 2. Comprehensive Entity Specification Matrix

#### Domain 1: OS Core & Settings

| Table Name               | Primary Key | Owner FK                            | Composite Key Constraints                  | Lifecycle & Deletion                 | Sensitive Data? | Required Product Role                                          |
| :----------------------- | :---------- | :---------------------------------- | :----------------------------------------- | :----------------------------------- | :-------------: | :------------------------------------------------------------- |
| **`core_profiles`**      | `id UUID`   | `id REFERENCES auth.users(id)`      | `UNIQUE (id)`                              | Operational. Cascade on user delete. |       No        | Founder identity, display handle, timezone, role.              |
| **`core_user_settings`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id)` | Operational. Cascade on user delete. |       No        | Founder operating preferences, deep work targets per day-type. |

#### Domain 2: Projects & Priority 1 (Founder Execution)

| Table Name                       | Primary Key | Owner FK                            | Composite Key Constraints                            | Lifecycle & Deletion                           | Sensitive Data? | Required Product Role                                              |
| :------------------------------- | :---------- | :---------------------------------- | :--------------------------------------------------- | :--------------------------------------------- | :-------------: | :----------------------------------------------------------------- |
| **`core_projects`**              | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                               | Operational. Soft-delete (`is_archived`).      | Medium (Budget) | Strategic initiatives, status (active, backlog, completed), tier.  |
| **`core_project_goals`**         | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(project_id, user_id)`   | Operational. Cascade on project delete.        |       No        | Measurable outcome targets linked to specific projects.            |
| **`core_milestones`**            | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(project_id, user_id)`   | Operational. Cascade on project delete.        |       No        | Sequenced execution phases with target completion dates.           |
| **`core_milestone_assessments`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(milestone_id, user_id)` | Historical Audit. Cascade on milestone delete. |       No        | Retrospective evaluations of completed milestones.                 |
| **`core_project_documents`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(project_id, user_id)`   | Operational. Cascade on project delete.        |       No        | Live project briefs, architecture specs, PRDs.                     |
| **`core_document_snapshots`**    | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(document_id, user_id)`  | Immutable Historical. Protect against delete.  |       No        | Version snapshots preserving previous document markdown revisions. |

#### Domain 3: Plan & Execute (Daily Operating Loop)

| Table Name                      | Primary Key | Owner FK                            | Composite Key Constraints                                                                                    | Lifecycle & Deletion                        | Sensitive Data? | Required Product Role                                         |
| :------------------------------ | :---------- | :---------------------------------- | :----------------------------------------------------------------------------------------------------------- | :------------------------------------------ | :-------------: | :------------------------------------------------------------ |
| **`core_daily_plans`**          | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id, plan_date)`                                                        | Operational. One per calendar day. Cascade. |       No        | Morning alignment, day context, energy rating, planned hours. |
| **`core_tasks`**                | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(plan_id, user_id)`, FK `(project_id, user_id)`                                  | Operational. Soft-delete (`is_archived`).   |       No        | Atomic work execution units, timer tracking, status, score.   |
| **`core_task_knowledge_links`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(task_id, user_id)`, FK `(knowledge_item_id, user_id)`, FK `(p3_ku_id, user_id)` | Operational Junction. Cascade.              |       No        | Links tasks to either Global Knowledge or P3 Knowledge Units. |

#### Domain 4: Global Knowledge Infrastructure

| Table Name                     | Primary Key | Owner FK                            | Composite Key Constraints                                                              | Lifecycle & Deletion                  | Sensitive Data? | Required Product Role                                         |
| :----------------------------- | :---------- | :---------------------------------- | :------------------------------------------------------------------------------------- | :------------------------------------ | :-------------: | :------------------------------------------------------------ |
| **`core_knowledge_items`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id, slug)`                                       | Operational / Canonical. Soft-delete. |       No        | Distilled concepts, principles, frameworks, methods, lessons. |
| **`core_knowledge_sources`**   | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                                                                 | Operational Registry. Cascade.        |       No        | Catalog of books, papers, founder logs, external literature.  |
| **`core_knowledge_relations`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(source_item_id, user_id)`, FK `(target_item_id, user_id)` | Operational Graph Edge. Cascade.      |       No        | Semantic links between items (supports, refutes, extends).    |

#### Domain 5: Reviews & Compounding

| Table Name                        | Primary Key | Owner FK                            | Composite Key Constraints                               | Lifecycle & Deletion                          |  Sensitive Data?  | Required Product Role                                          |
| :-------------------------------- | :---------- | :---------------------------------- | :------------------------------------------------------ | :-------------------------------------------- | :---------------: | :------------------------------------------------------------- |
| **`core_day_records`**            | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id, record_date)` | Operational / Historical. Immutable closeout. |  Medium (Sleep)   | Daily shutdown reflections, sleep score, actual hours, mood.   |
| **`core_day_record_corrections`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(day_record_id, user_id)`   | Immutable Audit. Restrict delete.             |        No         | Audit trail recording post-closeout edits to daily records.    |
| **`core_period_reviews`**         | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id, period_id)`   | Operational Synthesis. Cascade.               |        No         | Weekly (`2026-W48`), monthly, and quarterly strategic reviews. |
| **`core_review_bottlenecks`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(review_id, user_id)`       | Operational. Cascade.                         |        No         | Recurring execution friction, cognitive traps, delays.         |
| **`core_review_improvements`**    | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(review_id, user_id)`       | Operational. Cascade.                         |        No         | Actionable system tweaks and operational commitments.          |
| **`core_forecast_snapshots`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(review_id, user_id)`       | Historical Snapshot. Cascade.                 |        No         | Velocity and capacity projections captured during reviews.     |
| **`core_report_shares`**          | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (token_hash)`           | Operational Token Store. Cascade.             | **HIGH (Tokens)** | Cryptographically secure tokens for public report viewing.     |

#### Domain 6: Priority 3 (Knowledge & Learning Intelligence)

| Table Name                             | Primary Key | Owner FK                            | Composite Key Constraints                                                                   | Lifecycle & Deletion                         | Sensitive Data? | Required Product Role                                                  |
| :------------------------------------- | :---------- | :---------------------------------- | :------------------------------------------------------------------------------------------ | :------------------------------------------- | :-------------: | :--------------------------------------------------------------------- |
| **`intelligence_foundations`**         | `id TEXT`   | _None (Shared)_                     | `UNIQUE (id)`                                                                               | Shared System Reference. Service-role write. |       No        | Foundational pillars (`human_understanding`, `reality_understanding`). |
| **`intelligence_domains`**             | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(foundation_id)`                                                | Operational Hierarchy. Cascade.              |       No        | Broad study spaces (e.g. Systems Engineering, Microeconomics).         |
| **`intelligence_subjects`**            | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(domain_id, user_id)`                                           | Operational Hierarchy. Cascade.              |       No        | Focused subjects within domains.                                       |
| **`intelligence_topics`**              | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(subject_id, user_id)`                                          | Operational Hierarchy. Cascade.              |       No        | Granular topics guiding inquiry.                                       |
| **`intelligence_learning_questions`**  | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(topic_id, user_id)`                                            | Operational Inquiry. Cascade.                |       No        | Guiding questions driving study sessions.                              |
| **`intelligence_learning_sessions`**   | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                                                                      | Operational Execution. Cascade.              |       No        | Dedicated study blocks with start/end timestamps and focus logs.       |
| **`intelligence_knowledge_units`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(topic_id, user_id)`                                            | Operational / Canonical. Soft-delete.        |       No        | Synthesized, atomic units of understanding.                            |
| **`intelligence_knowledge_revisions`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(ku_id, user_id)`                                               | Immutable Historical. Restrict delete.       |       No        | Version snapshots preserving previous revisions of a KU.               |
| **`intelligence_sources`**             | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                                                                      | Operational Catalog. Cascade.                |       No        | Books, papers, podcasts, lectures studied.                             |
| **`intelligence_evidence`**            | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(ku_id, user_id)`, FK `(source_id, user_id)`                    | Empirical Evaluation. Cascade.               |       No        | Direct quotes, data, proofs supporting or challenging a KU.            |
| **`intelligence_relationships`**       | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, FK `(source_ku_id, user_id)`, FK `(target_ku_id, user_id)`          | Semantic Graph Edge. Cascade.                |       No        | Relationships between P3 Knowledge Units.                              |
| **`intelligence_application_records`** | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                                                                      | Practical Verification. Cascade.             |       No        | Real-world applications and test cases of theoretical knowledge.       |
| **`intelligence_capture_inbox`**       | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`                                                                      | Ephemeral Staging. Cascade.                  |       No        | Quick unstructured captures awaiting processing into P3 hierarchy.     |
| **`intelligence_learning_context`**    | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (id, user_id)`, `UNIQUE (user_id)`                                                  | Operational Singleton. Cascade.              |       No        | Active state of study (currently open topic, active session).          |
| **`intelligence_session_questions`**   | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (session_id, question_id)`, FK `(session_id, user_id)`, FK `(question_id, user_id)` | Junction Table. Cascade.                     |       No        | Associates learning questions addressed in a study session.            |
| **`intelligence_session_kus`**         | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (session_id, ku_id)`, FK `(session_id, user_id)`, FK `(ku_id, user_id)`             | Junction Table. Cascade.                     |       No        | Associates Knowledge Units created or refined during a session.        |
| **`intelligence_session_sources`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (session_id, source_id)`, FK `(session_id, user_id)`, FK `(source_id, user_id)`     | Junction Table. Cascade.                     |       No        | Associates sources referenced during a study session.                  |
| **`intelligence_application_kus`**     | `id UUID`   | `user_id REFERENCES auth.users(id)` | `UNIQUE (application_id, ku_id)`, FK `(application_id, user_id)`, FK `(ku_id, user_id)`     | Junction Table. Cascade.                     |       No        | Associates Knowledge Units validated in an application record.         |

---

### 3. Verification of Deferred Priority 2 (P2 Cashflow)

- **Status:** **STRICTLY DEFERRED.**
- **Local State Location:** `localStorage.getItem('yash-os-v1').trading`
- **Cloud Schema Footprint:** Exactly **0 tables**.
- **Rationale:** Cashflow / Trading infrastructure is undergoing quantitative strategy formulation. Injecting high-frequency trading logs, executions, and balance snapshots into the V0.1 cloud schema prematurely creates operational noise and migration instability. P2 data continues to persist seamlessly in the founder's local client storage.

---

## Deliverable C: Complete Entity Relationship Model (ERD)

The following Mermaid ER Diagram maps the 39 canonical tables and enforces composite cross-user integrity constraints. Every child table inherits `user_id` from its parent to guarantee database-level multi-tenant isolation.

```mermaid
erDiagram
    %% Core & Settings
    core_profiles ||--o| core_user_settings : "configures"
    core_profiles ||--o{ core_projects : "owns"
    core_profiles ||--o{ core_daily_plans : "executes"
    core_profiles ||--o{ core_day_records : "closes"
    core_profiles ||--o{ core_period_reviews : "synthesizes"
    core_profiles ||--o{ core_knowledge_items : "curates"
    core_profiles ||--o{ intelligence_domains : "explores"

    %% Priority 1 Projects Hierarchy
    core_projects ||--o{ core_project_goals : "has goals (id, user_id)"
    core_projects ||--o{ core_milestones : "phases (id, user_id)"
    core_milestones ||--o{ core_milestone_assessments : "evaluated by (id, user_id)"
    core_projects ||--o{ core_project_documents : "contains specs (id, user_id)"
    core_project_documents ||--o{ core_document_snapshots : "versions (id, user_id)"

    %% Daily Operating Loop
    core_daily_plans ||--o{ core_tasks : "schedules (id, user_id)"
    core_projects ||--o{ core_tasks : "allocates effort to (id, user_id)"
    core_tasks ||--o{ core_task_knowledge_links : "links (id, user_id)"
    core_knowledge_items ||--o{ core_task_knowledge_links : "referenced in (id, user_id)"
    intelligence_knowledge_units ||--o{ core_task_knowledge_links : "applied in (id, user_id)"

    %% Global Knowledge Infrastructure
    core_knowledge_sources ||--o{ core_knowledge_items : "cites"
    core_knowledge_items ||--o{ core_knowledge_relations : "source edge (id, user_id)"
    core_knowledge_items ||--o{ core_knowledge_relations : "target edge (id, user_id)"

    %% Reviews & Compounding
    core_day_records ||--o{ core_day_record_corrections : "audits (id, user_id)"
    core_period_reviews ||--o{ core_review_bottlenecks : "identifies (id, user_id)"
    core_period_reviews ||--o{ core_review_improvements : "commits to (id, user_id)"
    core_period_reviews ||--o{ core_forecast_snapshots : "projects (id, user_id)"
    core_period_reviews ||--o{ core_report_shares : "shares via token (id, user_id)"

    %% Priority 3 Intelligence (Shared Reference & Hierarchy)
    intelligence_foundations ||--o{ intelligence_domains : "grounds"
    intelligence_domains ||--o{ intelligence_subjects : "subdivides (id, user_id)"
    intelligence_subjects ||--o{ intelligence_topics : "focuses (id, user_id)"
    intelligence_topics ||--o{ intelligence_learning_questions : "inquiries (id, user_id)"
    intelligence_topics ||--o{ intelligence_knowledge_units : "synthesizes (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_knowledge_revisions : "versions (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_evidence : "substantiated by (id, user_id)"
    intelligence_sources ||--o{ intelligence_evidence : "extracted from (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_relationships : "source node (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_relationships : "target node (id, user_id)"

    %% Priority 3 Study Sessions & Junctions
    intelligence_learning_sessions ||--o{ intelligence_session_questions : "addresses (id, user_id)"
    intelligence_learning_questions ||--o{ intelligence_session_questions : "linked (id, user_id)"
    intelligence_learning_sessions ||--o{ intelligence_session_kus : "produces (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_session_kus : "linked (id, user_id)"
    intelligence_learning_sessions ||--o{ intelligence_session_sources : "consults (id, user_id)"
    intelligence_sources ||--o{ intelligence_session_sources : "linked (id, user_id)"

    %% Priority 3 Applications & Inactive Staging
    intelligence_application_records ||--o{ intelligence_application_kus : "tests (id, user_id)"
    intelligence_knowledge_units ||--o{ intelligence_application_kus : "applied (id, user_id)"
    core_profiles ||--o{ intelligence_capture_inbox : "stages (id, user_id)"
    core_profiles ||--o| intelligence_learning_context : "active session state (id, user_id)"
```

---

## Reconciliation of the Global Knowledge Model

The Global Knowledge domain serves as the cross-domain cognitive repository for Yash OS. It synthesizes insights from Founder Execution (P1), Learning (P3), and Daily Reviews into lasting founder principles.

### 1. Two Orthogonal Cognitive Dimensions

Previous iterations collapsed epistemic nature and confidence into a single ambiguous label. The canonical architecture enforces two independent, non-nullable dimensions:

1. **Knowledge Type (What kind of cognitive artifact is this?):**
   - `Concept`: Foundational mental model, taxonomy, or cognitive abstraction.
   - `Principle`: Durable, normative guiding rule or decision heuristic.
   - `Framework`: Structured multi-component analytical rubric or matrix.
   - `Method`: Actionable, step-by-step procedure or operating routine.
   - `Lesson`: Empirical takeaway derived from execution, failure, or closeout.
   - `Insight`: Non-obvious realization, pattern recognition, or qualitative observation.
   - `Hypothesis`: Formally stated, testable proposition awaiting empirical validation.
   - `Synthesis`: Integrated thesis combining multiple sources or cross-domain principles.

2. **Source Authority (How authoritative and ratified is this artifact?):**
   - `Canonical`: Core doctrine; battle-tested and formally adopted as system law.
   - `Current Working`: Operational heuristic actively utilized in daily planning.
   - `Reference`: External citation, literature summary, or third-party documentation.
   - `Derived`: Algorithmic or aggregated synthesis from daily closeouts or AI audits.
   - `Historical`: Superseded, archived, or refuted thesis preserved for provenance.

---

### 2. Semantic Reassessment of Legacy Mappings

The Phase 0.2 mapping proposal contained over-generalized conversions that risked corrupting domain semantics. We explicitly correct these mappings:

- **Reassessment of `Decision` $\rightarrow$ `Principle`:**
  - _Correction:_ **REJECTED.** A strategic decision is an _operational record_ belonging to the Founder Execution loop (`core_projects` or `core_tasks`). Global Knowledge does NOT absorb ownership of operational decisions. Instead, a decision can be indexed by reference (via URI `gkn://p1/decision/<uuid>`), or distilled into a new, distinct `Principle` or `Lesson` while preserving a link back to the originating project.
- **Reassessment of `Book/Resource` $\rightarrow$ `Concept`:**
  - _Correction:_ **REJECTED.** A book or external article is a _source entity_, not a cognitive concept. It belongs in the Source Registry (`core_knowledge_sources`). If a founder takes notes on a book, the note is classified as `Concept` or `Synthesis` with `source_authority = 'Reference'` and an explicit foreign key to `core_knowledge_sources(id)`.
- **Reassessment of `Research` $\rightarrow$ `Synthesis`:**
  - _Correction:_ **REFINED.** Research is an inquiry process. Distilled multi-source findings map to `Synthesis` with `source_authority = 'Reference'`. Raw exploratory research notes map to `Insight` or remain in the P3 learning inbox.
- **Reassessment of `Documentation` $\rightarrow$ `Method`:**
  - _Correction:_ **REFINED.** System or technical documentation is reference material (`source_authority = 'Reference'`). It only maps to `Method` if it specifies an actionable, repeatable operational procedure.
- **Reassessment of `Established` $\rightarrow$ `Canonical`:**
  - _Correction:_ **GUARDED.** In legacy code, `confidence = 'established'` merely reflected a UI slider. A piece of knowledge cannot become `Canonical` system doctrine without explicit founder ratification. During migration, established items are mapped to `Current Working`, with a migration flag enabling founder review for canonical promotion.

---

### 3. Non-Destructive Legacy Migration Mapping Table

| Legacy `knowledgeFormat` | Legacy `type`    | Legacy `confidence`          | Canonical V0.1 `knowledgeType` | Canonical V0.1 `sourceAuthority`     | Canonical `lifecycle_state` | Semantic Rationale & Migration Rule                                              |
| :----------------------- | :--------------- | :--------------------------- | :----------------------------- | :----------------------------------- | :-------------------------- | :------------------------------------------------------------------------------- |
| `principle`              | Any              | `established`                | **`Principle`**                | **`Current Working`** _(Reviewable)_ | `in_review`                 | High confidence heuristic; flagged for founder promotion to `Canonical`.         |
| `principle`              | Any              | `supported` / `experimental` | **`Principle`**                | **`Current Working`**                | `draft`                     | Active heuristic undergoing testing in daily execution.                          |
| `method`                 | Any              | Any                          | **`Method`**                   | **`Current Working`**                | `ratified`                  | Repeatable operational recipe or standard operating procedure.                   |
| `framework`              | Any              | `established`                | **`Framework`**                | **`Current Working`** _(Reviewable)_ | `in_review`                 | Analytical rubric; flagged for founder canonical adoption.                       |
| `framework`              | Any              | `supported` / `experimental` | **`Framework`**                | **`Reference`**                      | `draft`                     | Exploratory framework referenced from external literature.                       |
| `custom`                 | `Lesson`         | Any                          | **`Lesson`**                   | **`Current Working`**                | `ratified`                  | Empirical takeaway distilled from daily closeout reflections.                    |
| `custom`                 | `Market Insight` | Any                          | **`Insight`**                  | **`Current Working`**                | `ratified`                  | Qualitative observation or market pattern.                                       |
| `custom`                 | `Decision`       | Any                          | **`Principle`** _(Distilled)_  | **`Current Working`**                | `draft`                     | Distilled principle with mandatory `source_uri` pointing to project decision.    |
| `custom`                 | `Research`       | Any                          | **`Synthesis`**                | **`Reference`**                      | `ratified`                  | Multi-source literature synthesis. Source cataloged in `core_knowledge_sources`. |
| `custom`                 | `Book/Resource`  | Any                          | **`Concept`**                  | **`Reference`**                      | `ratified`                  | External concept. Literature entity created in `core_knowledge_sources`.         |
| `custom`                 | `User Feedback`  | Any                          | **`Insight`**                  | **`Reference`**                      | `ratified`                  | Stakeholder or customer realization.                                             |
| `custom`                 | `Note`           | Any                          | **`Insight`**                  | **`Current Working`**                | `draft`                     | Unstructured observation awaiting synthesis.                                     |
| `custom`                 | `Documentation`  | Any                          | **`Method`**                   | **`Reference`**                      | `ratified`                  | Reference documentation or technical operational guide.                          |
| `custom`                 | `Learning`       | Any                          | **`Lesson`**                   | **`Current Working`**                | `draft`                     | Reflection captured during a P3 study block.                                     |
| _Unknown / Ambiguous_    | Any              | Any                          | **`Concept`**                  | **`Current Working`**                | `draft`                     | **Flagged with `unmapped = true`**. Preserves raw values in `raw_metadata`.      |

---

### 4. Preservation & Provenance Guarantee

- **Zero Semantic Erasure:** Every migrated record stores:
  ```json
  {
    "raw_legacy_format": "...",
    "raw_legacy_type": "...",
    "raw_legacy_confidence": "...",
    "unmapped": false
  }
  ```
- **Recoverability:** If any mapping is disputed by the founder post-migration, the original local format is fully queryable in `raw_metadata: JSONB`.
- **Disambiguation UI:** The application's Global Knowledge settings will render an "Audit Ambiguous Records" filter displaying all records where `unmapped = true` or `lifecycle_state = 'in_review'`.

---

## Deliverable D: Synchronization Specification

### 1. Local Storage Architecture: Unified IndexedDB Transaction Boundary

To eliminate the atomicity vulnerability where local state and outbox queues drift out of sync, Yash OS adopts a **single ACID storage engine** for all durable client operations:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             BROWSER RUNTIME                                 │
│                                                                             │
│   ┌───────────────────────────┐         ┌───────────────────────────────┐   │
│   │    React Memory State     │         │   LocalStorage Boot Cache     │   │
│   │ (Zustand / Context Stores)│         │ (`yash-os-v1`, `yash-os-p3-v1`)│   │
│   │  0ms read, instant render │         │     Instant Cold Hydration    │   │
│   └─────────────┬─────────────┘         └───────────────▲───────────────┘   │
│                 │                                       │ (Async Snapshot)  │
│                 ▼                                       │                   │
│   ┌─────────────────────────────────────────────────────┴───────────────┐   │
│   │                     IndexedDB Engine (`yash-os-db-v1`)              │   │
│   │                                                                     │   │
│   │   ┌─────────────────────────────────────────────────────────────┐   │   │
│   │   │                ACID Transaction Boundary                    │   │   │
│   │   │                                                             │   │   │
│   │   │  1. Put Entity Record:      `entities_store.put(record)`    │   │   │
│   │   │  2. Enqueue Outbox Mutation: `outbox_store.add(mutation)`   │   │   │
│   │   │                                                             │   │   │
│   │   │       * Either BOTH commit to disk, or BOTH roll back *     │   │   │
│   │   └─────────────────────────────────────────────────────────────┘   │   │
│   └──────────────────────────────────────┬──────────────────────────────┘   │
└──────────────────────────────────────────┼──────────────────────────────────┘
                                           │ Background Sync
                                           ▼ (OCC Version Checks)
┌─────────────────────────────────────────────────────────────────────────────┐
│                        SUPABASE POSTGRESQL 17 CLOUD                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### Atomic Commit Protocol (Client Write)

```typescript
async function persistEntityMutation<T extends { id: string; version: number }>(
  table: string,
  entity: T,
  operation: "UPSERT" | "DELETE",
): Promise<void> {
  const db = await getIndexedDBInstance();
  const nextVersion = entity.version + 1;
  const updatedEntity = {
    ...entity,
    version: nextVersion,
    localUpdatedAt: new Date().toISOString(),
  };

  const mutation: OutboxMutation = {
    operationId: crypto.randomUUID(),
    entityType: table,
    entityId: entity.id,
    expectedServerRevision: entity.serverRevision ?? 0,
    clientVersion: nextVersion,
    operation,
    payload: operation === "UPSERT" ? updatedEntity : { id: entity.id },
    createdAt: new Date().toISOString(),
    status: "pending",
    retryCount: 0,
  };

  // ACID transaction spanning entity storage and mutation queue
  await db.transaction("rw", [db.entities, db.outbox], async () => {
    if (operation === "UPSERT") {
      await db.entities.put({
        key: `${table}:${entity.id}`,
        table,
        data: updatedEntity,
      });
    } else {
      await db.entities.delete(`${table}:${entity.id}`);
    }
    await db.outbox.add(mutation);
  });

  // Asynchronous non-blocking mirror to LocalStorage for cold boot hydration
  scheduleLocalStorageSnapshot();
}
```

---

### 2. Version-Based Concurrency Protocol (OCC)

Naive Last-Write-Wins (LWW) is strictly discarded for relational entities. Every mutable record carries:

- `version INT NOT NULL DEFAULT 1`: Monotonically incrementing client revision counter.
- `server_revision INT NOT NULL DEFAULT 1`: Monotonically incrementing cloud revision counter.

#### Cloud Ingestion SQL Contract

```sql
CREATE OR REPLACE FUNCTION public.apply_entity_mutation(
  p_table_name TEXT,
  p_entity_id UUID,
  p_expected_server_revision INT,
  p_payload JSONB
)
RETURNS TABLE (
  status TEXT,
  new_server_revision INT,
  server_data JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current_rev INT;
  v_result JSONB;
BEGIN
  -- Dynamic dispatch with strict table whitelisting
  IF p_table_name NOT IN ('core_projects', 'core_tasks', 'core_daily_plans', 'core_knowledge_items', 'core_day_records') THEN
    RAISE EXCEPTION 'Unauthorized table mutation: %', p_table_name;
  END IF;

  -- Verify current server revision
  EXECUTE format('SELECT server_revision FROM public.%I WHERE id = $1 AND user_id = auth.uid()', p_table_name)
  INTO v_current_rev
  USING p_entity_id;

  -- Entity does not exist yet (Creation)
  IF v_current_rev IS NULL THEN
    EXECUTE format('
      INSERT INTO public.%I
      SELECT * FROM jsonb_populate_record(NULL::public.%I, $1)
      RETURNING to_jsonb(public.%I.*)', p_table_name, p_table_name, p_table_name)
    INTO v_result
    USING p_payload;

    RETURN QUERY SELECT 'CREATED'::TEXT, 1, v_result;
    RETURN;
  END IF;

  -- OCC Version Check
  IF v_current_rev != p_expected_server_revision THEN
    -- Conflict detected! Return existing cloud data without modifying
    EXECUTE format('SELECT to_jsonb(public.%I.*) FROM public.%I WHERE id = $1 AND user_id = auth.uid()', p_table_name, p_table_name)
    INTO v_result
    USING p_entity_id;

    RETURN QUERY SELECT 'CONFLICT'::TEXT, v_current_rev, v_result;
    RETURN;
  END IF;

  -- Versions match: Execute atomic increment and update
  EXECUTE format('
    UPDATE public.%I
    SET (%I) = (SELECT %I FROM jsonb_populate_record(NULL::public.%I, $1)),
        server_revision = server_revision + 1,
        updated_at = NOW()
    WHERE id = $2 AND user_id = auth.uid()
    RETURNING server_revision, to_jsonb(public.%I.*)',
    p_table_name,
    array_to_string(ARRAY(SELECT column_name FROM information_schema.columns WHERE table_name = p_table_name AND column_name NOT IN ('id', 'user_id', 'created_at', 'server_revision')), ','),
    array_to_string(ARRAY(SELECT column_name FROM information_schema.columns WHERE table_name = p_table_name AND column_name NOT IN ('id', 'user_id', 'created_at', 'server_revision')), ','),
    p_table_name,
    p_table_name)
  INTO v_current_rev, v_result
  USING p_payload, p_entity_id;

  RETURN QUERY SELECT 'UPDATED'::TEXT, v_current_rev, v_result;
END;
$$;
```

---

### 3. Conflict Resolution Strategy by Entity Type

```
┌─────────────────────────────────┬───────────────────┬────────────────────────────────────────────────────────┐
│ Entity Group                    │ Conflict Handling │ Resolution Mechanism                                   │
├─────────────────────────────────┼───────────────────┼────────────────────────────────────────────────────────┤
│ `core_tasks.elapsed_seconds`    │ **Auto-Merge**    │ Additive delta: `server.elapsed += client.delta`       │
│ `core_tasks.status`             │ **Auto-Merge**    │ Logical OR: If either client or server is 'completed'  │
│ `core_user_settings`            │ **Auto-Merge**    │ Field-level latest timestamp merge                     │
│ `core_projects.brief_markdown`  │ **Manual Review** │ 409 Conflict Modal: Keep Local / Accept Cloud / Fork   │
│ `core_project_goals`            │ **Manual Review** │ Preserve both versions as distinct drafts              │
│ `core_knowledge_items`          │ **Manual Review** │ Diverged principle saved as fork: `Title (Local Copy)` │
│ `core_day_records` (Closeout)   │ **Audit Trail**   │ Server closeout preserved; local saved as Correction   │
└─────────────────────────────────┴───────────────────┴────────────────────────────────────────────────────────┘
```

#### User-Visible Conflict State Machine

1. When status `CONFLICT` is returned, the sync worker marks the outbox item as `status = 'conflict'`.
2. The UI renders an amber badge on the entity: **"Cloud Sync Conflict"**.
3. Clicking the badge opens the **Conflict Inspector Modal**:
   - **Side-by-Side Diff:** Markdown/attribute comparison between Local and Cloud versions.
   - **Action 1: Keep Local:** Forces overwrite by submitting mutation with `expected_server_revision = latest_cloud_revision`.
   - **Action 2: Accept Cloud:** Discards outbox mutation and updates local IndexedDB with cloud record.
   - **Action 3: Duplicate as Fork:** Creates new local entity with fresh UUID and uploads both.

---

### 4. Timer Tick Isolation Invariant

- **Continuous Tick Execution:** The 1-second active task timer (`elapsedSeconds + 1`) runs **exclusively in browser memory** (React state / Web Worker).
- **Zero Per-Second Outbox Mutations:** Under no circumstances does a 1-second clock tick trigger an IndexedDB or Supabase write.
- **Discrete Sync Triggers:**
  1. `TIMER_START`: Logs `started_at` in memory.
  2. `TIMER_PAUSE`: Emits 1 outbox mutation with accumulated delta.
  3. `TASK_COMPLETED`: Emits 1 outbox mutation with final elapsed duration and status.
  4. `PERIODIC_CHECKPOINT`: If a timer runs continuously for **5 minutes**, a single debounced checkpoint mutation is queued to safeguard against unexpected hardware crashes.

---

## Deliverable E: Authentication & Security Specification

### 1. User Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> OfflineBoot: App Cold Start
    OfflineBoot --> HydrateLocalStorage: Instant Local Hydration (0ms)
    HydrateLocalStorage --> EvaluateSession: Check Supabase Auth Session

    EvaluateSession --> OfflineMode: No Active Session / Network Offline
    EvaluateSession --> ActiveSync: Valid JWT Token Found

    OfflineMode --> AccountLinkingModal: Founder Initiates Cloud Sign-in
    AccountLinkingModal --> DownloadBackup: Step 1. Generate & Download Safety Backup
    DownloadBackup --> DisplayInventory: Step 2. Inspect Local Record Inventory
    DisplayInventory --> ExplicitConfirmation: Step 3. Founder Explicitly Confirms Linking
    ExplicitConfirmation --> AtomicLocalStamping: Step 4. Stamp user_id in IndexedDB Transaction
    AtomicLocalStamping --> CloudIngestion: Step 5. Topological Ingestion to Supabase
    CloudIngestion --> ReconciliationAudit: Step 6. Verify Row Counts & FK Integrity
    ReconciliationAudit --> ActiveSync: All Tests Pass -> Cloud Connected

    ActiveSync --> OfflineMode: Network Lost (Graceful Offline Degradation)
    ActiveSync --> SessionExpired: JWT Token Expired (401)
    SessionExpired --> ReauthPrompt: Prompt Founder Re-Authentication
    ReauthPrompt --> ActiveSync: Session Restored
    ReauthPrompt --> OfflineMode: Founder Dismisses (Safe Offline Queueing)

    ActiveSync --> LogoutModal: Founder Clicks "Sign Out"
    LogoutModal --> OfflineMode: Wipe Remote JWT, Retain Local Working Cache
```

---

### 2. The Seven-Step Account Linking Protocol

To prevent silent relational overwrites or accidental data association when connecting to cloud authentication, Yash OS enforces a mandatory 7-step linking sequence:

1. **Step 1: Automatic Pre-Linking Backup:**
   - Before any mutation, the browser exports a complete, uncompressed JSON dump of all local namespaces:
     `yash-os-prelink-backup-YYYY-MM-DD-HHmmss.json`.
   - Automatically triggered via browser download; blocks UI until file write completes.
2. **Step 2: Local Record Inventory Inspection:**
   - Scans IndexedDB and displays exact record counts to the founder:
     - _“Found 6 Projects, 14 Tasks, 8 Daily Closeouts, 12 Knowledge Items, 32 P3 Units.”_
3. **Step 3: Explicit Account Association Confirmation:**
   - Modal displays target email: _“Link these 72 records to account: `yash@example.com`?”_
   - Requires explicit confirmation button click. Unauthenticated data is never claimed silently.
4. **Step 4: Atomic Local Stamping in IndexedDB:**
   - Within a single IndexedDB transaction, every entity is updated with `user_id = auth.user.id`.
   - If interrupted, transaction rolls back cleanly; zero partially stamped records.
5. **Step 5: Topological Cloud Ingestion:**
   - Records are uploaded tier-by-tier in strict foreign-key dependency order (Profiles $\rightarrow$ Projects $\rightarrow$ Tasks $\rightarrow$ Reviews).
6. **Step 6: Reconciliation & Referential Audit:**
   - Remote database executes count queries and verifies that 100% of foreign keys resolve.
7. **Step 7: Final Cutover or Safe Rollback:**
   - If any tier fails, the client rolls back local `user_id` stamping using the pre-link snapshot, presents the error log, and returns safely to unlinked offline mode.

---

### 3. Multi-Account Browser Isolation

If a different user logs in on the same browser device:

- The client creates an isolated IndexedDB database per user ID: `yash-os-db-<user_id>`.
- Cached LocalStorage keys are cleared of private data upon logout, leaving only the application shell.
- Local storage encryption can be enabled using the user's password-derived key (PBKDF2) for zero-knowledge local storage.

---

### 4. Table-by-Table Security & RLS Matrix

Every table in the V0.1 schema enforces strict Row Level Security. Composite foreign keys enforce structural ownership boundaries.

| Table Name                             | Anonymous Access |       Authenticated Owner Access       | Service Role Access |               Composite FK Ownership Check               | Sensitive Columns     |
| :------------------------------------- | :--------------: | :------------------------------------: | :-----------------: | :------------------------------------------------------: | :-------------------- |
| **`core_profiles`**                    |      DENIED      |   SELECT, INSERT, UPDATE (Own `id`)    |        FULL         |                   N/A (Root Identity)                    | None                  |
| **`core_user_settings`**               |      DENIED      | SELECT, INSERT, UPDATE (Own `user_id`) |        FULL         |                    N/A (1:1 Profile)                     | None                  |
| **`core_projects`**                    |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | `budget`              |
| **`core_project_goals`**               |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                 `(project_id, user_id)`                  | None                  |
| **`core_milestones`**                  |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                 `(project_id, user_id)`                  | None                  |
| **`core_milestone_assessments`**       |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                `(milestone_id, user_id)`                 | `retrospective_notes` |
| **`core_project_documents`**           |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                 `(project_id, user_id)`                  | None                  |
| **`core_document_snapshots`**          |      DENIED      |       SELECT, INSERT (Immutable)       |        FULL         |                 `(document_id, user_id)`                 | None                  |
| **`core_daily_plans`**                 |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`core_tasks`**                       |      DENIED      |          ALL (Own `user_id`)           |        FULL         |      `(plan_id, user_id)`, `(project_id, user_id)`       | None                  |
| **`core_task_knowledge_links`**        |      DENIED      |          ALL (Own `user_id`)           |        FULL         |   `(task_id, user_id)`, `(knowledge_item_id, user_id)`   | None                  |
| **`core_knowledge_items`**             |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`core_knowledge_sources`**           |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`core_knowledge_relations`**         |      DENIED      |          ALL (Own `user_id`)           |        FULL         | `(source_item_id, user_id)`, `(target_item_id, user_id)` | None                  |
| **`core_day_records`**                 |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | `sleep_score`, `mood` |
| **`core_day_record_corrections`**      |      DENIED      |       SELECT, INSERT (Immutable)       |        FULL         |                `(day_record_id, user_id)`                | `audit_reason`        |
| **`core_period_reviews`**              |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`core_review_bottlenecks`**          |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(review_id, user_id)`                  | None                  |
| **`core_review_improvements`**         |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(review_id, user_id)`                  | None                  |
| **`core_forecast_snapshots`**          |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(review_id, user_id)`                  | None                  |
| **`core_report_shares`**               |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | `token_hash` (High)   |
| **`intelligence_foundations`**         |      DENIED      |    SELECT ONLY (All Authenticated)     |    FULL (Write)     |                 Shared System Reference                  | None                  |
| **`intelligence_domains`**             |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                    `(foundation_id)`                     | None                  |
| **`intelligence_subjects`**            |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(domain_id, user_id)`                  | None                  |
| **`intelligence_topics`**              |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                 `(subject_id, user_id)`                  | None                  |
| **`intelligence_learning_questions`**  |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(topic_id, user_id)`                   | None                  |
| **`intelligence_learning_sessions`**   |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`intelligence_knowledge_units`**     |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `(topic_id, user_id)`                   | None                  |
| **`intelligence_knowledge_revisions`** |      DENIED      |       SELECT, INSERT (Immutable)       |        FULL         |                    `(ku_id, user_id)`                    | None                  |
| **`intelligence_sources`**             |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`intelligence_evidence`**            |      DENIED      |          ALL (Own `user_id`)           |        FULL         |        `(ku_id, user_id)`, `(source_id, user_id)`        | None                  |
| **`intelligence_relationships`**       |      DENIED      |          ALL (Own `user_id`)           |        FULL         |   `(source_ku_id, user_id)`, `(target_ku_id, user_id)`   | None                  |
| **`intelligence_application_records`** |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`intelligence_capture_inbox`**       |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                  `UNIQUE (id, user_id)`                  | None                  |
| **`intelligence_learning_context`**    |      DENIED      |          ALL (Own `user_id`)           |        FULL         |                    `UNIQUE (user_id)`                    | None                  |
| **`intelligence_session_questions`**   |      DENIED      |          ALL (Own `user_id`)           |        FULL         |    `(session_id, user_id)`, `(question_id, user_id)`     | None                  |
| **`intelligence_session_kus`**         |      DENIED      |          ALL (Own `user_id`)           |        FULL         |       `(session_id, user_id)`, `(ku_id, user_id)`        | None                  |
| **`intelligence_session_sources`**     |      DENIED      |          ALL (Own `user_id`)           |        FULL         |     `(session_id, user_id)`, `(source_id, user_id)`      | None                  |
| **`intelligence_application_kus`**     |      DENIED      |          ALL (Own `user_id`)           |        FULL         |     `(application_id, user_id)`, `(ku_id, user_id)`      | None                  |

---

### 5. Secure Public Report Sharing Architecture

Public report sharing allows the founder to share a read-only progress summary with an advisor without exposing confidential financials or granting table-level SELECT permissions.

```sql
-- Secure RPC with Zero Direct Public Table Access
CREATE OR REPLACE FUNCTION public.get_shared_report(p_token_plaintext TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_share RECORD;
  v_review RECORD;
  v_result JSONB;
BEGIN
  -- Validate cryptographically hashed token
  SELECT * INTO v_share
  FROM public.core_report_shares
  WHERE token_hash = encode(sha256(p_token_plaintext::bytea), 'hex')
    AND is_active = true
    AND (expires_at IS NULL OR expires_at > NOW());

  IF v_share.id IS NULL THEN
    RAISE EXCEPTION 'Invalid or expired share token' USING ERRCODE = 'P0001';
  END IF;

  -- Fetch period review, strictly stripping confidential fields
  SELECT id, period_id, summary_markdown, score, created_at
  INTO v_review
  FROM public.core_period_reviews
  WHERE id = v_share.review_id;

  v_result := jsonb_build_object(
    'period_id', v_review.period_id,
    'summary', v_review.summary_markdown,
    'score', v_review.score,
    'generated_at', NOW()
  );

  RETURN v_result;
END;
$$;

-- Grant execution to anonymous and authenticated users
GRANT EXECUTE ON FUNCTION public.get_shared_report(TEXT) TO anon, authenticated;
REVOKE ALL ON TABLE public.core_report_shares FROM anon;
```

---

### 6. Automated SQL Security Test Suite

The following 6 verification tests must execute against `yash-os-validation-test` (`zkmazghktxystigyqgki`) before production signoff:

```sql
BEGIN;

-- Setup Test Identities
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(6);

-- Test 1: Founder reads own records
SELECT set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
SELECT is(
  (SELECT count(*)::int FROM public.core_projects WHERE user_id = '11111111-1111-1111-1111-111111111111'),
  (SELECT count(*)::int FROM public.core_projects),
  'Founder can read 100% of their own projects'
);

-- Test 2: Intruder cannot read founder records
SELECT set_config('request.jwt.claims', '{"sub": "99999999-9999-9999-9999-999999999999", "role": "authenticated"}', true);
SELECT is(
  (SELECT count(*)::int FROM public.core_projects),
  0,
  'Intruder reads exactly 0 projects belonging to founder'
);

-- Test 3: Intruder cannot insert record stamping founder user_id
SELECT throws_ok(
  $$ INSERT INTO public.core_projects (id, user_id, title) VALUES (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'Injected') $$,
  '42501',
  NULL,
  'RLS WITH CHECK blocks inserting records for another user'
);

-- Test 4: Intruder cannot link task to founder project (Composite FK Validation)
SELECT throws_ok(
  $$ INSERT INTO public.core_tasks (id, user_id, project_id, title)
     VALUES (gen_random_uuid(), '99999999-9999-9999-9999-999999999999', 'project-owned-by-founder-uuid', 'Hijack Task') $$,
  '23503',
  NULL,
  'Composite foreign key (project_id, user_id) blocks cross-user relational linking'
);

-- Test 5: Anonymous user gets 0 rows from private tables
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT is(
  (SELECT count(*)::int FROM public.core_knowledge_items),
  0,
  'Anonymous role has zero read access to private knowledge items'
);

-- Test 6: Shared report RPC resolves valid token without granting table SELECT
SELECT is(
  (SELECT (public.get_shared_report('valid-test-token'))->>'period_id'),
  '2026-W48',
  'Public share RPC safely returns curated summary'
);

SELECT * FROM finish();
ROLLBACK;
```

---

## Deliverable F: Local-to-Cloud Migration & Recovery Specification

### 1. Ingestion Order (Topological Dependency Tiers)

Cloud ingestion proceeds through **18 strict dependency tiers** to eliminate foreign key violations:

1. **Tier 1 (Root Identity):** `core_profiles`
2. **Tier 2 (Core Preferences):** `core_user_settings`
3. **Tier 3 (Shared References):** `intelligence_foundations` _(Pre-seeded)_
4. **Tier 4 (P1 Strategic Roots):** `core_projects`
5. **Tier 5 (P1 Goals & Phases):** `core_project_goals`, `core_milestones`
6. **Tier 6 (P1 Documentation & Audits):** `core_milestone_assessments`, `core_project_documents`
7. **Tier 7 (P1 Document History):** `core_document_snapshots`
8. **Tier 8 (Daily Operating Roots):** `core_daily_plans`
9. **Tier 9 (Execution Units):** `core_tasks`
10. **Tier 10 (Knowledge Catalog):** `core_knowledge_sources`, `core_knowledge_items`
11. **Tier 11 (Knowledge Graphs & Links):** `core_knowledge_relations`, `core_task_knowledge_links`
12. **Tier 12 (Reviews & Compounding):** `core_day_records`, `core_period_reviews`
13. **Tier 13 (Review Audits & Projections):** `core_day_record_corrections`, `core_review_bottlenecks`, `core_review_improvements`, `core_forecast_snapshots`, `core_report_shares`
14. **Tier 14 (P3 Categorical Hierarchy):** `intelligence_domains` $\rightarrow$ `intelligence_subjects` $\rightarrow$ `intelligence_topics`
15. **Tier 15 (P3 Inquiries & Catalogs):** `intelligence_learning_questions`, `intelligence_sources`
16. **Tier 16 (P3 Knowledge Units & Sessions):** `intelligence_learning_sessions`, `intelligence_knowledge_units`
17. **Tier 17 (P3 Evidence & Revisions):** `intelligence_knowledge_revisions`, `intelligence_evidence`, `intelligence_relationships`, `intelligence_application_records`, `intelligence_capture_inbox`, `intelligence_learning_context`
18. **Tier 18 (P3 Junction Associations):** `intelligence_session_questions`, `intelligence_session_kus`, `intelligence_session_sources`, `intelligence_application_kus`

---

### 2. Comprehensive Reconciliation Beyond Row Counts

A successful migration cannot rely on simple row count equality. The client-side migration runner executes a 4-point verification check:

1. **Point 1: Exact Record Count Parity:**
   $$\forall T \in \text{Tables}, \quad \text{Count}_{\text{local}}(T) = \text{Count}_{\text{remote}}(T)$$
2. **Point 2: Referential Integrity Check:**
   $$\forall R \in \text{Child Records}, \quad \text{Parent}(R) \in \text{Remote Database}$$
   Zero orphaned foreign keys or dangling task links.
3. **Point 3: Content Checksum Verification:**
   MD5 / SHA-256 hash of concatenated entity titles and content markdown matches between local JSON payload and remote database JSON export.
4. **Point 4: Ownership Invariant:**
   Zero rows in the cloud have `user_id IS NULL` (except `intelligence_foundations`) or a `user_id` differing from `auth.uid()`.

---

### 3. Rollback & Disaster Recovery Protocol

If migration aborts or encounters an unhandled exception:

1. **Immediate Remote Abort:** The migration runner issues a rollback or deletes the active user's records via:
   `DELETE FROM public.core_profiles WHERE id = auth.uid();` (Cascades to all 38 user tables).
2. **Local State Restoration:** If any local records were marked migrated, the local IndexedDB rolls back to the pre-link state using the memory snapshot.
3. **Local Continuity Guarantee:** The user remains fully functional in offline mode with zero data loss.
4. **Emergency Recovery:** The downloaded JSON backup (`yash-os-prelink-backup-*.json`) can be restored at any time via Settings $\rightarrow$ Data Management $\rightarrow$ Restore Local Backup.

---

## Deliverable G: Requirements Traceability Matrix

Every approved product capability is mapped directly to its architectural component, database entity, and verification mechanism:

| Requirement ID | Domain           | Requirement Description                | Database Entity / Architecture Component            | Verification Method                     |
| :------------- | :--------------- | :------------------------------------- | :-------------------------------------------------- | :-------------------------------------- |
| **CORE-001**   | OS Core          | Offline-First Instant Boot (0ms)       | Synchronous LocalStorage Boot Cache + IndexedDB     | Lighthouse Cold Boot & Test Suite       |
| **CORE-002**   | OS Core          | Single Founder Identity & Timezone     | `core_profiles`                                     | Unit Test `src/lib/os/store.test.tsx`   |
| **CORE-003**   | OS Core          | Work Hours & Day-Type Focus Targets    | `core_user_settings`                                | Settings UI Snapshot Inspection         |
| **P1-001**     | P1 Founder       | Strategic Initiatives & Tier Tracking  | `core_projects`                                     | Vitest Project Store Suite              |
| **P1-002**     | P1 Founder       | Sequenced Milestones & Audits          | `core_milestones`, `core_milestone_assessments`     | Milestone Assessment Retrospective Test |
| **P1-003**     | P1 Founder       | Project Specs & Markdown History       | `core_project_documents`, `core_document_snapshots` | Version Snapshot Diff Verification      |
| **PLAN-001**   | Plan             | Single Daily Plan per Calendar Day     | `core_daily_plans` (`UNIQUE (user_id, plan_date)`)  | DB Constraint Test                      |
| **EXEC-001**   | Execute          | Atomic Tasks & Duration Tracking       | `core_tasks`                                        | Task Timer Lifecycle Event Test         |
| **EXEC-002**   | Execute          | Stopwatch RAM Isolation (No tick sync) | React Memory State / Web Worker                     | Network Tab 0 Requests per Tick         |
| **KNOW-001**   | Global Knowledge | 8 Cognitive Types & 5 Authorities      | `core_knowledge_items` (Enums)                      | Migration Validation Test               |
| **KNOW-002**   | Global Knowledge | Source Literature Registry             | `core_knowledge_sources`                            | Literature Citing Test                  |
| **KNOW-003**   | Global Knowledge | Semantic Knowledge Graph Edges         | `core_knowledge_relations`                          | Graph Traversal Query Test              |
| **KNOW-004**   | Global Knowledge | Decoupled Decision Indexing            | `core_knowledge_items.source_uri` (`gkn://...`)     | Cross-Domain URI Reference Test         |
| **REV-001**    | Reviews          | Daily Closeouts & Sleep Tracking       | `core_day_records`                                  | Day Record Closeout Suite               |
| **REV-002**    | Reviews          | Post-Closeout Correction Audit Log     | `core_day_record_corrections`                       | Retrospective Edit Audit Test           |
| **REV-003**    | Reviews          | Multi-Period Review Syntheses          | `core_period_reviews`                               | Weekly Review Generation Test           |
| **REV-004**    | Reviews          | Token-Gated Public Report Sharing      | `core_report_shares` + RPC `get_shared_report`      | Anon Role RPC Call Test                 |
| **P3-001**     | P3 Intelligence  | Categorical Study Hierarchy            | `domains`, `subjects`, `topics`, `questions`        | P3 Domain Entity Store Test             |
| **P3-002**     | P3 Intelligence  | Study Sessions & Knowledge Units       | `sessions`, `knowledge_units`, `revisions`          | P3 Session Tracking Test                |
| **P3-003**     | P3 Intelligence  | Empirical Evidence & Grounding         | `intelligence_evidence`, `intelligence_sources`     | Evidence Association Test               |
| **P2-001**     | P2 Cashflow      | Quantitative Trading Infrastructure    | **Client-Side Local Storage Only** (P2 Deferred)    | Zero P2 Tables in Cloud DB              |
| **SEC-001**    | Security         | Multi-Tenant Cross-User Isolation      | Composite FKs `(parent_id, user_id)` + RLS          | SQL Security Test Suite (pgTAP)         |
| **SYNC-001**   | Distributed Sync | Atomic Local State + Outbox Commits    | IndexedDB ACID Transaction (`yash-os-db-v1`)        | Transaction Rollback Chaos Test         |
| **SYNC-002**   | Distributed Sync | Optimistic Concurrency Control (OCC)   | `server_revision` + Conditional RPC Updates         | Concurrent Mutation 409 Test            |
| **MIGR-001**   | Data Migration   | Non-Destructive Account Linking        | 7-Step Protocol + Pre-Link Backup Download          | Dry-Run Migration Runner Test           |

---

## Deliverable H: Open Decision Register

Only decisions that genuinely require user review and explicit input are recorded here. All technical design trade-offs have been resolved.

```
┌────┬────────────────────────────────────────────────────────┬──────────────────────────────────────────┬────────────────────────────┐
│ ID │ Decision Topic                                         │ Current Architecture Recommendation      │ User Action Needed?        │
├────┼────────────────────────────────────────────────────────┼──────────────────────────────────────────┼────────────────────────────┤
│ 1  │ **Priority 2 Cloud Persistence Timing**                │ Keep P2 strictly deferred in LocalStorage│ Confirm P2 remains local   │
│    │ Should P2 Cashflow/Trading tables be migrated in V0.2? │ until quantitative engine reaches V0.2.  │ for V0.1 release.          │
├────┼────────────────────────────────────────────────────────┼──────────────────────────────────────────┼────────────────────────────┤
│ 2  │ **Report Share Token Expiry Window**                   │ Default to 30 days expiration with       │ Choose preferred default   │
│    │ What should be the default lifetime of a shared link?  │ manual revocation button in UI.          │ (e.g. 7 days, 30 days, or  │
│    │                                                        │                                          │ permanent until revoked).  │
├────┼────────────────────────────────────────────────────────┼──────────────────────────────────────────┼────────────────────────────┤
│ 3  │ **Global Knowledge Tag Indexing Strategy**             │ Store tags as `TEXT[]` with GIN index    │ Approve `TEXT[]` array or  │
│    │ Relational junction table vs PostgreSQL native arrays? │ for simple single-founder performance.   │ request M:N tag entity.    │
└────┴────────────────────────────────────────────────────────┴──────────────────────────────────────────┴────────────────────────────┘
```

---

## Deliverable I: Implementation Roadmap

The transition from the current offline-only application to a fully synchronized, database-backed system is structured into **5 sequential phases**. Each phase has strict entry and exit criteria.

### Phase 1: Canonical Migration Creation & Isolated Staging Validation

- **Dependencies:** User approval of this document (ADR-006).
- **Actions:**
  1. Author canonical migration file: `supabase/migrations/20261129200000_yash_os_v0_1_canonical_schema.sql` (exactly 39 tables, composite FKs, RLS policies, OCC RPC function, and `get_shared_report` RPC).
  2. Apply migration to the isolated staging project `yash-os-validation-test` (`zkmazghktxystigyqgki`).
  3. Execute automated SQL security tests (`supabase/tests/security_tests.sql`).
- **Acceptance Criteria:** 39 tables created, 0 migration errors, 6/6 pgTAP security tests passing in staging. Production remains untouched.

### Phase 2: Supabase Client Integration & Auth Session Bridge

- **Dependencies:** Phase 1 complete.
- **Actions:**
  1. Implement `src/lib/supabase/client.ts` with environment variable checks (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
  2. Implement `useAuthSession` hook tracking login state, token expiry, and offline fallback.
  3. Wire Settings UI to display Cloud Connection status (Connected / Offline / Re-auth Required).
- **Acceptance Criteria:** Application builds cleanly (`npm run build`), all 256 existing unit tests pass, and auth session state accurately reflects token validity.

### Phase 3: Non-Destructive Account Linking & Local-to-Cloud Migration Runner

- **Dependencies:** Phase 2 complete.
- **Actions:**
  1. Implement pre-link backup generator (downloads `yash-os-prelink-backup-*.json`).
  2. Implement Account Linking Modal displaying record inventory.
  3. Implement topological ingestion worker pushing records in 18 tiers.
  4. Implement reconciliation audit comparing local vs cloud row counts and content checksums.
- **Acceptance Criteria:** Dry-run migration against `yash-os-validation-test` successfully links mock data with 100% parity and 0 dropped records.

### Phase 4: Unified IndexedDB Engine & Background Sync Worker

- **Dependencies:** Phase 3 complete.
- **Actions:**
  1. Implement `yash-os-db-v1` via Dexie/idb with atomic entity + outbox transaction commits.
  2. Implement background outbox sync worker with exponential backoff and jitter.
  3. Implement OCC 409 conflict detection and Conflict Inspector Modal.
  4. Implement timer tick isolation ensuring 0 per-second sync requests.
- **Acceptance Criteria:** Simulating offline edits and reconnecting pushes mutations cleanly; concurrent modifications trigger the Conflict Modal; active timer generates 0 network traffic.

### Phase 5: Production Deployment & Zero-Downtime Cutover

- **Dependencies:** Phases 1–4 verified in staging. Explicit founder confirmation.
- **Actions:**
  1. Apply canonical migration to `yash-os-production` (`igjfhecguvamieivzgze`).
  2. Seed `intelligence_foundations` reference rows (`human_understanding`, `reality_understanding`).
  3. Founder signs in through production UI, reviews local record inventory, and triggers live cloud linking.
  4. Verify production row counts, foreign key integrity, and RLS isolation.
- **Acceptance Criteria:** Founder's personal operating system is 100% synchronized with Supabase production; all 256 local tests pass; offline mode remains instant and durable.

---

> [!IMPORTANT]
> **READ-ONLY EXECUTION VERDICT:**  
> This concludes Phase 0.3. Zero source code files, zero database schemas, zero Supabase configurations, and zero Git branches have been modified. All architecture specifications are complete and awaiting your explicit approval to begin **Phase 1: Canonical Migration Creation & Isolated Staging Validation**.
