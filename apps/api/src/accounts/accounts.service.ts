import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AccountsService {
  constructor(
    private prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  private normalizeHistoryEntries(
    entries: Array<{
      effectiveYear: number;
      mode?: string;
      primaryMemberId?: string | null;
      secondaryMemberId?: string | null;
      primaryPercentage?: number | null;
      secondaryPercentage?: number | null;
    }> | undefined,
  ) {
    const currentYear = new Date().getFullYear();
    const source = entries && entries.length
      ? entries
      : [{ effectiveYear: currentYear, mode: 'JOINT_UNSPECIFIED' }];

    const dedup = new Map<number, {
      effectiveYear: number;
      mode: string;
      primaryMemberId: string | null;
      secondaryMemberId: string | null;
      primaryPercentage: number | null;
      secondaryPercentage: number | null;
    }>();

    for (const entry of source) {
      const year = Number(entry.effectiveYear);
      if (!Number.isFinite(year)) continue;
      dedup.set(year, {
        effectiveYear: year,
        mode: entry.mode ?? 'JOINT_UNSPECIFIED',
        primaryMemberId: entry.primaryMemberId ?? null,
        secondaryMemberId: entry.secondaryMemberId ?? null,
        primaryPercentage: entry.primaryPercentage ?? null,
        secondaryPercentage: entry.secondaryPercentage ?? null,
      });
    }

    return [...dedup.values()].sort((a, b) => a.effectiveYear - b.effectiveYear);
  }

  async create(data: {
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
  }, userId: string) {
    const normalizedHistory = this.normalizeHistoryEntries(data.taxAttributionHistory);
    const householdId = await this.access.ownHousehold(data.householdId, userId);
    return this.prisma.account.create({
      data: {
        name: data.name,
        type: data.type as any,
        balance: data.balance,
        annualContribution: data.annualContribution ?? 0,
        estimatedReturnRate: data.estimatedReturnRate ?? null,
        costBasis: data.costBasis ?? null,
        annualInvestmentIncome: data.annualInvestmentIncome ?? null,
        equityPercent: data.equityPercent ?? null,
        fixedIncomePercent: data.fixedIncomePercent ?? null,
        alternativesPercent: data.alternativesPercent ?? null,
        cashPercent: data.cashPercent ?? null,
        currency: data.currency ?? 'CAD',
        householdId,
        ynabAccountId: data.ynabAccountId ?? null,
        ynabAccountName: data.ynabAccountName ?? null,
        brokerageAccountId:   data.brokerageAccountId ?? null,
        brokerageProvider:    data.brokerageProvider ?? null,
        brokerageAccountName: data.brokerageAccountName ?? null,
        taxAttributionHistory: {
          create: normalizedHistory,
        },
      },
      include: {
        taxAttributionHistory: {
          orderBy: { effectiveYear: 'asc' },
        },
      },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.account.findMany({
      where: { householdId },
      include: {
        taxAttributionHistory: {
          orderBy: { effectiveYear: 'asc' },
        },
      },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('account', id, userId);
    return this.prisma.account.findUniqueOrThrow({
      where: { id },
      include: {
        taxAttributionHistory: {
          orderBy: { effectiveYear: 'asc' },
        },
      },
    });
  }

  async update(id: string, data: {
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
  }, userId: string) {
    await this.access.ownRecord('account', id, userId);
    const { taxAttributionHistory } = data;
    const updateData: any = this.access.storable('account', data);
    if (taxAttributionHistory) {
      updateData.taxAttributionHistory = {
        deleteMany: {},
        create: this.normalizeHistoryEntries(taxAttributionHistory),
      };
    }
    return this.prisma.account.update({
      where: { id },
      data: updateData,
      include: {
        taxAttributionHistory: {
          orderBy: { effectiveYear: 'asc' },
        },
      },
    });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('account', id, userId);
    return this.prisma.account.delete({ where: { id } });
  }
}
