import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateIncomeDto {
  name: string;
  type: string;
  annualAmount: number;
  startAge?: number;
  endAge?: number;
  indexToInflation?: boolean;
  memberId: string;
}

export interface UpdateIncomeDto {
  name?: string;
  type?: string;
  annualAmount?: number;
  startAge?: number | null;
  endAge?: number | null;
  indexToInflation?: boolean;
  memberId?: string;
}

@Injectable()
export class IncomesService {
  constructor(
    private prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(data: CreateIncomeDto, userId: string) {
    const member = await this.access.ownRecord('member', data.memberId, userId);
    return this.prisma.incomeSource.create({
      data: { ...this.access.storable('income', data), memberId: member.id },
    });
  }

  async findByMember(memberId: string, userId: string) {
    await this.access.ownRecord('member', memberId, userId);
    return this.prisma.incomeSource.findMany({ where: { memberId } });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.incomeSource.findMany({
      where: { member: { householdId } },
      include: { member: { select: { id: true, name: true } } },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('income', id, userId);
    return this.prisma.incomeSource.findUniqueOrThrow({ where: { id } });
  }

  async update(id: string, data: UpdateIncomeDto, userId: string) {
    await this.access.ownRecord('income', id, userId);
    // It may move to another member, but only to one of this person's own.
    const member = data.memberId === undefined ? null : await this.access.ownRecord('member', data.memberId, userId);
    return this.prisma.incomeSource.update({
      where: { id },
      data: { ...this.access.storable('income', data), ...(member ? { memberId: member.id } : {}) },
    });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('income', id, userId);
    return this.prisma.incomeSource.delete({ where: { id } });
  }
}
