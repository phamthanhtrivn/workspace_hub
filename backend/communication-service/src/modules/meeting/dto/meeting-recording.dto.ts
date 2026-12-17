import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
  ValidateNested,
} from 'class-validator';
import { MeetingRecordingStatus } from '@prisma/client';

export class StartMeetingRecordingDto {
  @IsOptional()
  @IsIn(['speaker', 'grid', 'screen'])
  layout?: 'speaker' | 'grid' | 'screen';

  @IsOptional()
  @IsString()
  @Matches(/^TR_[A-Za-z0-9]+$/)
  @MaxLength(80)
  captureTrackSid?: string;
}

export class RecordingSettingsDto extends StartMeetingRecordingDto {
  @IsOptional()
  @IsBoolean()
  autoRecord?: boolean;
}

export class RecordingPermissionDto {
  @IsBoolean()
  canRecord: boolean;
}

export class RecordingRequestDecisionDto {
  @IsBoolean()
  approve: boolean;
}

export class RecordingStatusQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  requestsPage?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  requestsLimit?: number;
}

export class ShareRecordingDto {
  @IsBoolean()
  canView: boolean;

  @IsBoolean()
  canDownload: boolean;
}

export class ShareRecordingParticipantsDto {
  @IsOptional()
  @IsBoolean()
  canDownload?: boolean;
}

export class RenameRecordingDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;
}

export class ListRecordingsDto {
  @IsOptional()
  @IsDateString({ strict: true })
  fromDate?: string;

  /** Exclusive upper timestamp; clients convert inclusive calendar dates in their timezone. */
  @IsOptional()
  @IsDateString({ strict: true })
  toDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsUUID()
  meetingId?: string;

  @IsOptional()
  @IsIn(['owned', 'shared', 'all'])
  scope?: 'owned' | 'shared' | 'all';

  @IsOptional()
  @IsEnum(MeetingRecordingStatus)
  status?: MeetingRecordingStatus;
}

const CLIENT_RECORDING_MIME_PATTERN =
  /^video\/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,_-]+)?$/i;

export class InitClientRecordingDto {
  @IsString()
  @Matches(CLIENT_RECORDING_MIME_PATTERN)
  @MaxLength(120)
  mimeType: string;
}

export class ClientRecordingPartUrlDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  partNumber: number;
}

export class ClientRecordingPartDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  partNumber: number;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  etag: string;
}

export class CompleteClientRecordingDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @ValidateNested({ each: true })
  @Type(() => ClientRecordingPartDto)
  parts: ClientRecordingPartDto[];

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(86400)
  durationSeconds: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes?: number;

  @IsOptional()
  @IsString()
  @Matches(CLIENT_RECORDING_MIME_PATTERN)
  @MaxLength(120)
  mimeType?: string;
}

export class AbortClientRecordingDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}
