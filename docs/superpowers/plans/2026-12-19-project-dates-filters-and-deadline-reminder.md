# Project Dates, Deadline Reminder & Task Date Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do NOT commit without Trí's review.

**Goal:** Enforce default-today immutable project start dates (editable end date only), send a 1-week-before-end notification to project owners, add project start/end date filters and columns to the project list, add a task date range filter across all 4 task tabs in project detail, and display project start/end dates opposite the project detail breadcrumb.

**Architecture:**
- **Backend (`project-service` & `notification-service`):** Keep existing `startDate` / `dueDate` Prisma fields (PostgreSQL `start_date` / `due_date`). Default `startDate` to today (`Asia/Ho_Chi_Minh`) on create, remove `startDate` from `UpdateProjectDto` (rejected by global `forbidNonWhitelisted`), add `due_soon_notified_for_date` + date indexes on `projects`, add a `setInterval`-based `ProjectDeadlineReminderWorker` that atomically claims and enqueues `PROJECT_DUE_SOON` into `notification_outbox` for owners whose active/on-hold projects end within 7 days, register `PROJECT_DUE_SOON` in `notification-service`, and extend `GET /api/projects` and `GET /api/projects/:projectId/tasks` query DTOs/builders with timezone-aware date range filters.
- **Frontend (`frontend/web`):** Update `CreateProjectDialog` / `ProjectSettingsDialog` (read-only start date, editable end date), add `PROJECT_DUE_SOON` to notification enum/category/registry, add start/end date filters and columns to `ProjectsScreen`, wire URL-synced `dateFrom`/`dateTo` task filters into `ProjectDetailToolbar` (filtering Board, Backlog/List, Schedule/Calendar, Gantt, and Overview), display the project date range opposite the breadcrumb in `ProjectDetailToolbar`, and mirror the static header/filter updates in `project-preview.tsx`.

**Tech Stack:** NestJS, Prisma 6, PostgreSQL, Kafka, Node `node:test`, Next.js 16, React 19, TanStack Query, Tailwind CSS, `react-day-picker` (`CustomDatePicker`).

---

## Global Constraints

- **Field naming:** API and Prisma models use `startDate` and `dueDate` (never rename to `endDate` in wire contracts); UI labels use `Start Date` and `End Date`.
- **Timezone:** Project and task date-only boundaries use `PROJECT_DATE_TIME_ZONE = "Asia/Ho_Chi_Minh"` (UTC+07:00) on backend and `dd/MM/yyyy` display format on frontend.
- **Immutability on update:** `PATCH /api/projects/:projectId` must reject `startDate` (HTTP 400 via `forbidNonWhitelisted`) and allow updating `dueDate` (including clearing to `null` or setting on legacy projects where `startDate` is `null`).
- **Notification deduplication:** At most one `PROJECT_DUE_SOON` notification per `(projectId, dueDate)` for `ownerId`; re-arms automatically if `dueDate` is updated to a different date.
- **No unrequested commits or refactors:** Preserve existing outer frames/borders and unrelated dirty files in working tree (`MEETING_SCREENSHARE_RECORDING_REALTIME_PLAN.md`, `llm.client.ts`, `stream.ts`, `kafka-outbox-and-realtime.md`).

---

## Blast Radius & Existing Risks

### Callers & Dependents
- **Backend `project-service`:**
  - `POST /api/projects` -> `ProjectController.create` -> `ProjectMutationService.create` -> `CreateProjectDto`
  - `PATCH /api/projects/:projectId` -> `ProjectController.update` -> `ProjectMutationService.update` -> `UpdateProjectDto`
  - `GET /api/projects` -> `ProjectController.findAll` -> `ProjectQueryService.findAll` -> `ProjectListQueryDto`
  - `GET /api/projects/:projectId/tasks` -> `TaskController.findAll` -> `TaskQueryService.findAll` -> `buildProjectTaskWhere` -> `GetProjectTasksQueryDto`
  - `NotificationOutboxService` -> `HttpNotificationAdapter` -> Kafka `notification-topic` (`KAFKA_EVENTS.NOTIFICATION`)
