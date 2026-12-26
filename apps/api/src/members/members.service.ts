import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateMemberDto {
  name: string;
  dateOfBirth: string;
  province: string;
  retirementAge?: number;
  rrspContributionRoom?: number;
  tfsaContributionRoom?: number;
  priorYearIncome?: number;
  cppExpectedBenefit?: number;
  householdId: string;
}

export interface UpdateMemberDto {
  name?: string;
  dateOfBirth?: string;
  province?: string;
  retirementAge?: number;
  rrspContributionRoom?: number;
  tfsaContributionRoom?: number;
  priorYearIncome?: number;
  cppExpectedBenefit?: number;
}

@Injectable()
export class MembersService {
  constructor(
    private prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(data: CreateMemberDto, userId: string) {
    const householdId = await this.access.ownHousehold(data.householdId, userId);
    return this.prisma.householdMember.create({
      data: {
        name: data.name,
        dateOfBirth: new Date(data.dateOfBirth),
        province: data.province,
        ...(data.retirementAge !== undefined ? { retirementAge: data.retirementAge } : {}),
        ...(data.rrspContributionRoom !== undefined
          ? { rrspContributionRoom: data.rrspContributionRoom }
          : {}),
        ...(data.tfsaContributionRoom !== undefined
          ? { tfsaContributionRoom: data.tfsaContributionRoom }
          : {}),
        ...(data.priorYearIncome !== undefined
          ? { priorYearIncome: data.priorYearIncome }
          : {}),
        ...(data.cppExpectedBenefit !== undefined
          ? { cppExpectedBenefit: data.cppExpectedBenefit }
          : {}),
        householdId,
      },
      include: { incomeSources: true },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.householdMember.findMany({
      where: { householdId },
      include: { incomeSources: true },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('member', id, userId);
    return this.prisma.householdMember.findUniqueOrThrow({
      where: { id },
      include: { incomeSources: true },
    });
  }

  async update(id: string, data: UpdateMemberDto, userId: string) {
    await this.access.ownRecord('member', id, userId);
    return this.prisma.householdMember.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.province !== undefined ? { province: data.province } : {}),
        ...(data.retirementAge !== undefined ? { retirementAge: data.retirementAge } : {}),
        ...(data.rrspContributionRoom !== undefined
          ? { rrspContributionRoom: data.rrspContributionRoom }
          : {}),
        ...(data.tfsaContributionRoom !== undefined
          ? { tfsaContributionRoom: data.tfsaContributionRoom }
          : {}),
        ...(data.priorYearIncome !== undefined
          ? { priorYearIncome: data.priorYearIncome }
          : {}),
        ...(data.cppExpectedBenefit !== undefined
          ? { cppExpectedBenefit: data.cppExpectedBenefit }
          : {}),
        ...(data.dateOfBirth !== undefined
          ? { dateOfBirth: new Date(data.dateOfBirth) }
          : {}),
      },
      include: { incomeSources: true },
    });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('member', id, userId);
    return this.prisma.householdMember.delete({ where: { id } });
  }
}
