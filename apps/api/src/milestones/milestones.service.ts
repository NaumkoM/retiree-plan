import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateMilestoneDto {
  name: string;
  description?: string;
  age: number;
  amount: number;
  type: string;
  householdId: string;
}

export interface UpdateMilestoneDto {
  name?: string;
  description?: string;
  age?: number;
  amount?: number;
  type?: string;
}

@Injectable()
export class MilestonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(dto: CreateMilestoneDto, userId: string) {
    const householdId = await this.access.ownHousehold(dto.householdId, userId);
    return this.prisma.milestoneEvent.create({
      data: { ...this.access.storable('milestone', dto), householdId },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.milestoneEvent.findMany({
      where: { householdId },
      orderBy: { age: 'asc' },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('milestone', id, userId);
    return this.prisma.milestoneEvent.findUniqueOrThrow({ where: { id } });
  }

  async update(id: string, dto: UpdateMilestoneDto, userId: string) {
    await this.access.ownRecord('milestone', id, userId);
    return this.prisma.milestoneEvent.update({ where: { id }, data: this.access.storable('milestone', dto) });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('milestone', id, userId);
    return this.prisma.milestoneEvent.delete({ where: { id } });
  }
}
