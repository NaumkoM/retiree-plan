import { Global, Module } from '@nestjs/common';
import { HouseholdAccess } from './household-access';

@Global()
@Module({
  providers: [HouseholdAccess],
  exports: [HouseholdAccess],
})
export class AccessModule {}
