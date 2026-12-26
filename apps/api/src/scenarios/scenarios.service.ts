import { BadRequestException, Injectable } from '@nestjs/common';
import { checkScenarioParameters } from '@retiree-plan/finance-engine';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ScenariosService {
  constructor(
    private prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(data: { name: string; description?: string; householdId: string; parameters: Record<string, unknown> }, userId: string) {
    const householdId = await this.access.ownHousehold(data.householdId, userId);
    return this.prisma.scenario.create({
      data: {
        name: data.name,
        description: data.description,
        householdId,
        parameters: checked(data.parameters),
      },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.scenario.findMany({ where: { householdId } });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('scenario', id, userId);
    return this.prisma.scenario.findUniqueOrThrow({ where: { id } });
  }

  async update(id: string, data: { name?: string; description?: string; parameters?: Record<string, unknown> }, userId: string) {
    const stored = await this.findOne(id, userId);
    const updateData: { name?: string; description?: string; parameters?: string } = {
      name: data.name,
      description: data.description,
    };
    if (data.parameters !== undefined) {
      updateData.parameters = checked(data.parameters, stored.parameters);
    }
    return this.prisma.scenario.update({ where: { id }, data: updateData });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('scenario', id, userId);
    return this.prisma.scenario.delete({ where: { id } });
  }
}

/** Assumptions as they are stored, or 400 with one line for each that the engine could not use (ADR 0027). */
function checked(parameters: unknown, stored?: string): string {
  const result = checkScenarioParameters(parameters, stored);
  if ('problems' in result) {
    throw new BadRequestException({
      message: `The scenario was not saved. ${result.problems.join('. ')}.`,
      issues: result.problems,
    });
  }
  return JSON.stringify(result.parameters);
}
