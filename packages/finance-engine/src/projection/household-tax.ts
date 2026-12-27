/**
 * The income tax a household pays in a year.
 *
 * Everyone is taxed here, one person at a time: on their own income, in the province they live in
 * that year, with their own credits and OAS clawback, and with pension income split between spouses
 * when that helps. A plan with no members is one person who has all of the household's income
 * (ADR 0026).
 */
import type { Province } from '@retiree-plan/shared';
import { prepareOasBenefit } from '../benefits/government.js';
import { prepareTaxOwed, type TaxResult } from '../tax/canadian-tax.js';
import type { CashFlowInput } from './cash-flow.js';

/** Where someone lives at the primary member's age: the household's latest move, or their own province before any. */
export function provinceAt(plan: Pick<CashFlowInput, 'province' | 'provinceChanges'>, age: number, own?: Province): Province {
  let latest: { fromAge: number; province: Province } | undefined;
  for (const move of plan.provinceChanges ?? []) {
    if (move.fromAge <= age && (!latest || move.fromAge > latest.fromAge)) latest = move;
  }
  return latest?.province ?? own ?? plan.province;
}

// ─── One year's taxable income ───────────────────────────────────────────────
// Every income item of a year is recorded once, with the household amount and
// each member's part. The estimate, each person's tax and their OAS clawback are
// all read from the same lines, so a new item (or a fix to one) can't reach some
// of those figures and miss the others.

export type IncomeLineKind =
  | 'other'              // employment and other non-government income
  | 'cpp'
  | 'oas'
  | 'rrspWithdrawal'     // RRSP/RRIF draws, including the RRIF minimum
  | 'rrspDeduction'      // RRSP contributions while working (negative)
  | 'payrollDeduction'   // enhanced CPP and CPP2 paid at work (negative)
  | 'capitalGain'        // taxable part of non-registered and property gains (inclusion applied)
  | 'investmentIncome'   // interest and dividends paid out by the non-registered account
  | 'deductibleInterest'; // interest on money borrowed to invest (negative)

export interface IncomeLine {
  kind: IncomeLineKind;
  household: number;
  byMember: Record<string, number>;
}

/** A household amount split between members by share (missing members get nothing). */
export function sharedLine(kind: IncomeLineKind, amount: number, shares: Record<string, number>): IncomeLine {
  const byMember: Record<string, number> = {};
  // A plain loop: a simulation splits amounts millions of times.
  for (const id in shares) byMember[id] = amount * (shares[id] ?? 0);
  return { kind, household: amount, byMember };
}

/** A line whose members' parts are known directly. */
export function memberLine(kind: IncomeLineKind, household: number, byMember: Record<string, number>): IncomeLine {
  return { kind, household, byMember };
}

/** Share of the most a member can move to a spouse by pension splitting. */
export const PENSION_SPLIT_MAX = 0.5;

/** What is known about a taxpayer's year before savings are drawn on. */
export interface TaxPayer {
  id: string;
  /** Where they live this year (see `provinceAt`). */
  province: Province;
  age: number;
  /** One of the adults who can split pension income. */
  adult: boolean;
  /** Eligible pension income this person could give to a spouse. */
  eligiblePension: number;
  /** OAS before clawback (0 if not started). */
  oasGross: number;
  oasStartAge: number;
  oasResidencyYears?: number;
  /** Base CPP and EI paid this year, for the credit. */
  payrollCreditAmount?: number;
  /** Canada employment amount this person can claim. */
  employmentAmount?: number;
}

export interface MemberTaxInput extends TaxPayer {
  /** Taxable income before OAS and before any pension splitting. */
  incomeBeforeOas: number;
}

export interface MemberTaxResult {
  id: string;
  /** Taxable income after splitting, including OAS. */
  taxable: number;
  oas: number;
  oasClawback: number;
  tax: number;
  federalTax: number;
  /** Positive: income received from the spouse. Negative: income given. */
  pensionSplit: number;
}

/** One person's year with only their income still open: what a simulation asks thousands of times. */
interface PreparedMember {
  payer: TaxPayer;
  oasOn: (netIncome: number) => number;
  taxOn: ReturnType<typeof prepareTaxOwed>;
}

function prepareMember(payer: TaxPayer, taxIndex: number, year?: number): PreparedMember {
  return {
    payer,
    oasOn: payer.oasGross > 0
      ? prepareOasBenefit({
          startAge: payer.oasStartAge, yearsOfResidency: payer.oasResidencyYears, age: payer.age, indexFactor: taxIndex, year,
        })
      : () => 0,
    taxOn: prepareTaxOwed(payer.province, taxIndex, {
      age: payer.age, payrollCreditAmount: payer.payrollCreditAmount, employmentAmount: payer.employmentAmount,
    }, year),
  };
}

/** Income before OAS, and the part of it that is eligible pension income, before any splitting. */
interface MemberIncome {
  incomeBeforeOas: number;
  eligiblePension: number;
}

/** One person's tax and OAS after `moved` of pension income came from (or went to) their spouse. */
function taxMember({ payer, oasOn, taxOn }: PreparedMember, mine: MemberIncome, moved: number): MemberTaxResult {
  const income = mine.incomeBeforeOas + moved;
  const oas = oasOn(income + payer.oasGross);
  const taxable = Math.max(0, income + oas);
  const t = taxOn(taxable, Math.max(0, mine.eligiblePension + moved));
  return {
    id: payer.id,
    taxable,
    oas,
    oasClawback: Math.max(0, payer.oasGross - oas),
    tax: t.totalTax,
    federalTax: t.federalTax,
    pensionSplit: moved,
  };
}

