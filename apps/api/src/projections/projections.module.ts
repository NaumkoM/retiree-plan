import { Module } from '@nestjs/common';
import { ProjectionsService } from './projections.service';
import { ProjectionsController } from './projections.controller';
import { HouseholdProjectionService } from './household-projection.service';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';

@Module({
  imports: [PrismaModule, MarketDataModule],
  providers: [ProjectionsService, HouseholdProjectionService],
  controllers: [ProjectionsController],
  exports: [ProjectionsService, HouseholdProjectionService],
})
export class ProjectionsModule {}