- **Backend `notification-service`:**
  - `SpaceNotificationEvent` (`@EventPattern('notification-topic')`) -> `isSupportedNotification` -> `SpaceInvitationNotificationHandler` -> `NotificationService.createNotification` -> `NotificationMutationService` + `NotificationDeliveryService`
  - `NotificationQueryService` / `notification-query.filters.ts` -> `CATEGORY_TYPES.PROJECT`
  - Prisma `enum NotificationType` in `backend/notification-service/prisma/schema.prisma`
- **Frontend `frontend/web`:**
  - `features/project/api/project.api.ts` (`CreateProjectPayload`, `UpdateProjectPayload`, `ProjectListQuery`, `getProjects`)
  - `features/project/project-settings-actions.ts` (`ProjectSettingsInput`, `saveProjectSettings`)
  - `features/project/components/dialogs/create-project-dialog.tsx` & `project-settings-dialog.tsx`
  - `features/project/screens/projects-screen.tsx` & `screens/project-detail-screen.tsx`
  - `features/project/components/layout/project-detail-toolbar.tsx`
  - `features/project/project-task-view.ts`, `utils/project-navigation.ts`, `hooks/use-project-task-filters.ts`
  - `features/project/components/views/{board-view,list-view,calendar-view,gantt-view,summary-view}.tsx` (all consume `filteredTasks` from `project-detail-screen.tsx`)
  - `features/notification/{types/notification.types.ts,utils/notification-category.utils.ts,components/renderers/context-notification-renderer.tsx}` & `components/common/notification-dropdown.tsx`
  - `features/landing/components/preview/project-preview.tsx` (static mockup tested by `landing-preview.spec.cjs`)

### Pre-existing Issues in Touched Paths
1. **`ProjectSettingsDialog` stale local state on Project Detail (`project-detail-screen.tsx:621-642`):** Rendered without a React `key` (unlike `projects-screen.tsx:413`), so local `useState(project.dueDate?.slice(0, 10) || "")` does not refresh after an update when reopened. **Fix in Task 6** by keying `ProjectSettingsDialog` on `${project.id}-${project.version ?? project.updatedAt ?? ""}`.
2. **`ProjectMutationService.update` date validation asymmetry (`project-mutation.service.ts:136-146`):** Previously allowed clearing `startDate` while keeping `dueDate`. Removing `startDate` from `UpdateProjectDto` eliminates this mutation path; we must still allow updating `dueDate` on legacy projects whose `startDate` is already `null`.
3. **`Project.updatedAt` not bumped on `PATCH` (`project-mutation.service.ts:156-159`):** `schema.prisma` has no `@updatedAt` on `Project.updatedAt` and `update()` does not pass `updatedAt: new Date()`. **Fix in Task 1** by setting `updatedAt: new Date()` on `PATCH` so updated projects sort correctly and key invalidation works.
4. **No `startDate`/`dueDate` indexes on `projects` (`schema.prisma:50-51`):** Deadline worker scans and project date filters would sequentially scan `projects`. **Fix in Task 2** by adding `idx_projects_deadline_reminder`, `idx_projects_start_date`, and `idx_projects_due_date`.
5. **`ContextNotificationModal` assumes `senderName` (`context-notification-renderer.tsx`):** System-generated notifications like `PROJECT_DUE_SOON` have `senderId = null`. **Verify and handle cleanly in Task 5** so the modal renders without displaying `"A workspace member"` and still shows the `"Open project"` CTA button.
6. **`ProjectSettingsDialog` vs `CreateProjectDialog` label mismatch:** Create used `"End Date"`, Settings used `"Due Date"`. Standardize UI labels to `"Start Date"` / `"End Date"`.

