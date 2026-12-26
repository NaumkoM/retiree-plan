import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, BadRequestException } from '@nestjs/common';
import { KNOWN_ACCOUNT_TYPES, isKnownAccountType } from '@retiree-plan/shared';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccountsService } from './accounts.service';

@Controller('accounts')
@UseGuards(AuthGuard('jwt'))
export class AccountsController {
  constructor(private accountsService: AccountsService) {}

  @Post()
  create(@Body() body: {
    name: string;
    type: string;
    balance: number;
    annualContribution?: number;
    estimatedReturnRate?: number | null;
    costBasis?: number | null;
    annualInvestmentIncome?: number | null;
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
  }, @CurrentUser() user: { id: string }) {
    assertKnownType(body.type);
    return this.accountsService.create(body, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.accountsService.findByHousehold(householdId, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.accountsService.findOne(id, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: {
    name?: string;
    type?: string;
    balance?: number;
    annualContribution?: number;
    estimatedReturnRate?: number | null;
    costBasis?: number | null;
    annualInvestmentIncome?: number | null;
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
  }, @CurrentUser() user: { id: string }) {
    if (body.type !== undefined) assertKnownType(body.type);
    return this.accountsService.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.accountsService.remove(id, user.id);
  }
}

/** Refuse account types that no projection knows, so a typo can't silently drop a balance. */
function assertKnownType(type: unknown): void {
  if (!isKnownAccountType(type)) {
    throw new BadRequestException(
      `Unknown account type ${JSON.stringify(type)}. Use one of: ${KNOWN_ACCOUNT_TYPES.join(', ')}.`,
    );
  }
}
