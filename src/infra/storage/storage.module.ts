import { Global, Module } from '@nestjs/common';
import { ImageStorageService } from './image-storage.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [StorageService, ImageStorageService],
  exports: [StorageService, ImageStorageService],
})
export class StorageModule {}
