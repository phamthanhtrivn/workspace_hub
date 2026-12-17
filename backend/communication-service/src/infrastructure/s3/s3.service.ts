import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  type HeadObjectCommandOutput,
  S3ServiceException,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  type CORSRule,
} from '@aws-sdk/client-s3';
import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import {
  RecordingMultipartUploader,
  RecordingUploadOptions,
} from './recording-multipart-upload';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ATTACHMENT_READ_TTL_SECONDS } from '../../common/types/media.constants';
import { generateS3Key } from '../../common/utils/s3-key.util';
import { S3_UPLOAD_TYPE } from '../../common/types/file.enums';
import {
  AttachmentUploadScope,
  ChatAttachment,
  UPLOAD_POLICY,
  validateUploadMetadata,
  validateUploadContent,
} from './attachment-upload.policy';

@Injectable()
export class S3Service implements OnModuleInit {
  private readonly logger = new Logger(S3Service.name);
  private readonly s3Client: S3Client;
  private readonly bucketName: string;

  constructor() {
    this.bucketName = process.env.AWS_S3_BUCKET_NAME!;

    this.s3Client = new S3Client({
      maxAttempts: 4,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 60_000 },
      region: process.env.AWS_REGION!,
      endpoint: process.env.AWS_S3_ENDPOINT || undefined,
      forcePathStyle: process.env.AWS_S3_FORCE_PATH_STYLE === 'true',
      credentials:
        process.env.AWS_ACCESS_KEY && process.env.AWS_SECRET_KEY
          ? {
              accessKeyId: process.env.AWS_ACCESS_KEY,
              secretAccessKey: process.env.AWS_SECRET_KEY,
            }
          : undefined,
    });
  }

  async onModuleInit(): Promise<void> {
    if (
      process.env.NODE_ENV === 'test' ||
      !this.isRecordingBucketConfigured()
    ) {
      return;
    }
    await this.ensureRecordingCors();
  }

  async ensureRecordingCors(): Promise<void> {
    const rawOrigins =
      process.env.CORS_ALLOWED_ORIGINS || process.env.FRONTEND_URL || '';
    const origins = rawOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (!origins.length || !this.isRecordingBucketConfigured()) return;

    try {
      let existingRules: CORSRule[] = [];
      try {
        const current = await this.s3Client.send(
          new GetBucketCorsCommand({ Bucket: this.bucketName }),
        );
        existingRules = current.CORSRules ?? [];
      } catch (error) {
        if ((error as { name?: string })?.name !== 'NoSuchCORSConfiguration') {
          throw error;
        }
      }

      const hasValidRule = existingRules.some((rule) => {
        const methods = rule.AllowedMethods ?? [];
        const allowedOrigins = rule.AllowedOrigins ?? [];
        const exposeHeaders = (rule.ExposeHeaders ?? []).map((h) =>
          h.toLowerCase(),
        );

        return (
          methods.includes('PUT') &&
          exposeHeaders.includes('etag') &&
          origins.every(
            (origin) =>
              allowedOrigins.includes('*') || allowedOrigins.includes(origin),
          )
        );
      });
      if (hasValidRule) return;

      const multipartRule: CORSRule = {
        AllowedOrigins: origins,
        AllowedMethods: ['GET', 'PUT', 'HEAD'],
        AllowedHeaders: ['*'],
        ExposeHeaders: ['ETag'],
        MaxAgeSeconds: 3600,
      };
      await this.s3Client.send(
        new PutBucketCorsCommand({
          Bucket: this.bucketName,
          CORSConfiguration: {
            CORSRules: [...existingRules, multipartRule],
          },
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Could not verify/update S3 CORS for direct recording uploads (${(error as Error).message})`,
      );
    }
  }

  generateAttachmentDownloadUrl(s3Key: string): Promise<string> {
    return getSignedUrl(
      this.s3Client,
      new GetObjectCommand({ Bucket: this.bucketName, Key: s3Key }),
      { expiresIn: ATTACHMENT_READ_TTL_SECONDS },
    );
  }

  isRecordingBucketConfigured(): boolean {
    return Boolean(this.bucketName?.trim());
  }

  async getFileSize(s3Key: string): Promise<bigint> {
    const result = await this.s3Client.send(
      new HeadObjectCommand({ Bucket: this.bucketName, Key: s3Key }),
    );

    return BigInt(result.ContentLength ?? 0);
  }

  async generateRecordingUrl(
    s3Key: string,
    download = false,
    options?: { mimeType?: string | null; fileName?: string | null },
  ) {
    const expiresIn = 300;
    const mimeType = options?.mimeType?.trim() || 'video/mp4';
    const fallbackExt = mimeType.includes('webm') ? 'webm' : 'mp4';
    const safeFileName = (
      options?.fileName?.trim() || `meeting-recording.${fallbackExt}`
    ).replace(/["\r\n]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: s3Key,
      ResponseContentDisposition: download
        ? `attachment; filename="${safeFileName}"`
        : 'inline',
      ResponseContentType: mimeType,
    });

    return {
      url: await getSignedUrl(this.s3Client, command, { expiresIn }),
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  async createRecordingMultipartUpload(
    s3Key: string,
    mimeType: string,
  ): Promise<{ uploadId: string }> {
    const created = await this.s3Client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucketName,
        Key: s3Key,
        ContentType: mimeType,
      }),
    );
    if (!created.UploadId) {
      throw new InternalServerErrorException(
        'Failed to initiate multipart upload',
      );
    }

    return { uploadId: created.UploadId };
  }

  async generateRecordingPartUploadUrl(
    s3Key: string,
    uploadId: string,
    partNumber: number,
  ): Promise<{ url: string; expiresAt: string }> {
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      throw new BadRequestException('Invalid multipart upload part number');
    }
    const expiresIn = 900;
    const command = new UploadPartCommand({
      Bucket: this.bucketName,
      Key: s3Key,
      UploadId: uploadId,
      PartNumber: partNumber,
    });

    return {
      url: await getSignedUrl(this.s3Client, command, { expiresIn }),
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  async completeRecordingMultipartUpload(
    s3Key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
  ): Promise<{ sizeBytes: bigint }> {
    const sorted = [...parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => ({
        PartNumber: part.partNumber,
        ETag: part.etag,
      }));
    await this.s3Client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucketName,
        Key: s3Key,
        UploadId: uploadId,
        MultipartUpload: { Parts: sorted },
      }),
    );
    const sizeBytes = await this.getFileSize(s3Key);

    return { sizeBytes };
  }

  async abortRecordingMultipartUpload(
    s3Key: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.s3Client.send(
        new AbortMultipartUploadCommand({
          Bucket: this.bucketName,
          Key: s3Key,
          UploadId: uploadId,
        }),
      );
    } catch (error) {
      if ((error as { name?: string })?.name !== 'NoSuchUpload') throw error;
    }
  }

  async copyRecording(source: string, target: string, signal?: AbortSignal) {
    await this.s3Client.send(
      new CopyObjectCommand({
        Bucket: this.bucketName,
        Key: target,
        CopySource: `${this.bucketName}/${source.split('/').map(encodeURIComponent).join('/')}`,
        ContentType: 'video/mp4',
        MetadataDirective: 'REPLACE',
      }),
      { abortSignal: signal },
    );
  }

  async putImportedAttachment(
    key: string,
    bytes: Buffer,
    mimeType: string,
    scope: AttachmentUploadScope,
  ) {
    validateUploadContent(
      bytes.subarray(0, UPLOAD_POLICY.SIGNATURE_BYTES),
      mimeType,
    );
    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: bytes,
        ContentType: mimeType,
        ContentLength: bytes.length,
        Metadata: {
          actor: scope.actorId,
          reference: scope.referenceId,
          context: String(scope.chatType),
          size: String(bytes.length),
        },
      }),
    );
  }

  async downloadRecording(
    key: string,
    path: string,
    expectedSize: bigint,
    signal: AbortSignal,
  ) {
    const result = await this.s3Client.send(
      new GetObjectCommand({ Bucket: this.bucketName, Key: key }),
      { abortSignal: signal },
    );
    if (!result.Body) throw new Error('Recording segment body is missing');
    const stream = result.Body.transformToWebStream();
    if (BigInt(result.ContentLength ?? 0) !== expectedSize) {
      await stream.cancel().catch(() => {});
      throw new Error('Recording segment size mismatch');
    }
    await pipeline(stream, createWriteStream(path, { flags: 'wx' }), {
      signal,
    });
  }

  uploadRecordingBackup(
    path: string,
    s3Key: string,
    options?: RecordingUploadOptions,
  ) {
    return new RecordingMultipartUploader(
      this.s3Client,
      this.bucketName,
    ).upload(path, s3Key, options);
  }

  abortRecordingUpload(s3Key: string, uploadId: string) {
    return new RecordingMultipartUploader(this.s3Client, this.bucketName).abort(
      s3Key,
      uploadId,
    );
  }

  async generatePresignedUploadUrl(
    type: S3_UPLOAD_TYPE,
    referenceId: string,
    fileName: string,
    mimeType: string,
    scope?: AttachmentUploadScope,
  ): Promise<{ presignedUrl: string; s3Key: string }> {
    if (scope) validateUploadMetadata(fileName, mimeType);
    try {
      const s3Key = generateS3Key(type, referenceId, fileName);

      const command = new PutObjectCommand({
        Bucket: this.bucketName,
        Key: s3Key,
        ContentType: mimeType,
        ...(scope && {
          ContentLength: scope.sizeBytes,
          IfNoneMatch: '*',
          Metadata: {
            actor: scope.actorId,
            reference: scope.referenceId,
            context: scope.chatType,
            size: String(scope.sizeBytes),
          },
        }),
      });

      const presignedUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn: 600,
      });

      return { presignedUrl, s3Key };
    } catch {
      this.logger.error('S3 upload URL generation failed');
      throw new InternalServerErrorException('Failed to generate upload URL');
    }
  }

  async assertAttachments(
    attachments: ChatAttachment[],
    scope: Omit<AttachmentUploadScope, 'sizeBytes'>,
  ): Promise<void> {
    for (const attachment of attachments) {
      validateUploadMetadata(attachment.name, attachment.mimeType);
      if (
        !Number.isSafeInteger(attachment.sizeBytes) ||
        attachment.sizeBytes < 0 ||
        attachment.sizeBytes > UPLOAD_POLICY.MAX_SIZE_BYTES ||
        !attachment.s3Key.startsWith(
          `${S3_UPLOAD_TYPE.CHAT_MEDIA}/${scope.referenceId}/`,
        )
      ) {
        throw new BadRequestException(
          'Invalid attachment metadata or storage scope',
        );
      }
      let object: HeadObjectCommandOutput;
      try {
        object = await this.s3Client.send(
          new HeadObjectCommand({
            Bucket: this.bucketName,
            Key: attachment.s3Key,
          }),
        );
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404
        ) {
          throw new BadRequestException('Uploaded attachment is unavailable');
        }
        throw error;
      }
      if (
        object.ContentLength !== attachment.sizeBytes ||
        object.ContentType !== attachment.mimeType ||
        object.Metadata?.actor !== scope.actorId ||
        object.Metadata?.reference !== scope.referenceId ||
        object.Metadata?.context !== String(scope.chatType) ||
        object.Metadata?.size !== String(attachment.sizeBytes)
      ) {
        throw new BadRequestException(
          'Uploaded attachment does not match this user or chat',
        );
      }
      if (attachment.sizeBytes > 0) {
        const content = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.bucketName,
            Key: attachment.s3Key,
            IfMatch: object.ETag,
            Range: `bytes=0-${UPLOAD_POLICY.SIGNATURE_BYTES - 1}`,
          }),
        );
        if (!content.Body)
          throw new BadRequestException(
            'Uploaded attachment content is missing',
          );
        validateUploadContent(
          Buffer.from(await content.Body.transformToByteArray()),
          attachment.mimeType,
        );
      } else {
        validateUploadContent(Buffer.alloc(0), attachment.mimeType);
      }
    }
  }

  async deleteFile(s3Key: string): Promise<void> {
    try {
      const command = new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: s3Key,
      });

      await this.s3Client.send(command);
    } catch {
      this.logger.error('S3 object deletion failed');
      throw new InternalServerErrorException('Failed to delete file from S3');
    }
  }
}
