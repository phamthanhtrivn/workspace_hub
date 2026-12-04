import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Module,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import {
  IsArray,
  MaxLength,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  ArrayMaxSize,
} from "class-validator";
import { Public } from "../../common/decorators/public.decorator";
import { WorkAssistantService } from "./work-assistant.service";

export class WorkContextDto {
  @IsUUID() userId!: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsIn(["mine", "project"]) audience!: "mine" | "project";
  @IsDateString() from!: string;
  @IsDateString() to!: string;
  @IsDateString() now!: string;
  @IsString() timeZone!: string;
}
export class TaskScopeDto {
  @IsUUID() userId!: string;
  @IsUUID() projectId!: string;
  @IsUUID() taskId!: string;
}
export class TaskDetailDto extends TaskScopeDto {
  @IsOptional() @IsString() @MaxLength(4000) question?: string;
}
export class WorkAccessDto {
  @IsUUID() userId!: string;
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID("all", { each: true })
  projectIds!: string[];
}
export function requireAssistantKey(key: string | undefined) {
  const expected = process.env.AI_TO_PROJECT_KEY || "";
  if (expected.length < 32)
    throw new ServiceUnavailableException("Work assistant is not configured");
  if (
    typeof key !== "string" ||
    Buffer.byteLength(key) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(key), Buffer.from(expected))
  )
    throw new UnauthorizedException();
}
@Public()
@Controller("internal/work-assistant")
export class WorkAssistantController {
  constructor(private readonly service: WorkAssistantService) {}
  @Post("context")
  async context(
    @Headers("x-internal-service-key") key: string,
    @Body() body: WorkContextDto,
  ) {
    requireAssistantKey(key);
    if (!body.projectId && body.audience === "project")
      throw new ForbiddenException();
    return { data: await this.service.context(body) };
  }
  @Post("task-access")
  async taskAccess(@Headers("x-internal-service-key") key: string, @Body() body: TaskScopeDto) {
    requireAssistantKey(key);
    return { data: await this.service.taskAccess(body) };
  }
  @Post("task-detail")
  async taskDetail(@Headers("x-internal-service-key") key: string, @Body() body: TaskDetailDto) {
    requireAssistantKey(key);
    return { data: await this.service.taskDetail(body) };
  }
  @Post("authorize")
  async authorize(
    @Headers("x-internal-service-key") key: string,
    @Body() body: WorkAccessDto,
  ) {
    requireAssistantKey(key);
    return { data: await this.service.authorize(body.userId, body.projectIds) };
  }
}
@Module({
  controllers: [WorkAssistantController],
  providers: [WorkAssistantService],
})
export class WorkAssistantModule {}