### Regression Checklist
- `backend/project-service`: `npm run prisma:validate`, `npm run test:typecheck`, `npm run lint:check`, `npm run test:unit`, `npm run build`
- `backend/notification-service`: `npm run test:typecheck`, `npm run lint:check`, `npm run test:unit`, `npm run build`
- `frontend/web`: `npm run typecheck`, `npm run lint:check`, `npm run test:unit`, `npm run build` (including `landing-preview.spec.cjs` and notification/project specs)

---

## Review Focus

1. **Legacy projects with `startDate = null`:** Updating `dueDate` (or `name`/`status`) on a legacy project with no `startDate` must succeed without throwing `startDateRequiredForEndDate`.
2. **Inverted date filter ranges (`from > to`):** Both `GET /api/projects` and `GET /api/projects/:projectId/tasks` must return `400 BadRequestException` (and frontend date pickers cross-constrain `min`/`max`).
3. **Completed or archived projects nearing `dueDate`:** `ProjectDeadlineReminderWorker` must NOT notify owners of `COMPLETED` or `ARCHIVED` (or `archived: true`) projects, nor projects whose `dueDate` is already in the past (`< today`).
4. **Due date rescheduled after reminder sent:** If `PROJECT_DUE_SOON` was sent for `2026-12-24` and the owner extends `dueDate` to `2027-01-15`, the worker must re-arm and notify again when `2027-01-15` enters the 7-day window.
5. **Task date filter with partial dates & URL reload:** Tasks with only `startDate` or only `dueDate` must match `[dateFrom, dateTo]` when their single date falls inside the range; unscheduled tasks (both null) are excluded; reloading the page preserves `dateFrom`/`dateTo` in URL across all 4 tabs (`board`, `list`, `calendar`, `gantt`).

---

## Tasks

### Task 1: Backend — Default `startDate` to Today on Create & Lock `startDate` on Update

**Files:**
- Modify: `backend/project-service/src/modules/project/project.constants.ts`
- Modify: `backend/project-service/src/modules/project/dto/update-project.dto.ts`
- Modify: `backend/project-service/src/modules/project/project-mutation.service.ts:35-172,233-265`
- Create: `backend/project-service/src/modules/project/project-mutation.service.spec.ts`

**Interfaces:**
- Consumes: `CreateProjectDto`, `UpdateProjectDto`, `PROJECT_DATE_TIME_ZONE`
- Produces:
  - `toHoChiMinhDateStart(date: Date): Date` (UTC date corresponding to `YYYY-MM-DDT00:00:00.000Z` for today in `Asia/Ho_Chi_Minh`)
  - `UpdateProjectDto` without `startDate` property
  - `ProjectMutationService.create` defaulting missing/null `startDate` to today
  - `ProjectMutationService.update` preserving `current.startDate`, validating `dueDate >= current.startDate` when both exist, and setting `updatedAt: now`

- [ ] **Step 1: Write failing unit tests in `backend/project-service/src/modules/project/project-mutation.service.spec.ts`**
  Cover:
  - `create()` defaults `startDate` to today (in `Asia/Ho_Chi_Minh`) when `dto.startDate` is omitted or `null`, even when `dto.dueDate` is provided.
  - `create()` rejects `startDate` in the past (`BadRequestException`) and `dueDate < startDate` (`ConflictException`).
  - `update()` allows updating `dueDate` (to a valid date `>= current.startDate` or `null`), updates `updatedAt`, and allows updating `dueDate` on a legacy project where `current.startDate` is `null`.
  - `update()` rejects `dueDate < current.startDate` (`ConflictException`).
  - `UpdateProjectDto` validation via `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` rejects payload containing `startDate`.

- [ ] **Step 2: Run unit test to verify failure**
  Run: `cd backend/project-service; node ../../tests/run-tests.mjs --match project-mutation.service.spec`
  Expected: FAIL

