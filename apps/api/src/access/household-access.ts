import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Every kind of record a household holds: its table, what people call it, and its columns. */
const KINDS = {
  member: { table: 'householdMember', name: 'Member', columns: Prisma.HouseholdMemberScalarFieldEnum },
  account: { table: 'account', name: 'Account', columns: Prisma.AccountScalarFieldEnum },
  expense: { table: 'expense', name: 'Expense', columns: Prisma.ExpenseScalarFieldEnum },
  scenario: { table: 'scenario', name: 'Scenario', columns: Prisma.ScenarioScalarFieldEnum },
  goal: { table: 'goal', name: 'Goal', columns: Prisma.GoalScalarFieldEnum },
  milestone: { table: 'milestoneEvent', name: 'Milestone', columns: Prisma.MilestoneEventScalarFieldEnum },
  property: { table: 'realEstate', name: 'Property', columns: Prisma.RealEstateScalarFieldEnum },
  debt: { table: 'liability', name: 'Debt', columns: Prisma.LiabilityScalarFieldEnum },
  decision: { table: 'decisionRecord', name: 'Decision record', columns: Prisma.DecisionRecordScalarFieldEnum },
  categoryMapping: { table: 'ynabCategoryMapping', name: 'Category mapping', columns: Prisma.YnabCategoryMappingScalarFieldEnum },
  /** Belongs to a member, and through them to the household. */
  income: { table: 'incomeSource', name: 'Income source', columns: Prisma.IncomeSourceScalarFieldEnum },
} as const;

export type RecordKind = keyof typeof KINDS;

/** Set by the server: which record it is, whose it is, and when it was stored. */
const NOT_FOR_CALLERS = ['id', 'householdId', 'createdAt', 'updatedAt'];

/**
 * The one answer to "is this in my household?" (ADR 0028).
 *
 * Anything that isn't the signed-in person's is answered as if it did not exist, so an id
 * tells nobody whether there is a record behind it.
 */
@Injectable()
export class HouseholdAccess {
  constructor(private readonly prisma: PrismaService) {}

  /** The household's id, or 404 when it isn't this person's. */
  async ownHousehold(householdId: unknown, userId: string): Promise<string> {
    const household = isId(householdId)
      ? await this.prisma.household.findFirst({ where: { id: householdId, userId }, select: { id: true } })
      : null;
    if (!household) throw new NotFoundException('Household not found');
    return household.id;
  }

  /** Which household of this person's holds the record, or 404 when none does. */
  async ownRecord(kind: RecordKind, id: unknown, userId: string): Promise<{ id: string; householdId: string }> {
    const found = await this.find(kind, id, { userId });
    if (!found) throw new NotFoundException(`${KINDS[kind].name} not found`);
    return found;
  }

  /** Whether the household holds the record. For what one record says about another. */
  async holds(householdId: string, kind: RecordKind, id: unknown): Promise<boolean> {
    return (await this.find(kind, id, { id: householdId })) !== null;
  }

  /**
   * The part of a request that may be stored in a record of this kind: its own columns, without
   * the ones that say whose it is. Database instructions such as `household: { connect }` are left out.
   */
  storable<T extends object>(kind: RecordKind, body: T): Omit<T, 'householdId' | 'memberId'> {
    const columns = KINDS[kind].columns;
    const setByServer = kind === 'income' ? [...NOT_FOR_CALLERS, 'memberId'] : NOT_FOR_CALLERS;
    return Object.fromEntries(
      Object.entries(body ?? {}).filter(([name]) => name in columns && !setByServer.includes(name)),
    ) as Omit<T, 'householdId' | 'memberId'>;
  }

  private async find(kind: RecordKind, id: unknown, household: { id?: string; userId?: string }) {
    if (!isId(id)) return null;
    const table = this.prisma[KINDS[kind].table] as any;
    if (kind === 'income') {
      const income = await table.findFirst({
        where: { id, member: { household } },
        select: { id: true, member: { select: { householdId: true } } },
      });
      return income && { id, householdId: income.member.householdId as string };
    }
    const record = await table.findFirst({ where: { id, household }, select: { id: true, householdId: true } });
    return record as { id: string; householdId: string } | null;
  }
}

/** A request body can hold an object where an id belongs, which the database would read as a filter. */
function isId(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/** Tables with a kind of their own, for the test that every household table has one. */
export const TABLES_WITH_ACCESS: readonly string[] = Object.values(KINDS).map((kind) => kind.table);
