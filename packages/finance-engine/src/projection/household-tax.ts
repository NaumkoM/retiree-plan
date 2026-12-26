/**
 * The income tax a household pays in a year.
 *
 * Everyone is taxed here, one person at a time: on their own income, in the province they live in
 * that year, with their own credits and OAS clawback, and with pension income split between spouses
 * when that helps. A plan with no members is one person who has all of the household's income
 * (ADR 0026).
 */
import type { Province } from '@retiree-plan/shared';
import { calculateOasBenefit } from '../benefits/government.js';
import { calculateTaxOwed, type TaxResult } from '../tax/canadian-tax.js';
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

/** One person's tax and OAS after `moved` of pension income came from (or went to) their spouse. */
function taxMember(p: MemberTaxInput, moved: number, taxIndex: number, year?: number): MemberTaxResult {
  const income = p.incomeBeforeOas + moved;
  const oas = p.oasGross > 0
    ? calculateOasBenefit({
        startAge: p.oasStartAge,
        yearsOfResidency: p.oasResidencyYears,
        netIncome: income + p.oasGross,
        age: p.age,
        indexFactor: taxIndex,
        year,
      })
    : 0;
  const taxable = Math.max(0, income + oas);
  const t = calculateTaxOwed(taxable, p.province, taxIndex, {
    age: p.age,
    eligiblePensionIncome: Math.max(0, p.eligiblePension + moved),
    payrollCreditAmount: p.payrollCreditAmount,
    employmentAmount: p.employmentAmount,
  }, year);
  return {
    id: p.id,
    taxable,
    oas,
    oasClawback: Math.max(0, p.oasGross - oas),
    tax: t.totalTax,
    federalTax: t.federalTax,
    pensionSplit: moved,
  };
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
  const adults = people.filter((p) => p.adult).sort((a, b) => b.age - a.age).slice(0, 2);
  const unsplit = people.map((p) => taxMember(p, 0, taxIndex, year));
  if (adults.length < 2) return unsplit;
  const [a, b] = adults;
  if (a.eligiblePension <= 0 && b.eligiblePension <= 0) return unsplit;

  // What a split is judged by: the household's tax, less the OAS it keeps. Only the two spouses'
  // tax changes with the split.
  const costWith = (forA: MemberTaxResult, forB: MemberTaxResult) => {
    let cost = 0;
    for (let i = 0; i < people.length; i++) {
      const r = people[i] === a ? forA : people[i] === b ? forB : unsplit[i];
      cost += r.tax - r.oas;
    }
    return cost;
  };
  let bestA = unsplit[people.indexOf(a)];
  let bestB = unsplit[people.indexOf(b)];
  let bestCost = costWith(bestA, bestB);
  let bestFraction = 0;
  // fraction > 0 moves from a to b; < 0 moves from b to a.
  const tryFraction = (f: number) => {
    if (f > PENSION_SPLIT_MAX || f < -PENSION_SPLIT_MAX) return;
    const amount = f >= 0 ? f * a.eligiblePension : -f * b.eligiblePension;
    if (amount <= 0) return;
    const toA = f >= 0 ? -amount : amount;
    const forA = taxMember(a, toA, taxIndex, year);
    const forB = taxMember(b, -toA, taxIndex, year);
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
  return people.map((p, i) => (p === a ? bestA : p === b ? bestB : unsplit[i]));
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
  const amount = (line: IncomeLine, id: string) => (id === WHOLE_HOUSEHOLD ? line.household : line.byMember[id] ?? 0);
  /** Each person with the year's income. RRSP and RRIF draws are eligible pension income from 65. */
  const withIncome = (lines: readonly IncomeLine[]): MemberTaxInput[] => payers.map((p) => {
    let incomeBeforeOas = 0;
    let eligiblePension = p.eligiblePension;
    for (const line of lines) {
      const mine = amount(line, p.id);
      incomeBeforeOas += mine;
      if (line.kind === 'rrspWithdrawal' && p.age >= 65) eligiblePension += mine;
    }
    return { ...p, incomeBeforeOas, eligiblePension };
  });
  const oasGross = payers.reduce((sum, p) => sum + p.oasGross, 0);

  return {
    estimate: (lines) => ({
      taxableIncome: Math.max(0, lines.reduce((sum, l) => sum + l.household, oasGross)),
      tax: withIncome(lines).reduce((sum, p) => sum + calculateTaxOwed(
        Math.max(0, p.incomeBeforeOas + p.oasGross), p.province, taxIndex,
        { age: p.age, eligiblePensionIncome: p.eligiblePension, payrollCreditAmount: p.payrollCreditAmount, employmentAmount: p.employmentAmount },
        year,
      ).totalTax, 0),
    }),
    settle: (lines) => {
      const people = taxMembersWithPensionSplitting(withIncome(lines), taxIndex, year);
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
