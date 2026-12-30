import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { StorageService } from './storage.service';
import { detectImageType, MAX_IMAGE_BYTES } from './storage.utils';

export interface ImageUploadFile {
  buffer: Buffer;
  size: number;
}

@Injectable()
export class ImageStorageService {
  private readonly logger = new Logger(ImageStorageService.name);

  constructor(private readonly storage: StorageService) {}

  /**
   * Verifies that the upload is a JPEG, PNG or WebP image up to 2 MB, judged
   * by its bytes rather than its filename or declared content type.
   */
  validate(file: ImageUploadFile | undefined) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('An image file is required', {
        errorCode: 'IMAGE_REQUIRED',
      });
    }
    if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeException('Image must be 2 MB or smaller', {
        errorCode: 'IMAGE_TOO_LARGE',
      });
    }
    const detected = detectImageType(file.buffer);
    if (!detected) {
      throw new BadRequestException(
        'Only JPEG, PNG and WebP images are allowed',
        { errorCode: 'INVALID_IMAGE_TYPE' },
      );
    }
    return detected;
  }

  /** Stores a validated image under a server-generated object key. */
  async store(prefix: string, file: ImageUploadFile | undefined): Promise<string> {
    const detected = this.validate(file);
    const key = `${prefix}/${randomUUID()}.${detected.extension}`;
    await this.storage.upload(key, file!.buffer, detected.contentType);
    return key;
  }

  /** Removes an object; missing or failed deletes are logged, not thrown. */
  async remove(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.warn(
        `Failed to delete image object ${key}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  publicUrl(key: string | null): string | null {
    return this.storage.publicUrl(key);
  }
}
