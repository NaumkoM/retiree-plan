import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { AccountsService } from './accounts.service';

@Controller('accounts')
@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
export class AccountsController {
  constructor(private accountsService: AccountsService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: {
    name: string;
    type: string;
    balance: number;
    annualContribution?: number;
    estimatedReturnRate?: number | null;
    equityPercent?: number | null;
    fixedIncomePercent?: number | null;
    alternativesPercent?: number | null;
    cashPercent?: number | null;
    currency?: string;
    householdId: string;
    ynabAccountId?: string;
    ynabAccountName?: string;
    brokerageAccountId?: string | null;
    brokerageProvider?: string | null;
    brokerageAccountName?: string | null;
    taxAttributionHistory?: Array<{
      effectiveYear: number;
      mode?: string;
      primaryMemberId?: string | null;
      secondaryMemberId?: string | null;
      primaryPercentage?: number | null;
      secondaryPercentage?: number | null;
    }>;
  }) {
    return this.accountsService.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.accountsService.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'account' })
  findOne(@Param('id') id: string) {
    return this.accountsService.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'account' })
  update(@Param('id') id: string, @Body() body: {
    name?: string;
    type?: string;
    balance?: number;
    annualContribution?: number;
    estimatedReturnRate?: number | null;
    equityPercent?: number | null;
    fixedIncomePercent?: number | null;
    alternativesPercent?: number | null;
    cashPercent?: number | null;
    ynabAccountId?: string | null;
    ynabAccountName?: string | null;
    brokerageAccountId?: string | null;
    brokerageProvider?: string | null;
    brokerageAccountName?: string | null;
    taxAttributionHistory?: Array<{
      effectiveYear: number;
      mode?: string;
      primaryMemberId?: string | null;
      secondaryMemberId?: string | null;
      primaryPercentage?: number | null;
      secondaryPercentage?: number | null;
    }>;
  }) {
    return this.accountsService.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'account' })
  remove(@Param('id') id: string) {
    return this.accountsService.remove(id);
  }
}
