import { Global, Module } from '@nestjs/common';
import { OwnershipService } from './ownership.service';
import { HouseholdOwnershipGuard } from './ownership.guard';

@Global()
@Module({
  providers: [OwnershipService, HouseholdOwnershipGuard],
  exports: [OwnershipService, HouseholdOwnershipGuard],
})
export class OwnershipModule {}
