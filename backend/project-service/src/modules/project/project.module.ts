import { ProjectAccessModule } from "./project-access.module";
import { ProjectQueryService } from "./project-query.service";
import { ProjectChatWorkflowService } from "./project-chat-workflow.service";
import { ProjectDocumentWorkflowService } from "./project-document-workflow.service";
import { ProjectEventPublisher } from "./project-event-publisher.service";
import { ProjectMutationService } from "./project-mutation.service";
import { ProjectAccessSyncWorker } from "./project-access-sync.worker";
import { ProjectDeadlineReminderWorker } from "./project-deadline-reminder.worker";
import { NotificationOutboxModule } from "../notification-outbox/notification-outbox.module";
import { Module } from "@nestjs/common";
import { ProjectAuthorizationController } from './project-authorization.controller';
import { ProjectController } from "./project.controller";

import { ProjectService } from "./project.service";
import { HttpJsonClient } from "../../common/adapters/http-json.client";
import { SocketModule } from "../socket/socket.module";
import { UserProfileSnapshotModule } from "../user-profile-snapshot/user-profile-snapshot.module";
import { ProjectDocumentClient } from "./project-document.client";
import { ProjectSpaceClient } from "./project-space.client";

@Module({
  imports: [
    ProjectAccessModule,
    SocketModule,
    UserProfileSnapshotModule,
    NotificationOutboxModule,
  ],
  controllers: [ProjectController, ProjectAuthorizationController],
  providers: [
    ProjectService,
    ProjectQueryService,
    ProjectChatWorkflowService,
    ProjectDocumentWorkflowService,
    ProjectEventPublisher,
    ProjectMutationService,
    ProjectAccessSyncWorker,
    ProjectDeadlineReminderWorker,
    ProjectDocumentClient,
    ProjectSpaceClient,
    HttpJsonClient,
  ],
  exports: [ProjectAccessModule, ProjectService, ProjectSpaceClient],
})
export class ProjectModule {}
