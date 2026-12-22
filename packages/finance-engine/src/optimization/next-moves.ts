/**
 * Best next moves
 *
 * Tries each change a household could make (when to start CPP and OAS, the order savings are
 * used in, paying off a debt, using TFSA room, working a year longer) by running the whole
 * projection with it, and ranks them by the real difference. Moves overlap, so the caller
 * passes the ones already accepted and the rest are measured on top of those.
 */
import type { Province, WithdrawalStrategyId } from '@retiree-plan/shared';
import { CAPITAL_GAINS_INCLUSION_RATE, CPP_FIGURES, WITHDRAWAL_STRATEGY_IDS } from '@retiree-plan/shared';
import {
  firstShortfallYearIndex,
  incomeSourceEndAge,
  resolveReturnRate,
  runCashFlowProjection,
  type CashFlowInput,
  type MemberDescriptor,
} from '../projection/cash-flow.js';
import { calculateTotalTax, TAX_TABLE_YEAR } from '../tax/canadian-tax.js';
import { afterTaxEstateOf } from './withdrawal-optimizer.js';

type Years = ReturnType<typeof runCashFlowProjection>;

/** Improvements smaller than this, in today's dollars, are not worth acting on. */
const WORTH_DOING = 1_000;
/** Cash a move leaves alone: half a year of spending. */
const RESERVE_YEARS = 0.5;
/** The checks each move is put through: returns this much lower, and this many years longer. */
const LOWER_RETURN = 0.01;
const LONGER_LIFE_YEARS = 5;
/** How much of today's retirement spending the "spend less" move cuts, in percent. */
const SPENDING_STEP = 5;
const OLDEST_PENSION_START = 70;

export interface NextMovesOptions {
  /** Ids of the moves already accepted, in the order they were accepted. */
  accepted?: readonly string[];
  /** TFSA room of each member, by id. Without it no TFSA move is offered. */
  tfsaRoom?: Readonly<Record<string, number>>;
}

/** What a plan comes to. Every amount is in today's dollars. */
export interface PlanOutcome {
  /** What is left at the end of the plan after the final tax bill. */
  afterTaxEstate: number;
  /** Spending the plan can't pay for, added up over every year. */
  unpaidSpending: number;
  /** First age at which the plan runs short, or null when it never does. */
  firstShortfallAge: number | null;
  lifetimeTax: number;
  /** CPP and OAS received, after any OAS clawback. */
  governmentBenefits: number;
  debtInterest: number;
}

/** One year of a plan, in today's dollars. */
export interface PlanYear {
  year: number;
  age: number;
  netWorth: number;
  income: number;
  tax: number;
  spending: number;
}

export interface NextMove {
  id: string;
  title: string;
  /** What the household would do. */
  detail: string;
  /** What the move costs them that the numbers don't show, or null. */
  caution: string | null;
  /** True when the move changes how they live (working longer, spending less). */
  lifestyle: boolean;
  /** The plan with this move, on top of the accepted ones. */
  outcome: PlanOutcome;
  /** `outcome` less the current plan's. */
  difference: Omit<PlanOutcome, 'firstShortfallAge'>;
  /** Whether the move still helps when things go differently. */
  stillHelps: { lowerReturns: boolean; longerLife: boolean };
  years: PlanYear[];
}

export interface AcceptedMove {
  id: string;
  title: string;
  /** What this move added when it was put on top of the ones before it. */
  difference: Omit<PlanOutcome, 'firstShortfallAge'>;
}

export interface NextMovesResult {
  /** The plan as stored. */
  plan: PlanOutcome;
  /** The plan with every accepted move. */
  current: PlanOutcome;
  currentYears: PlanYear[];
  accepted: AcceptedMove[];
  /** Best first. Only moves that improve the current plan are listed. */
  moves: NextMove[];
  /** Moves the household can't pay for now. */
  outOfReach: { title: string; reason: string }[];
}

/** An accepted id that names no move for this household. */
export class UnknownMoveError extends Error {
  constructor(id: string) {
    super(`Unknown move: ${id}`);
    this.name = 'UnknownMoveError';
  }
}

