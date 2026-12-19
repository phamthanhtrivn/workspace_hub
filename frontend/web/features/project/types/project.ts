// ─── Enums ────────────────────────────────────────────────────────────────────

export enum ProjectStatus {
  ACTIVE = "ACTIVE",
  ON_HOLD = "ON_HOLD",
  COMPLETED = "COMPLETED",
  ARCHIVED = "ARCHIVED",
}

export enum ProjectRole {
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

export enum TaskStatus {
  TODO = "TODO",
  IN_PROGRESS = "IN_PROGRESS",
  IN_REVIEW = "IN_REVIEW",
  DONE = "DONE",
  CANCELLED = "CANCELLED",
}

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return status === TaskStatus.DONE || status === TaskStatus.CANCELLED;
}

export enum TaskPriority {
  LOW = "LOW",
  MEDIUM = "MEDIUM",
  HIGH = "HIGH",
  URGENT = "URGENT",
}

export enum SessionType {
  FOCUS = "FOCUS",
  SHORT_BREAK = "SHORT_BREAK",
  LONG_BREAK = "LONG_BREAK",
}

export enum SessionStatus {
  COMPLETED = "COMPLETED",
  STOPPED = "STOPPED",
  CANCELED = "CANCELED",
}

// ─── Interfaces ───────────────────────────────────────────────────────────────

export interface ProjectSetting {
  id: string;
  projectId: string;
  allowMemberCreateTask: boolean;
  allowMemberEditOthersTask: boolean;
  allowMemberEditOwnTask: boolean;
  allowMemberInvite: boolean;
}

export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string;
  role: ProjectRole;
  canCreateTask: boolean;
  canEditOwnTask: boolean;
  canEditOthersTask: boolean;
  canManageMembers: boolean;
  canManageLabels: boolean;
  canEditDocuments: boolean;
  joinedAt: string;
}

export type ProjectMemberPermissions = Pick<
  ProjectMember,
  | "canCreateTask"
  | "canEditOwnTask"
  | "canEditOthersTask"
  | "canManageMembers"
  | "canManageLabels"
  | "canEditDocuments"
>;

export interface TaskLabel {
  id: string;
  projectId: string;
  name: string;
  color: string;
}

export interface TaskDependency {
  id: string;
  projectId: string;
  predecessorTaskId: string;
  successorTaskId: string;
  dependencyType: string;
  createdBy: string;
  createdAt: string;
}

export interface TaskChecklist {
  id: string;
  taskId: string;
  title: string;
  completed: boolean;
  completedBy?: string;
  createdAt: string;
  rank: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string | null;
  content: string;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskActivity {
  id: string;
  taskId: string;
  actorId?: string | null;
  actorName?: string;
  field: string;
  oldValue?: string | null;
  newValue?: string | null;
  createdAt: string;
}

export enum TaskDocumentAttachmentSource {
  DEVICE_UPLOAD = "DEVICE_UPLOAD",
  MY_FILES = "MY_FILES",
  PROJECT_DOCUMENT = "PROJECT_DOCUMENT",
}

export interface TaskDocumentAttachment {
  id: string;
  taskId: string;
  projectId: string;
  documentItemId: string;
  source: TaskDocumentAttachmentSource;
  name: string;
  mimeType: string | null;
  sizeBytes: number;
  attachedBy: string;
  createdAt: string;
}

export interface TaskAssignee {
  id: string;
  taskId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string;
  assignedAt: string;
}

export interface TimeTracking {
  id: string;
  taskId: string;
  userId: string;
  startedAt: string;
  endedAt: string;
}

export interface PomodoroSession {
  id: string;
  taskId?: string;
  userId: string;
  sessionType: SessionType;
  status: SessionStatus;
  startedAt: string;
  endedAt?: string;
}

export interface Task {
  id: string;
  projectId: string;
  taskNumber: number;
  parentTaskId?: string;
  childCount?: number;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  createdBy: string;
  reporterId: string;
  startDate?: string;
  dueDate?: string;
  allDay: boolean;
  completedAt?: string;
  deletedAt?: string;
  rank: string;
  createdAt: string;
  updatedAt: string;

  // Relations (populated)
  checklists: TaskChecklist[];
  documentAttachments: TaskDocumentAttachment[];
  assignees: TaskAssignee[];
  comments: TaskComment[];
  activities: TaskActivity[];
  timeTrackings: TimeTracking[];
  labels: TaskLabel[];
  pomodoroSessions: PomodoroSession[];
}

export interface Project {
  accessSync?: import("./project-access-sync").ProjectAccessState;
  id: string;
  name: string;
  color: string;
  icon: string;
  description?: string;
  ownerId: string;
  status: ProjectStatus;
  startDate?: string;
  dueDate?: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  lastActivityAt?: string;
  totalTaskCount: number;
  completedTaskCount: number;

  // Relations (populated)
  projectSetting: ProjectSetting;
  members: ProjectMember[];
  tasks: Task[];
  labels: TaskLabel[];
}
