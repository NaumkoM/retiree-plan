import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateGoalDto {
  name: string;
  description?: string | null;
  targetAmount: number;
  targetAge?: number | null;
  priority?: string;
  category?: string;
  householdId: string;
}

export interface UpdateGoalDto {
  name?: string;
  description?: string | null;
  targetAmount?: number;
  targetAge?: number | null;
  priority?: string;
  category?: string;
}

@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(dto: CreateGoalDto, userId: string) {
    const householdId = await this.access.ownHousehold(dto.householdId, userId);
    return this.prisma.goal.create({
      data: { ...this.access.storable('goal', dto), householdId },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.goal.findMany({
      where: { householdId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('goal', id, userId);
    return this.prisma.goal.findUniqueOrThrow({
      where: { id },
    });
  }

  async update(id: string, dto: UpdateGoalDto, userId: string) {
    await this.access.ownRecord('goal', id, userId);
    return this.prisma.goal.update({ where: { id }, data: this.access.storable('goal', dto) });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('goal', id, userId);
    return this.prisma.goal.delete({ where: { id } });
  }
}
