import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { checkScenarioParameters } from '@retiree-plan/finance-engine';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ScenariosService {
  constructor(private prisma: PrismaService) {}

  async create(data: { name: string; description?: string; householdId: string; parameters: Record<string, unknown> }) {
    return this.prisma.scenario.create({
      data: {
        name: data.name,
        description: data.description,
        householdId: data.householdId,
        parameters: checked(data.parameters),
      },
    });
  }

  async findByHousehold(householdId: string) {
    return this.prisma.scenario.findMany({ where: { householdId } });
  }

  async findOne(id: string) {
    const scenario = await this.prisma.scenario.findUnique({ where: { id } });
    if (!scenario) throw new NotFoundException('Scenario not found');
    return scenario;
  }

  async update(id: string, data: { name?: string; description?: string; parameters?: Record<string, unknown> }) {
    const stored = await this.findOne(id);
    const updateData: { name?: string; description?: string; parameters?: string } = {
      name: data.name,
      description: data.description,
    };
    if (data.parameters !== undefined) {
      updateData.parameters = checked(data.parameters, stored.parameters);
    }
    return this.prisma.scenario.update({ where: { id }, data: updateData });
  }

  async remove(id: string) {
    await this.findOne(id);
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