interface Context {
  /** The stored plan, before any move. */
  plan: CashFlowInput;
  tfsaRoom: Readonly<Record<string, number>>;
}

interface Change {
  input: CashFlowInput;
  title: string;
  detail: string;
  caution?: string;
  /** Set when the household can't pay for the move. */
  outOfReach?: string;
}

/**
 * One kind of change. A move's id is `kind:subject:value`; two moves with the same kind and
 * subject replace each other, and only the best value of each is offered.
 */
interface MoveKind {
  lifestyle?: boolean;
  /** The `subject:value` pairs worth trying on this plan. */
  candidates(input: CashFlowInput, context: Context): string[];
  /** The plan with the change, or null when the pair means nothing for it. */
  apply(input: CashFlowInput, subject: string, value: string, context: Context): Change | null;
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`;
const agesFrom = (first: number, last: number) =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
const inRange = (value: string, first: number, last: number): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n >= first && n <= last ? n : null;
};

const ageOf = (m: MemberDescriptor, input: CashFlowInput) => m.currentAge ?? input.currentAge;
const adultsOf = (input: CashFlowInput) => (input.members ?? []).filter((m) => ageOf(m, input) >= 18);
/** Members carry their own ages, so each has their own CPP and OAS. */
const isPerPerson = (input: CashFlowInput) => (input.members ?? []).some((m) => m.currentAge != null);
const retirementAgeOf = (m: MemberDescriptor, input: CashFlowInput) => m.retirementAge ?? input.retirementAge;

const updateMember = (input: CashFlowInput, id: string, change: Partial<MemberDescriptor>): CashFlowInput => ({
  ...input,
  members: input.members?.map((m) => (m.id === id ? { ...m, ...change } : m)),
});

/** Subject used when the plan treats the household as one person. */
const HOUSEHOLD = 'household';

/** Delaying or advancing a government pension, for one adult. */
function pensionStart(
  field: 'cppStartAge' | 'oasStartAge',
  name: 'CPP' | 'OAS',
  earliest: number,
): MoveKind {
  const find = (input: CashFlowInput, subject: string) => {
    if (!isPerPerson(input)) {
      return subject === HOUSEHOLD ? { whose: '', age: input.currentAge, start: input[field] } : null;
    }
    const m = adultsOf(input).find((a) => a.id === subject);
    return m ? { whose: `${m.name}'s `, age: ageOf(m, input), start: m[field] ?? input[field] } : null;
  };
  return {
    candidates(input) {
      const subjects = isPerPerson(input) ? adultsOf(input).map((m) => m.id) : [HOUSEHOLD];
      return subjects.flatMap((subject) => {
        const who = find(input, subject);
        // A pension already being paid can't be moved.
        if (!who || who.age >= who.start) return [];
        return agesFrom(Math.max(earliest, who.age), OLDEST_PENSION_START)
          .filter((age) => age !== who.start)
          .map((age) => `${subject}:${age}`);
      });
    },
    apply(input, subject, value) {
      const who = find(input, subject);
      const start = inRange(value, earliest, OLDEST_PENSION_START);
      if (!who || start == null || who.age > start) return null;
      const later = start > who.start;
      return {
        input: isPerPerson(input) ? updateMember(input, subject, { [field]: start }) : { ...input, [field]: start },
        title: `Start ${who.whose}${name} at ${start}`,
        detail: `The plan starts it at ${who.start}. Starting ${later ? 'later raises' : 'earlier lowers'} every payment for life.`,
        caution: later
          ? 'Savings pay for the years before it starts. It pays off only with a long enough life.'
          : 'The smaller payment lasts for life, which hurts most in a very long one.',
      };
    },
  };
}

const ORDER_NAMES: Record<Exclude<WithdrawalStrategyId, 'custom'>, [title: string, detail: string]> = {
  'oas-optimized': [
    'Draw RRSPs only up to the OAS clawback line',
    'Take RRSP money up to the income where OAS starts to be clawed back, then use the other accounts.',
  ],
  'rrsp-first': ['Spend RRSPs first', 'Pay for retirement from RRSPs before the other accounts, so less is taxed later.'],
  'tfsa-last': ['Keep the TFSA for last', 'Use RRSPs and non-registered money first, so the TFSA keeps growing tax-free.'],
  'non-reg-first': ['Spend non-registered savings first', 'Use non-registered money before the RRSP and the TFSA.'],
  proportional: ['Draw evenly from every account', 'Take from each account in proportion to its balance every year.'],
};

