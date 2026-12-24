import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { householdSettingsSchema } from '@retiree-plan/shared';
import { checkProjectionInput } from '../projections/projection-contract';
import { PrismaService } from '../prisma/prisma.service';

/** What this build can do with a plan that its stored records don't show, for outside callers to check first. */
const PLAN_FEATURES = ['spending-rules'];

@Injectable()
export class HouseholdsService {
  constructor(private prisma: PrismaService) {}

  private readonly accountInclude = {
    taxAttributionHistory: {
      orderBy: { effectiveYear: 'asc' as const },
    },
  } as const;

  async create(userId: string, data: { name: string; members: { name: string; dateOfBirth: string; province: string }[] }) {
    return this.prisma.household.create({
      data: {
        name: data.name,
        userId,
        members: {
          create: data.members.map((m) => ({
            name: m.name,
            dateOfBirth: new Date(m.dateOfBirth),
            province: m.province,
          })),
        },
      },
      include: { members: true },
    });
  }

  private readonly memberInclude = { incomeSources: true } as const;

  async findAllByUser(userId: string) {
    return this.prisma.household.findMany({
      where: { userId },
      include: {
        members: { include: this.memberInclude },
        accounts: { include: this.accountInclude },
        scenarios: true,
        liabilities: { orderBy: { createdAt: 'asc' } },
        realEstateProperties: { orderBy: { createdAt: 'asc' } },
      },
    });
  }

  async findOne(id: string, userId: string) {
    const household = await this.prisma.household.findFirst({
      where: { id, userId },
      include: {
        members: { include: this.memberInclude },
        accounts: { include: this.accountInclude },
        scenarios: true,
        liabilities: { orderBy: { createdAt: 'asc' } },
        realEstateProperties: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!household) throw new NotFoundException('Household not found');
    return { ...household, planFeatures: PLAN_FEATURES };
  }

  async update(id: string, userId: string, body: unknown) {
    const household = await this.findOne(id, userId); // ensure exists & owned
    const data = checkProjectionInput(householdSettingsSchema, body);
    if (data.primaryMemberId && !household.members.some((m) => m.id === data.primaryMemberId)) {
      throw new BadRequestException('primaryMemberId names someone who is not in this household.');
    }
    return this.prisma.household.update({
      where: { id },
      data,
      include: { members: { include: this.memberInclude } },
    });
  }

  async remove(id: string, userId: string) {
    await this.findOne(id, userId);
    return this.prisma.household.delete({ where: { id } });
  }

  async importHousehold(userId: string, exportedData: any[]) {
    const imported: any[] = [];
    for (const hh of exportedData) {
      const created = await this.prisma.household.create({
        data: {
          name: `${hh.name} (imported)`,
          userId,
          members: {
            create: (hh.members ?? []).map((m: any) => ({
              name: m.name,
              dateOfBirth: new Date(m.dateOfBirth),
              province: m.province ?? 'ON',
            })),
          },
          accounts: {
            create: (hh.accounts ?? []).map((a: any) => ({
              name: a.name,
              type: a.type,
              balance: a.balance,
              annualContribution: a.annualContribution ?? 0,
            })),
          },
          scenarios: {
            create: (hh.scenarios ?? []).map((s: any) => ({
              name: s.name,
              description: s.description,
              parameters: typeof s.parameters === 'string' ? s.parameters : JSON.stringify(s.parameters),
            })),
          },
        },
        include: { members: true, accounts: true, scenarios: true },
      });
      imported.push(created);
    }
    return imported;
  }
}
