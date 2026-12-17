import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CopyDocumentDto } from './copy-document.dto';

const PICKER_EXTENSION_LIMIT = 20;
const PICKER_EXTENSION_PATTERN = /^[a-z0-9]{1,10}$/;
export class ImportProjectFilesDto {
  @IsUUID() projectId!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CopyDocumentDto)
  refs!: CopyDocumentDto[];
}
export class DocumentPickerQuery {
  @IsIn(['personal', 'shared', 'project']) scope!:
    'personal' | 'shared' | 'project';
  @IsOptional() @IsUUID() folderId?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 12;
  /** Comma-separated file extensions; when set, only folders and matching files are listed. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((extension) => extension.trim().toLowerCase())
          .filter(Boolean)
      : value,
  )
  @IsArray()
  @ArrayMaxSize(PICKER_EXTENSION_LIMIT)
  @Matches(PICKER_EXTENSION_PATTERN, { each: true })
  extensions?: string[];
}
