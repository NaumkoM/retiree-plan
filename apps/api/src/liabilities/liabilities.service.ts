import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { engineBucketOf } from '@retiree-plan/shared';
import { PrismaService } from '../prisma/prisma.service';

export const LIABILITY_TYPES = [
  'MORTGAGE',
  'INVESTMENT_LOAN',
  'LINE_OF_CREDIT',
  'CAR_LOAN',
  'STUDENT_LOAN',
  'CREDIT_CARD',
  'OTHER',
] as const;

export interface LiabilityInput {
  name?: string;
  liabilityType?: string;
  balance?: number;
  interestRate?: number;
  annualPayment?: number | null;
  payoffAge?: number | null;
  interestDeductible?: boolean;
  memberId?: string | null;
  investmentAccountId?: string | null;
}

export interface CreateLiabilityDto extends LiabilityInput {
  householdId: string;
  name: string;
  balance: number;
}

function num(value: unknown, field: string, opts: { min?: number; max?: number; int?: boolean } = {}): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BadRequestException(`${field} must be a number`);
  if (opts.int && !Number.isInteger(n)) throw new BadRequestException(`${field} must be a whole number`);
  if (opts.min != null && n < opts.min) throw new BadRequestException(`${field} must be at least ${opts.min}`);
  if (opts.max != null && n > opts.max) throw new BadRequestException(`${field} must be at most ${opts.max}`);
  return n;
}

@Injectable()
export class LiabilitiesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The household must belong to the signed-in user. */
  private async ensureHousehold(householdId: string, userId: string) {
    if (!householdId) throw new BadRequestException('householdId is required');
    const household = await this.prisma.household.findFirst({
      where: { id: householdId, userId },
      select: { id: true },
    });
    if (!household) throw new NotFoundException('Household not found');
  }

  private async ensureMember(memberId: string | null | undefined, householdId: string) {
    if (memberId == null || memberId === '') return;
    const member = await this.prisma.householdMember.findFirst({
      where: { id: memberId, householdId },
      select: { id: true },
    });
    if (!member) throw new BadRequestException('memberId is not a member of this household');
  }

  /** Only an account sold as non-registered savings can be wound down with its loan (ADR 0021). */
  private async ensureInvestmentAccount(accountId: string | null | undefined, householdId: string) {
    if (accountId == null || accountId === '') return;
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, householdId },
      select: { type: true },
    });
    if (!account) throw new BadRequestException('investmentAccountId is not an account of this household');
    if (engineBucketOf(account.type) !== 'nonReg') {
      throw new BadRequestException('investmentAccountId must be a non-registered account');
    }
  }

  /** Keep only known fields, checked and normalised. */
  private clean(input: LiabilityInput) {
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw new BadRequestException('name is required');
      data.name = name.slice(0, 200);
    }
    if (input.liabilityType !== undefined) {
      const type = String(input.liabilityType).toUpperCase();
      if (!(LIABILITY_TYPES as readonly string[]).includes(type)) {
        throw new BadRequestException(`liabilityType must be one of ${LIABILITY_TYPES.join(', ')}`);
      }
      data.liabilityType = type;
    }
    if (input.balance !== undefined) data.balance = num(input.balance, 'balance', { min: 0 });
    if (input.interestRate !== undefined) data.interestRate = num(input.interestRate, 'interestRate', { min: 0, max: 1 });
    if (input.annualPayment !== undefined) {
      data.annualPayment = input.annualPayment === null ? null : num(input.annualPayment, 'annualPayment', { min: 0 });
    }
    if (input.payoffAge !== undefined) {
      data.payoffAge = input.payoffAge === null ? null : num(input.payoffAge, 'payoffAge', { min: 0, max: 120, int: true });
    }
    if (input.interestDeductible !== undefined) data.interestDeductible = Boolean(input.interestDeductible);
    if (input.memberId !== undefined) data.memberId = input.memberId || null;
    if (input.investmentAccountId !== undefined) data.investmentAccountId = input.investmentAccountId || null;
    return data;
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.ensureHousehold(householdId, userId);
    return this.prisma.liability.findMany({ where: { householdId }, orderBy: { createdAt: 'asc' } });
  }

  async create(dto: CreateLiabilityDto, userId: string) {
    await this.ensureHousehold(dto.householdId, userId);
    if (dto.name === undefined) throw new BadRequestException('name is required');
    if (dto.balance === undefined) throw new BadRequestException('balance is required');
    const data = this.clean(dto);
    await this.ensureMember(data.memberId as string | null | undefined, dto.householdId);
    await this.ensureInvestmentAccount(data.investmentAccountId as string | null | undefined, dto.householdId);
    return this.prisma.liability.create({
      data: { ...data, householdId: dto.householdId } as any,
    });
  }

  private async findOwned(id: string, userId: string) {
    const liability = await this.prisma.liability.findFirst({
      where: { id, household: { userId } },
    });
    if (!liability) throw new NotFoundException('Debt not found');
    return liability;
  }

  async update(id: string, input: LiabilityInput, userId: string) {
    const existing = await this.findOwned(id, userId);
    const data = this.clean(input);
    await this.ensureMember(data.memberId as string | null | undefined, existing.householdId);
    await this.ensureInvestmentAccount(data.investmentAccountId as string | null | undefined, existing.householdId);
    return this.prisma.liability.update({ where: { id }, data });
  }

  async remove(id: string, userId: string) {
    await this.findOwned(id, userId);
    return this.prisma.liability.delete({ where: { id } });
  }
}