- [ ] **Step 3: Implement create default and update lock**
  - In `update-project.dto.ts`: remove `startDate` field.
  - In `project-mutation.service.ts`:
    - Add helper `getTodayStartDate(now: Date): Date` formatting `now` in `PROJECT_DATE_TIME_ZONE` (`en-CA` -> `YYYY-MM-DD`) and returning `new Date(`${dateKey}T00:00:00.000Z`)`.
    - In `create()`: `const startDate = this.toDate(dto.startDate) ?? this.getTodayStartDate(now);`.
    - In `update()`: remove `dto.startDate` assignment, validate `this.validateDateRange(current.startDate, dueDate)`, set `data.updatedAt = new Date()`.

- [ ] **Step 4: Run unit test and typecheck to verify pass**
  Run: `cd backend/project-service; node ../../tests/run-tests.mjs --match project-mutation.service.spec; npm run test:typecheck`
  Expected: PASS

---

### Task 2: Backend — DB Migration & `ProjectDeadlineReminderWorker` (1-Week Due-Soon Owner Notification)

**Files:**
- Create: `backend/project-service/database/migrations/V29__add_project_date_indexes_and_deadline_reminder.sql`
- Create: `backend/project-service/prisma/migrations/20261219000100_project_date_indexes_and_deadline_reminder/migration.sql`
- Modify: `backend/project-service/prisma/schema.prisma:26-53`
- Modify: `backend/project-service/src/common/constants/kafka.constants.ts:7-19`
- Modify: `backend/project-service/src/common/config/runtime-config.service.ts` (add `projectDeadlineReminderIntervalMs`, default `900000`)
- Modify: `backend/project-service/src/modules/project/project.constants.ts` (add `PROJECT_DUE_SOON_WINDOW_DAYS = 7`)
- Create: `backend/project-service/src/modules/project/project-deadline-reminder.worker.ts`
- Modify: `backend/project-service/src/modules/project/project.module.ts` (register `ProjectDeadlineReminderWorker`)
- Create: `backend/project-service/src/modules/project/project-deadline-reminder.worker.spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `NotificationOutboxService.enqueueNotification`, `projectNotificationIdentity`, `KAFKA_EVENTS.NOTIFICATION.PROJECT_DUE_SOON`
- Produces:
  - Prisma field `Project.dueSoonNotifiedForDate DateTime? @map("due_soon_notified_for_date")`
  - Kafka event constant `KAFKA_EVENTS.NOTIFICATION.PROJECT_DUE_SOON = "PROJECT_DUE_SOON"`
  - `ProjectDeadlineReminderWorker.processDueSoonProjects(now?: Date): Promise<number>`

- [ ] **Step 1: Add migration SQL and update `schema.prisma`**
  - Add column `due_soon_notified_for_date TIMESTAMPTZ` to `projects`.
  - Add indexes:
    - `idx_projects_start_date ON projects (start_date)`
    - `idx_projects_due_date ON projects (due_date)`
    - `idx_projects_deadline_reminder ON projects (archived, status, due_date)`
  - Update `model Project` in `prisma/schema.prisma` and run `npx prisma validate` & `npx prisma generate`.

- [ ] **Step 2: Write failing unit tests in `project-deadline-reminder.worker.spec.ts`**
  Cover:
  - Active/on-hold project with `dueDate` in 7 days (or 1–7 days, or today) -> atomically marks `dueSoonNotifiedForDate = project.dueDate` and enqueues `PROJECT_DUE_SOON` to `project.ownerId` with `link: /projects/${project.id}` and `metadata: { ...projectNotificationIdentity(project), dueDate, daysRemaining }`.
  - Project with `dueDate` > 7 days away or `< today` -> NOT notified.
  - `COMPLETED` or `ARCHIVED` project -> NOT notified.
  - Already notified for same `dueDate` (`updateMany` returns `count: 0`) -> does NOT enqueue duplicate notification.
  - Project whose `dueDate` changed after previous notification (`dueSoonNotifiedForDate !== project.dueDate`) -> re-notifies once for the new `dueDate`.

- [ ] **Step 3: Run unit test to verify failure**
  Run: `cd backend/project-service; node ../../tests/run-tests.mjs --match project-deadline-reminder.worker.spec`
  Expected: FAIL

- [ ] **Step 4: Implement `ProjectDeadlineReminderWorker` and wire in `ProjectModule`**
  - Implement `OnModuleInit` / `OnModuleDestroy` with `setInterval(...).unref()` + `isRunning` guard (mirroring `ProjectAccessSyncWorker`).
  - Query candidate projects where `archived: false`, `status: { in: [ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD] }`, `dueDate: { gte: todayStart, lte: windowEnd }`.
  - For each candidate whose `dueSoonNotifiedForDate?.getTime() !== project.dueDate.getTime()`, run a `$transaction` with `tx.project.updateMany({ where: { id: project.id, dueDate: project.dueDate, OR: [{ dueSoonNotifiedForDate: null }, { dueSoonNotifiedForDate: { not: project.dueDate } }] }, data: { dueSoonNotifiedForDate: project.dueDate } })`; only if `count === 1`, call `this.outbox.enqueueNotification(..., tx)`.

- [ ] **Step 5: Run tests and prisma validation**
  Run: `cd backend/project-service; npm run prisma:validate; node ../../tests/run-tests.mjs --match project-deadline-reminder.worker.spec`
  Expected: PASS

---

### Task 3: Backend — Support `PROJECT_DUE_SOON` in `notification-service`

**Files:**
- Modify: `backend/notification-service/prisma/schema.prisma:10-43`
- Create: `backend/notification-service/prisma/migrations/20261219000100_project_due_soon_notification/migration.sql`
- Modify: `backend/notification-service/src/common/constants/kafka.constants.ts:7-39`
- Modify: `backend/notification-service/src/modules/notification/events/space-notification.event.ts:89-120`
- Modify: `backend/notification-service/src/modules/notification/types/notification.types.ts:16-27`
- Modify: `backend/notification-service/src/modules/notification/events/project-document-notification.spec.ts` (or create `project-due-soon-notification.spec.ts`)

**Interfaces:**
- Consumes: Kafka `notification-topic` event with `type: "PROJECT_DUE_SOON"`, `recipientId`, `title`, `content`, `link`, `metadata`, `senderId: null | undefined`
- Produces: Persisted `Notification` row with `type = NotificationType.PROJECT_DUE_SOON`, included in `CATEGORY_TYPES.PROJECT`, delivered over socket + web push.

- [ ] **Step 1: Write failing unit test in `backend/notification-service/src/modules/notification/events/project-due-soon-notification.spec.ts`**
  Cover:
  - `SpaceNotificationEvent.handleNotification` accepts `PROJECT_DUE_SOON` payload without `senderId` and delegates to `SpaceInvitationNotificationHandler`.
  - `CATEGORY_TYPES.PROJECT` includes `NotificationType.PROJECT_DUE_SOON`.

- [ ] **Step 2: Run unit test to verify failure**
  Run: `cd backend/notification-service; node ../../tests/run-tests.mjs --match project-due-soon-notification.spec`
  Expected: FAIL

- [ ] **Step 3: Add `PROJECT_DUE_SOON` enum value, migration, Kafka constant, event guard, and category mapping**
  - Migration SQL: `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROJECT_DUE_SOON';`
  - Update `schema.prisma`, `kafka.constants.ts`, `space-notification.event.ts`, `notification.types.ts`, and run `npx prisma generate`.

