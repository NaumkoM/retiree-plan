import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Record kinds that belong to a household, directly or through a member. */
export type OwnedKind =
  | 'household'
  | 'member'
  | 'income'
  | 'account'
  | 'expense'
  | 'scenario'
  | 'goal'
  | 'milestone'
  | 'realEstate'
  | 'decisionRecord';

/**
 * Answers "does this signed-in user own the household behind this record?"
 *
 * A record the user does not own is reported exactly like a record that does
 * not exist (404), so ids from other households cannot be probed.
 */
@Injectable()
export class OwnershipService {
  constructor(private prisma: PrismaService) {}

  /** The household id behind a record, or null when the record does not exist. */
  async householdIdOf(kind: OwnedKind, id: string): Promise<string | null> {
    const select = { householdId: true } as const;
    switch (kind) {
      case 'household':
        return id;
      case 'member':
        return (await this.prisma.householdMember.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'income': {
        const income = await this.prisma.incomeSource.findUnique({
          where: { id },
          select: { member: { select } },
        });
        return income?.member.householdId ?? null;
      }
      case 'account':
        return (await this.prisma.account.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'expense':
        return (await this.prisma.expense.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'scenario':
        return (await this.prisma.scenario.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'goal':
        return (await this.prisma.goal.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'milestone':
        return (await this.prisma.milestoneEvent.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'realEstate':
        return (await this.prisma.realEstate.findUnique({ where: { id }, select }))?.householdId ?? null;
      case 'decisionRecord':
        return (await this.prisma.decisionRecord.findUnique({ where: { id }, select }))?.householdId ?? null;
    }
  }

  /** Throws 404 unless the record exists and its household belongs to the user. */
  async assertOwns(userId: string, kind: OwnedKind, id: string): Promise<void> {
    const householdId = await this.householdIdOf(kind, id);
    if (householdId) {
      const household = await this.prisma.household.findFirst({
        where: { id: householdId, userId },
        select: { id: true },
      });
      if (household) return;
    }
    throw new NotFoundException(`${kind} ${id} not found`);
  }
}