/** Half a year of the stored plan's spending, which stays in cash. */
function cashReserve(input: CashFlowInput): number {
  const spending = input.expenseEntries?.length
    ? input.expenseEntries
        .filter((e) => input.currentAge >= (e.startAge ?? 0) && input.currentAge <= (e.endAge ?? input.endAge))
        .reduce((sum, e) => sum + e.annualAmount, 0)
    : input.annualExpenses;
  return spending * RESERVE_YEARS;
}

const spareCash = (input: CashFlowInput) => Math.max(0, (input.cashBalance ?? 0) - cashReserve(input));

/** Tax this year on selling part of the non-registered account, on top of the year's income. */
function taxOnSale(input: CashFlowInput, amount: number): number {
  const cost = input.nonRegInitialAcb ?? input.nonRegBalance;
  const gain = amount * Math.max(0, 1 - cost / input.nonRegBalance);
  if (gain <= 0) return 0;
  const thisYear = runCashFlowProjection({ ...input, endAge: input.currentAge })[0];
  const index = Math.pow(1 + input.inflationRate, Math.max(0, thisYear.year - TAX_TABLE_YEAR));
  const extraTax = (income: number, taxable: number, province: Province) =>
    calculateTotalTax(income + taxable, province, index).totalTax - calculateTotalTax(income, province, index).totalTax;
  const adults = adultsOf(input);
  if (adults.length === 0) {
    return extraTax(thisYear.totalIncome, gain * CAPITAL_GAINS_INCLUSION_RATE, input.province);
  }
  const shares = (input.memberTypeShareTimeline ?? [])
    .filter((s) => s.effectiveYear <= thisYear.year)
    .sort((a, b) => a.effectiveYear - b.effectiveYear);
  return adults.reduce((sum, m) => {
    const share = shares.filter((s) => s.memberId === m.id).pop()?.nonRegShare ?? 1 / adults.length;
    const income = thisYear.memberBreakdown?.find((b) => b.memberId === m.id)?.income ?? 0;
    return sum + extraTax(income, gain * share * CAPITAL_GAINS_INCLUSION_RATE, m.province);
  }, 0);
}