- [ ] **Step 4: Run unit tests and typecheck**
  Run: `cd backend/notification-service; npm run test:unit; npm run test:typecheck`
  Expected: PASS

---

### Task 4: Backend — Date Range Filters on Project List & Task List APIs

**Files:**
- Create: `backend/project-service/src/common/utils/date-filter.util.ts`
- Modify: `backend/project-service/src/modules/project/dto/project-list-query.dto.ts`
- Modify: `backend/project-service/src/modules/project/project-query.service.ts:19-70`
- Modify: `backend/project-service/src/modules/task/dto/get-project-tasks-query.dto.ts`
- Modify: `backend/project-service/src/modules/task/task-query.ts:43-78`
- Create: `backend/project-service/src/modules/project/project-query.service.spec.ts`
- Create: `backend/project-service/src/modules/task/task-query.spec.ts`

**Interfaces:**
- Produces:
  - `parseDateRangeBounds(from?: string, to?: string, label?: string): { gte?: Date; lte?: Date }` (converts `YYYY-MM-DD` to start/end of day in `Asia/Ho_Chi_Minh`, throws `BadRequestException` if `from > to`)
  - `GET /api/projects` query params: `startDateFrom?`, `startDateTo?`, `dueDateFrom?`, `dueDateTo?`
  - `GET /api/projects/:projectId/tasks` query params: `dateFrom?`, `dateTo?` (overlap filter on `startDate` / `dueDate`)