/** The two oldest adults, who can split pension income, by their place in the list. */
function splitters(payers: readonly TaxPayer[]): [number, number] | null {
  const adults = payers.map((_, i) => i).filter((i) => payers[i].adult).sort((a, b) => payers[b].age - payers[a].age);
  return adults.length < 2 ? null : [adults[0], adults[1]];
}

/**
 * Tax each person on their own income, with their own OAS clawback, and
 * split eligible pension income between the two oldest adults when that
 * lowers the household's tax plus clawback. Splitting moves up to half of
 * one spouse's eligible pension income to the other, as the T1032 election
 * allows: registered pension income at any age, RRIF and RRSP annuity
 * income from 65.
 *
 * `taxIndex` indexes the tax brackets and credits, OAS and its clawback
 * threshold, starting from the figures of `year` (see calculateTotalTax).
 */
export function taxMembersWithPensionSplitting(
  people: MemberTaxInput[],
  taxIndex: number,
  year?: number,
): MemberTaxResult[] {
  return taxHousehold(people.map((p) => prepareMember(p, taxIndex, year)), splitters(people), people);
}

function taxHousehold(
  members: readonly PreparedMember[], spouses: [number, number] | null, incomes: readonly MemberIncome[],
): MemberTaxResult[] {
  const results = members.map((m, i) => taxMember(m, incomes[i], 0));
  if (!spouses) return results;
  const [a, b] = spouses;
  if (incomes[a].eligiblePension <= 0 && incomes[b].eligiblePension <= 0) return results;

  // What a split is judged by: the household's tax, less the OAS it keeps. Only the two spouses'
  // tax changes with the split.
  const costWith = (forA: MemberTaxResult, forB: MemberTaxResult) => {
    let cost = 0;
    for (let i = 0; i < results.length; i++) {
      const r = i === a ? forA : i === b ? forB : results[i];
      cost += r.tax - r.oas;
    }
    return cost;
  };
  let bestA = results[a];
  let bestB = results[b];
  let bestCost = costWith(bestA, bestB);
  let bestFraction = 0;
  // fraction > 0 moves from a to b; < 0 moves from b to a.
  const tryFraction = (f: number) => {
    if (f > PENSION_SPLIT_MAX || f < -PENSION_SPLIT_MAX) return;
    const amount = f >= 0 ? f * incomes[a].eligiblePension : -f * incomes[b].eligiblePension;
    if (amount <= 0) return;
    const toA = f >= 0 ? -amount : amount;
    const forA = taxMember(members[a], incomes[a], toA);
    const forB = taxMember(members[b], incomes[b], -toA);
    const cost = costWith(forA, forB);
    if (cost < bestCost - 0.5) {
      bestA = forA;
      bestB = forB;
      bestCost = cost;
      bestFraction = f;
    }
  };
  // Coarse pass in 10% steps, then 2.5% steps around the best.
  for (let i = -5; i <= 5; i++) if (i !== 0) tryFraction(i / 10);
  const centre = bestFraction;
  for (const d of [-0.075, -0.05, -0.025, 0.025, 0.05, 0.075]) tryFraction(Math.round((centre + d) * 1000) / 1000);
  results[a] = bestA;
  results[b] = bestB;
  return results;
}

// ─── The household's year ────────────────────────────────────────────────────

/** The id of the one person a plan without members is taxed as. */
export const WHOLE_HOUSEHOLD = '';

export interface HouseholdTax extends Pick<TaxResult, 'federalTax' | 'provincialTax' | 'totalTax'> {
  /** OAS kept after the clawback. */
  oas: number;
  /** In the order the taxpayers were given. */
  people: MemberTaxResult[];
}

export interface TaxYear {
  /** The year's lines without OAS, taxed before any clawback or pension splitting: a first guess. */
  estimate(lines: readonly IncomeLine[]): { taxableIncome: number; tax: number };
  /** What is owed on the year's lines. They leave OAS out, because it depends on the clawback. */
  settle(lines: readonly IncomeLine[]): HouseholdTax;
}

/** Prepares a year's tax for these people. `taxIndex` starts from the figures of `year`. */
export function prepareTaxYear(payers: readonly TaxPayer[], taxIndex: number, year?: number): TaxYear {
  const members = payers.map((p) => prepareMember(p, taxIndex, year));
  const spouses = splitters(payers);
  /** Each person's income for the year. RRSP and RRIF draws are eligible pension income from 65. */
  const incomesFrom = (lines: readonly IncomeLine[]): MemberIncome[] => payers.map((p) => {
    let incomeBeforeOas = 0;
    let eligiblePension = p.eligiblePension;
    for (const line of lines) {
      const mine = p.id === WHOLE_HOUSEHOLD ? line.household : line.byMember[p.id] ?? 0;
      incomeBeforeOas += mine;
      if (line.kind === 'rrspWithdrawal' && p.age >= 65) eligiblePension += mine;
    }
    return { incomeBeforeOas, eligiblePension };
  });
  const oasGross = payers.reduce((sum, p) => sum + p.oasGross, 0);

  return {
    estimate: (lines) => ({
      taxableIncome: Math.max(0, lines.reduce((sum, l) => sum + l.household, oasGross)),
      tax: incomesFrom(lines).reduce((sum, mine, i) => sum + members[i].taxOn(
        Math.max(0, mine.incomeBeforeOas + payers[i].oasGross), mine.eligiblePension,
      ).totalTax, 0),
    }),
    settle: (lines) => {
      const people = taxHousehold(members, spouses, incomesFrom(lines));
      let oas = 0;
      let totalTax = 0;
      let federalTax = 0;
      for (const p of people) {
        oas += p.oas;
        totalTax += p.tax;
        federalTax += p.federalTax;
      }
      return { oas, totalTax, federalTax, provincialTax: totalTax - federalTax, people };
    },
  };
}