const KINDS: Record<string, MoveKind> = {
  cpp: pensionStart('cppStartAge', 'CPP', CPP_FIGURES.earliestStartAge),
  oas: pensionStart('oasStartAge', 'OAS', 65),

  /** Which account pays for retirement first. */
  order: {
    candidates: (input) =>
      WITHDRAWAL_STRATEGY_IDS.filter((id) => id !== 'custom' && id !== (input.withdrawalStrategy ?? 'oas-optimized'))
        .map((id) => `${HOUSEHOLD}:${id}`),
    apply(input, _subject, value) {
      const names = ORDER_NAMES[value as keyof typeof ORDER_NAMES];
      if (!names) return null;
      return {
        input: { ...input, withdrawalStrategy: value as WithdrawalStrategyId },
        title: names[0],
        detail: names[1],
      };
    },
  },

  /** Drawing down RRSPs early by turning them into RRIFs before 71. */
  rrif: {
    candidates(input) {
      if (input.rrspBalance <= 0 && !input.rrspContribution) return [];
      const adults = adultsOf(input);
      const oldest = Math.max(input.currentAge, ...adults.map((m) => ageOf(m, input)));
      const planned = input.rrifConversionAge ?? 71;
      return agesFrom(Math.max(60, input.retirementAge, oldest), 71)
        .filter((age) => age !== planned)
        .map((age) => `${HOUSEHOLD}:${age}`);
    },
    apply(input, _subject, value) {
      const age = inRange(value, 55, 71);
      if (age == null) return null;
      return {
        input: { ...input, rrifConversionAge: age },
        title: `Turn RRSPs into RRIFs at ${age}`,
        detail: `Draws them down from ${age} instead of ${input.rrifConversionAge ?? 71}, while tax rates are lower. From 65 a couple can also split the income.`,
        caution: 'Money must then come out every year, needed or not.',
      };
    },
  },

  /** Paying a debt off this year. */
  debt: {
    candidates: (input) =>
      (input.liabilities ?? []).flatMap((d, i) =>
        d.balance > 0 && !(d.payoffAge != null && d.payoffAge <= input.currentAge) ? [`${i}:now`] : [],
      ),
    apply(input, subject, value) {
      const index = Number(subject);
      const debt = input.liabilities?.[index];
      if (!debt || value !== 'now') return null;
      const next: CashFlowInput = {
        ...input,
        liabilities: input.liabilities!.map((d, i) => (i === index ? { ...d, payoffAge: input.currentAge } : d)),
      };
      const available = spareCash(input) + input.nonRegBalance + input.tfsaBalance;
      const short = () => {
        if (available < debt.balance) return true;
        const [before] = runCashFlowProjection({ ...input, endAge: input.currentAge });
        const [after] = runCashFlowProjection({ ...next, endAge: input.currentAge });
        return after.netCashFlow < Math.min(0, before.netCashFlow) - 1 || after.rrspWithdrawal > before.rrspWithdrawal + 1;
      };
      return {
        input: next,
        title: `Pay off ${debt.name ?? 'the debt'} this year`,
        detail: `Uses ${money(debt.balance)} of cash, non-registered savings and then TFSA money, and ends interest at ${(debt.interestRate * 100).toFixed(2)}%.`,
        caution: 'Money used to pay a debt is no longer there for an emergency.',
        ...(short()
          ? { outOfReach: `It needs ${money(debt.balance)}, more than the savings outside RRSPs can pay after tax and a cash reserve.` }
          : {}),
      };
    },
  },

  /** Moving money that is taxed every year, or at sale, into unused TFSA room. */
  tfsa: {
    candidates: () => [`${HOUSEHOLD}:room`],
    apply(input, _subject, value, { plan, tfsaRoom }) {
      const adults = adultsOf(input);
      const planned = input.currentAge < input.retirementAge ? input.tfsaContribution ?? 0 : 0;
      const room = adults.reduce((sum, m) => sum + Math.max(0, tfsaRoom[m.id] ?? 0), 0) - planned;
      if (value !== 'room' || room <= 0 || input.tfsaBalance !== plan.tfsaBalance) return null;
      const fromCash = Math.min(room, spareCash(input));
      const fromNonReg = Math.min(room - fromCash, input.nonRegBalance * 0.8);
      const amount = fromCash + fromNonReg;
      if (amount < WORTH_DOING) return null;
      const tax = fromNonReg > 0 ? taxOnSale(input, fromNonReg) : 0;
      const nonRegBalance = Math.max(0, input.nonRegBalance - fromNonReg - tax);
      const cost = input.nonRegInitialAcb ?? input.nonRegBalance;
      const sources = [
        ...(fromCash >= 1 ? [`${money(fromCash)} of spare cash`] : []),
        ...(fromNonReg >= 1 ? [`${money(fromNonReg)} of non-registered savings`] : []),
      ].join(' and ');
      return {
        input: {
          ...input,
          cashBalance: (input.cashBalance ?? 0) - fromCash,
          tfsaBalance: input.tfsaBalance + amount,
          nonRegBalance,
          ...(input.nonRegBalance > 0 ? { nonRegInitialAcb: cost * (nonRegBalance / input.nonRegBalance) } : {}),
        },
        title: `Move ${money(amount)} into TFSAs`,
        detail: `Uses ${sources} to fill unused room${tax >= 1 ? `, after about ${money(tax)} of tax on the gain` : ''}.`,
        ...(fromCash >= 1 ? { caution: 'Cash put into investments can fall in value.' } : {}),
      };
    },
  },

  /** Investing cash the household doesn't need close at hand. */
  cash: {
    candidates: () => [`${HOUSEHOLD}:invest`],
    apply(input, _subject, value) {
      const amount = spareCash(input);
      if (value !== 'invest' || amount < WORTH_DOING) return null;
      return {
        input: {
          ...input,
          cashBalance: (input.cashBalance ?? 0) - amount,
          nonRegBalance: input.nonRegBalance + amount,
          nonRegInitialAcb: (input.nonRegInitialAcb ?? input.nonRegBalance) + amount,
        },
        title: `Invest ${money(amount)} of spare cash`,
        detail: `Keeps ${money(cashReserve(input))}, half a year of spending, in the bank.`,
        caution: 'Investments can fall in value; cash does not.',
      };
    },
  },

  /** Investing each year's leftover money instead of leaving it in the bank. */
  surplus: {
    candidates: (input) => (input.investSurplus ? [] : [`${HOUSEHOLD}:invest`]),
    apply(input, _subject, value) {
      if (value !== 'invest') return null;
      return {
        input: { ...input, investSurplus: true },
        title: 'Invest what is left over each year',
        detail: 'The plan leaves money you neither spend nor save on purpose in the bank. This invests it in the non-registered account.',
        caution: 'It works only if the money really is invested every year, and investments can fall in value.',
      };
    },
  },

  /** Working one more year. */
  work: {
    lifestyle: true,
    candidates: (input) =>
      adultsOf(input).flatMap((m) => {
        const stop = retirementAgeOf(m, input);
        return ageOf(m, input) < stop && stop < 75 && worksUntilRetirement(m, input) ? [`${m.id}:${stop + 1}`] : [];
      }),
    apply(input, subject, value) {
      const m = adultsOf(input).find((a) => a.id === subject);
      const until = inRange(value, 19, 75);
      if (!m || until == null || ageOf(m, input) >= until) return null;
      const from = retirementAgeOf(m, input);
      // The member with no retirement age of their own is the one the plan's age belongs to.
      const pensionWaits = input.memberIncomeSources?.some(
        (src) => src.memberId === m.id && !isWork(src.type) && src.startAge === from,
      );
      const next = m.retirementAge == null ? { ...input, retirementAge: until } : updateMember(input, m.id, { retirementAge: until });
      return {
        input: {
          ...next,
          memberIncomeSources: input.memberIncomeSources?.map((src) => {
            if (src.memberId !== m.id) return src;
            // Pay with an end age at retirement, and a pension that starts then, move with it.
            if (isWork(src.type) && src.endAge != null && (src.endAge === from || src.endAge === from - 1)) {
              return { ...src, endAge: src.endAge + (until - from) };
            }
            return !isWork(src.type) && src.startAge === from ? { ...src, startAge: until } : src;
          }),
        },
        title: `${m.name} works until ${until}`,
        detail: `The plan has ${m.name} retiring at ${from}. Another year brings pay and saving, and one year less to pay for.`,
        ...(pensionWaits
          ? { caution: 'The pension that starts at retirement waits too, with no increase counted for the extra service.' }
          : {}),
      };
    },
  },

  /** Spending a little less in retirement. */
  spend: {
    lifestyle: true,
    candidates(input, { plan }) {
      const share = spendingShare(input, plan);
      return share > 70 ? [`${HOUSEHOLD}:${share - SPENDING_STEP}`] : [];
    },
    apply(input, _subject, value, { plan }) {
      const percent = inRange(value, 50, 99);
      if (percent == null) return null;
      const from = Math.max(input.currentAge, plan.retirementAge);
      const phases = plan.spendingPhases ?? [];
      const inEffect = [...phases].sort((a, b) => b.fromAge - a.fromAge).find((p) => p.fromAge <= from)?.factor ?? 1;
      const cut = percent / 100;
      return {
        input: {
          ...input,
          spendingPhases: [
            ...phases.filter((p) => p.fromAge < from),
            { fromAge: from, factor: inEffect * cut },
            ...phases.filter((p) => p.fromAge > from).map((p) => ({ ...p, factor: p.factor * cut })),
          ],
        },
        title: `Spend ${100 - percent}% less in retirement`,
        detail: `Lowers every year's spending from age ${from} by ${100 - percent}% of the plan.`,
      };
    },
  },
};