- [ ] **Step 1: Write failing unit tests in `project-query.service.spec.ts` and `task-query.spec.ts`**
  Cover:
  - `ProjectQueryService.findAll`: applies `startDate: { gte, lte }` and `dueDate: { gte, lte }` filters independently and combined; throws `400` when `startDateFrom > startDateTo` or `dueDateFrom > dueDateTo`.
  - `buildProjectTaskWhere`:
    - Only `dateFrom`: matches tasks with `dueDate >= from` OR (`dueDate: null` and `startDate >= from`).
    - Only `dateTo`: matches tasks with `startDate <= to` OR (`startDate: null` and `dueDate <= to`).
    - Both `dateFrom` and `dateTo`: matches overlapping tasks (both dates, only `startDate`, only `dueDate`), excludes tasks with both dates `null`, throws `400` when `dateFrom > dateTo`.

- [ ] **Step 2: Run unit tests to verify failure**
  Run: `cd backend/project-service; node ../../tests/run-tests.mjs --match "project-query.service.spec|task-query.spec"`
  Expected: FAIL

- [ ] **Step 3: Implement `date-filter.util.ts`, DTOs, `ProjectQueryService.findAll`, and `buildProjectTaskWhere`**
  - Add `@IsOptional() @IsDateString()` fields to `ProjectListQueryDto` and `GetProjectTasksQueryDto`.
  - Wire `parseDateRangeBounds` into `ProjectQueryService.findAll` and `buildProjectTaskWhere`.

- [ ] **Step 4: Run full `project-service` verification**
  Run: `cd backend/project-service; npm run test:unit; npm run test:typecheck; npm run lint:check`
  Expected: PASS

---

### Task 5: Frontend — Support `PROJECT_DUE_SOON` Notification Type & Renderer

**Files:**
- Modify: `frontend/web/features/notification/types/notification.types.ts:15-30`
- Modify: `frontend/web/features/notification/utils/notification-category.utils.ts:19-30`
- Modify: `frontend/web/features/notification/components/renderers/context-notification-renderer.tsx`
- Modify: `frontend/web/components/common/notification-dropdown.tsx:122-185`
- Modify: `frontend/web/features/notification/components/renderers/context-notification-renderer.spec.tsx`

**Interfaces:**
- Consumes: Backend `PROJECT_DUE_SOON` notification payload (`metadata.projectId`, `metadata.projectName`, `link`, `senderId: null`)
- Produces: Registered list + modal renderer for `NotificationType.PROJECT_DUE_SOON` under `"PROJECT"` category with `"Open project"` CTA button and clean system-sender display (no `"A workspace member"` fallback when `senderId` is absent).

- [ ] **Step 1: Add failing test case in `context-notification-renderer.spec.tsx`**
  - Verify `PROJECT_DUE_SOON` notification renders title/content, `"Open project"` link to `/projects/<projectId>`, and does not display `"A workspace member"` when `senderId`/`senderName` are absent.

- [ ] **Step 2: Run test to verify failure**
  Run: `cd frontend/web; npm run test:unit -- --match context-notification-renderer.spec`
  Expected: FAIL

