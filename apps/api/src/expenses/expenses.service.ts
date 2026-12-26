import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateExpenseDto {
  name: string;
  category: string;
  annualAmount: number;
  startAge?: number;
  endAge?: number;
  indexToInflation?: boolean;
  householdId: string;
}

export interface UpdateExpenseDto {
  name?: string;
  category?: string;
  annualAmount?: number;
  startAge?: number | null;
  endAge?: number | null;
  indexToInflation?: boolean;
}

@Injectable()
export class ExpensesService {
  constructor(
    private prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(data: CreateExpenseDto, userId: string) {
    const householdId = await this.access.ownHousehold(data.householdId, userId);
    return this.prisma.expense.create({
      data: { ...this.access.storable('expense', data), householdId },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.expense.findMany({ where: { householdId }, orderBy: { category: 'asc' } });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('expense', id, userId);
    return this.prisma.expense.findUniqueOrThrow({ where: { id } });
  }

  async update(id: string, data: UpdateExpenseDto, userId: string) {
    await this.access.ownRecord('expense', id, userId);
    return this.prisma.expense.update({ where: { id }, data: this.access.storable('expense', data) });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('expense', id, userId);
    return this.prisma.expense.delete({ where: { id } });
  }
}