const isWork = (type: string | undefined) => {
  const name = (type ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return name === '' || name === 'EMPLOYMENT' || name === 'SELF_EMPLOYMENT';
};

/** Whether the plan gives this person pay up to their retirement age. */
function worksUntilRetirement(m: MemberDescriptor, input: CashFlowInput): boolean {
  const stop = retirementAgeOf(m, input);
  return (input.memberIncomeSources ?? []).some(
    (src) => src.memberId === m.id && isWork(src.type) && src.annualAmount > 0
      && incomeSourceEndAge(src, stop, input.endAge) >= stop - 1
      && (src.startAge ?? 0) < stop,
  );
}

/** Retirement spending as a percentage of the stored plan's. */
function spendingShare(input: CashFlowInput, plan: CashFlowInput): number {
  const from = Math.max(input.currentAge, plan.retirementAge);
  const factor = (phases: CashFlowInput['spendingPhases']) =>
    [...(phases ?? [])].sort((a, b) => b.fromAge - a.fromAge).find((p) => p.fromAge <= from)?.factor ?? 1;
  const before = factor(plan.spendingPhases);
  return before > 0 ? Math.round((factor(input.spendingPhases) / before) * 100) : 0;
}

/** Splits `kind:subject:value`. The subject may be any id, so only the ends are fixed. */
function parseId(id: string): { kind: string; subject: string; value: string } | null {
  const match = /^([a-z]+):(.+):([^:]+)$/.exec(id);
  if (!match || !Object.hasOwn(KINDS, match[1])) return null;
  return { kind: match[1], subject: match[2], value: match[3] };
}

const groupOf = (id: string) => id.slice(0, id.lastIndexOf(':'));

function applyMove(input: CashFlowInput, id: string, context: Context): Change | null {
  const parsed = parseId(id);
  return parsed ? KINDS[parsed.kind].apply(input, parsed.subject, parsed.value, context) : null;
}

const realFactor = (input: CashFlowInput, age: number) => Math.pow(1 + input.inflationRate, input.currentAge - age);

function outcomeOf(input: CashFlowInput, years: Years): PlanOutcome {
  const total = (amount: (y: Years[number]) => number) =>
    Math.round(years.reduce((sum, y) => sum + amount(y) * realFactor(input, y.age), 0));
  const last = years[years.length - 1];
  const short = firstShortfallYearIndex(years);
  return {
    afterTaxEstate: last ? Math.round(afterTaxEstateOf(last, input) * realFactor(input, last.age)) : 0,
    unpaidSpending: total((y) => (y.netCashFlow < -1 ? -y.netCashFlow : 0)),
    firstShortfallAge: short === -1 ? null : years[short].age,
    lifetimeTax: total((y) => y.totalTax),
    governmentBenefits: total((y) => y.cppIncome + y.oasIncome),
    debtInterest: total((y) => y.debtInterest ?? 0),
  };
}

function planYears(input: CashFlowInput, years: Years): PlanYear[] {
  return years.map((y) => {
    const real = (n: number) => Math.round(n * realFactor(input, y.age));
    return {
      year: y.year,
      age: y.age,
      netWorth: real(y.totalNetWorth),
      income: real(y.totalIncome),
      tax: real(y.totalTax),
      spending: real(y.expenses),
    };
  });
}

function differenceOf(after: PlanOutcome, before: PlanOutcome): NextMove['difference'] {
  return {
    afterTaxEstate: after.afterTaxEstate - before.afterTaxEstate,
    unpaidSpending: after.unpaidSpending - before.unpaidSpending,
    lifetimeTax: after.lifetimeTax - before.lifetimeTax,
    governmentBenefits: after.governmentBenefits - before.governmentBenefits,
    debtInterest: after.debtInterest - before.debtInterest,
  };
}

/**
 * Sorts the better difference first: covering more of the spending comes before leaving more
 * behind, because an estate is no use to a household that ran out of money on the way.
 */
function betterFirst(a: NextMove['difference'], b: NextMove['difference']): number {
  const unpaid = a.unpaidSpending - b.unpaidSpending;
  return Math.abs(unpaid) >= WORTH_DOING ? unpaid : b.afterTaxEstate - a.afterTaxEstate;
}

function helps(d: NextMove['difference'], atLeast = WORTH_DOING): boolean {
  if (d.unpaidSpending <= -atLeast) return true;
  return d.unpaidSpending < WORTH_DOING && d.afterTaxEstate >= atLeast;
}

/** The same plan with every year's return lower. */
function withLowerReturns(input: CashFlowInput): CashFlowInput {
  return {
    ...input,
    yearlyReturnRates: agesFrom(input.currentAge, input.endAge).map((age, i) =>
      (input.yearlyReturnRates?.[i] ?? resolveReturnRate(age, input.nominalReturnRate, input.glidePathSteps)) - LOWER_RETURN),
  };
}

const withLongerLife = (input: CashFlowInput): CashFlowInput => ({ ...input, endAge: input.endAge + LONGER_LIFE_YEARS });

/**
 * Runs every move on the plan with the accepted ones in place, and returns those that improve
 * it, best first. Throws `UnknownMoveError` for an accepted id that means nothing here.
 */
export function findNextMoves(plan: CashFlowInput, options: NextMovesOptions = {}): NextMovesResult {
  const context: Context = { plan, tfsaRoom: options.tfsaRoom ?? {} };
  const evaluate = (input: CashFlowInput) => outcomeOf(input, runCashFlowProjection(input));

  // A later choice for the same thing (CPP at 68 after CPP at 70) replaces the earlier one.
  const chosen = new Map<string, string>();
  for (const id of options.accepted ?? []) {
    chosen.delete(groupOf(id));
    chosen.set(groupOf(id), id);
  }

  const planOutcome = evaluate(plan);
  let input = plan;
  let current = planOutcome;
  const accepted: AcceptedMove[] = [];
  for (const id of chosen.values()) {
    const change = applyMove(input, id, context);
    if (!change) throw new UnknownMoveError(id);
    const outcome = evaluate(change.input);
    accepted.push({ id, title: change.title, difference: differenceOf(outcome, current) });
    input = change.input;
    current = outcome;
  }
  const currentYears = planYears(input, runCashFlowProjection(input));

  type Found = { id: string; change: Change; lifestyle: boolean; years: Years; outcome: PlanOutcome; difference: NextMove['difference'] };
  const bestOfGroup = new Map<string, Found>();
  const outOfReach: NextMovesResult['outOfReach'] = [];
  for (const [kind, move] of Object.entries(KINDS)) {
    for (const candidate of move.candidates(input, context)) {
      const id = `${kind}:${candidate}`;
      const change = applyMove(input, id, context);
      if (!change) continue;
      const years = runCashFlowProjection(change.input);
      const outcome = outcomeOf(change.input, years);
      const difference = differenceOf(outcome, current);
      if (!helps(difference)) continue;
      if (change.outOfReach) {
        outOfReach.push({ title: change.title, reason: change.outOfReach });
        continue;
      }
      const best = bestOfGroup.get(groupOf(id));
      if (!best || betterFirst(difference, best.difference) < 0) {
        bestOfGroup.set(groupOf(id), { id, change, lifestyle: move.lifestyle ?? false, years, outcome, difference });
      }
    }
  }

  const lowerBefore = evaluate(withLowerReturns(input));
  const longerBefore = evaluate(withLongerLife(input));
  const moves = [...bestOfGroup.values()]
    .sort((a, b) => betterFirst(a.difference, b.difference))
    .map(({ id, change, lifestyle, years, outcome, difference }): NextMove => ({
      id,
      title: change.title,
      detail: change.detail,
      caution: change.caution ?? null,
      lifestyle,
      outcome,
      difference,
      stillHelps: {
        lowerReturns: helps(differenceOf(evaluate(withLowerReturns(change.input)), lowerBefore), 1),
        longerLife: helps(differenceOf(evaluate(withLongerLife(change.input)), longerBefore), 1),
      },
      years: planYears(change.input, years),
    }));

  return { plan: planOutcome, current, currentYears, accepted, moves, outOfReach };
}