- [ ] **Step 3: Update enum, `PROJECT_TYPES`, `ContextNotificationModal`, and `notification-dropdown.tsx` registry**

- [ ] **Step 4: Run notification unit tests**
  Run: `cd frontend/web; npm run test:unit -- --match notification`
  Expected: PASS

---

### Task 6: Frontend — Lock `startDate` on Project Settings & Default Today on Create

**Files:**
- Modify: `frontend/web/features/project/api/project.api.ts:77-85` (remove `startDate` from `UpdateProjectPayload`)
- Modify: `frontend/web/features/project/project-settings-actions.ts:5-13` (remove `startDate` from `ProjectSettingsInput`)
- Modify: `frontend/web/features/project/components/dialogs/create-project-dialog.tsx:50-85,155-211`
- Modify: `frontend/web/features/project/components/dialogs/project-settings-dialog.tsx:79-166`
- Modify: `frontend/web/features/project/screens/project-detail-screen.tsx:621-642` (add `key` to `ProjectSettingsDialog`)

**Interfaces:**
- Consumes: `PATCH /api/projects/:id` (accepts `dueDate`, rejects `startDate`), `POST /api/projects` (defaults `startDate` to today)
- Produces:
  - `CreateProjectDialog`: `startDate` defaults to today (`getTodayDateValue()`), non-clearable (`allowClear={false}`) so every new project starts today or later, labeled `"Start Date"` & `"End Date (Optional)"`.
  - `ProjectSettingsDialog`: `"Start Date"` rendered read-only/disabled (never sent in `PATCH` payload); `"End Date"` editable (`min={startDate || undefined}`, `allowClear`, enabled even if legacy `startDate` is empty).

- [ ] **Step 1: Update `UpdateProjectPayload` and `ProjectSettingsInput` to omit `startDate`**
- [ ] **Step 2: Update `CreateProjectDialog` and `ProjectSettingsDialog` UI & validation**
  - In `ProjectSettingsDialog`, validate `dueDate` against `project.startDate` only when `project.startDate` exists, and submit `{ name, color, icon, description, status, dueDate: dueDate || null }`.
  - In `project-detail-screen.tsx`, pass `key={`${project.id}-${project.version ?? project.updatedAt ?? ""}`}` to `<ProjectSettingsDialog>`.
- [ ] **Step 3: Run typecheck**
  Run: `cd frontend/web; npm run typecheck`
  Expected: PASS (0 errors)

---

### Task 7: Frontend — Project List Date Filters & Start/End Date Columns

**Files:**
- Modify: `frontend/web/features/project/api/project.api.ts:87-93,226-248` (`ProjectListQuery` & `getProjects`)
- Modify: `frontend/web/features/project/screens/projects-screen.tsx:50-115,186-380`
- Modify: `frontend/web/features/project/utils/project-date.utils.ts` (add `formatProjectDate(value?: string | null): string` returning `dd/MM/yyyy` or `"—"` and `isProjectDueSoon(dueDate, status, archived): boolean`)

**Interfaces:**
- Consumes: `GET /api/projects` with `startDateFrom`, `startDateTo`, `dueDateFrom`, `dueDateTo`
- Produces:
  - Filter bar in `ProjectsScreen` with Start Date (`From` / `To`) and End Date (`From` / `To`) `CustomDatePicker` controls + Reset button when any date filter is active.
  - Table columns: `Name`, `Owner`, `Start Date`, `End Date`, `Status`, `Progress`, `Actions` with adjusted `<colgroup>` and `min-w-[960px]`.

- [ ] **Step 1: Extend `ProjectListQuery` and `getProjects` in `project.api.ts`**
- [ ] **Step 2: Add `formatProjectDate` and `isProjectDueSoon` helpers in `project-date.utils.ts`**
- [ ] **Step 3: Add date filter controls and `Start Date` / `End Date` columns to `projects-screen.tsx`**
  - Cross-constrain `min`/`max` between From/To pickers for both Start Date and End Date.
  - Reset `currentPage` to `1` whenever any date filter changes; update empty-state copy when filters are active.
