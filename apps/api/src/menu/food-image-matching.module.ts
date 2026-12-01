import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { FoodImageMatchingController } from './food-image-matching.controller';
import { FoodImageMatchingService } from './food-image-matching.service';

@Module({
  imports: [AuthModule, DatabaseModule, StorageModule],
  controllers: [FoodImageMatchingController],
  providers: [FoodImageMatchingService],
  exports: [FoodImageMatchingService],
})
export class FoodImageMatchingModule {}