- [ ] **Step 4: Run typecheck & lint**
  Run: `cd frontend/web; npm run typecheck; npm run lint:check`
  Expected: PASS

---

### Task 8: Frontend — Project Detail Breadcrumb Date Display & Task Date Filter (All 4 Tabs) + Landing Preview

**Files:**
- Modify: `frontend/web/features/project/project-task-view.ts` (`ProjectTaskFilters`, `ProjectTaskQuery`, `buildProjectTaskQuery`, `filterProjectTasks`)
- Modify: `frontend/web/features/project/utils/project-navigation.ts` (`PROJECT_DETAIL_QUERY`, `parseProjectTaskFilters`, `projectTaskFilterQuery`, `canonicalizeProjectQuery`)
- Modify: `frontend/web/features/project/hooks/use-project-task-filters.ts` (`dateFrom`, `dateTo`, `setDateFrom`, `setDateTo`, `isActive`, `clear`)
- Modify: `frontend/web/features/project/components/layout/project-detail-toolbar.tsx:130-310`
- Modify: `frontend/web/features/project/screens/project-detail-screen.tsx` (pass `dateFrom`, `dateTo`, `onDateFromChange`, `onDateToChange` to `ProjectDetailToolbar`)
- Modify: `frontend/web/features/landing/components/preview/project-preview.tsx:159-201`
- Create: `frontend/web/features/project/project-task-view.spec.ts`

**Interfaces:**
- Consumes: `GET /api/projects/:projectId/tasks` with `dateFrom`, `dateTo`; `formatProjectDate`, `isProjectDueSoon` from Task 7.
- Produces:
  - Breadcrumb row in `ProjectDetailToolbar`: left side `<Menu>` + `<Breadcrumb>`, right side (`justify-between`) compact project schedule badge showing `Start Date – End Date` (visible on all Project Detail tabs, with subtle due-soon/overdue accent when applicable).
  - Task date range filter (`From` / `To` `CustomDatePicker`s) in `ProjectDetailToolbar` filter bar, URL-synced (`dateFrom`, `dateTo`), included in `isActive` and `Reset filters`, filtering tasks across all 4 task tabs (`board`, `list`, `calendar`, `gantt`) and `overview`.
  - Updated static `project-preview.tsx` reflecting the breadcrumb date display and toolbar date filter.

- [ ] **Step 1: Write failing unit tests in `frontend/web/features/project/project-task-view.spec.ts`**
  Cover:
  - `buildProjectTaskQuery` includes `dateFrom` and `dateTo` when set and omits when empty.
  - `filterProjectTasks` matches overlapping tasks (both dates, only `startDate`, only `dueDate`) and excludes unscheduled tasks.
  - `parseProjectTaskFilters` / `projectTaskFilterQuery` round-trips `dateFrom` and `dateTo`.

- [ ] **Step 2: Run unit test to verify failure**
  Run: `cd frontend/web; npm run test:unit -- --match project-task-view.spec`
  Expected: FAIL

- [ ] **Step 3: Wire `dateFrom`/`dateTo` through `project-task-view.ts`, `project-navigation.ts`, `use-project-task-filters.ts`, `project-detail-screen.tsx`, and `project-detail-toolbar.tsx`**
- [ ] **Step 4: Add project start/end date display on the right side of the breadcrumb row in `project-detail-toolbar.tsx`**
- [ ] **Step 5: Update static preview in `frontend/web/features/landing/components/preview/project-preview.tsx`**
- [ ] **Step 6: Run full frontend & backend verification suite**
  Run:
  - `cd backend/project-service; npm run prisma:validate; npm run test:typecheck; npm run lint:check; npm run test:unit; npm run build`
  - `cd backend/notification-service; npm run test:typecheck; npm run lint:check; npm run test:unit; npm run build`
  - `cd frontend/web; npm run typecheck; npm run lint:check; npm run test:unit; npm run build`
  Expected: All PASS.
