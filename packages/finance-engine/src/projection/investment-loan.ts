/**
 * Money borrowed to invest, together with the account it bought (ADR 0021).
 *
 * The account's value, cost and payouts are followed apart from the household's other
 * non-registered savings, because the gain on a sale and the share of the loan that goes with it
 * depend on this account alone. Both change with the markets, so a simulation steps them in every
 * trial. Units don't matter: "units sold / units held" is the same share as value sold / value held.
 */

/** The account a loan bought. Its value is part of the plan's `nonRegBalance`. */
export interface LoanInvestment {
  /** What the account is worth today. */
  value: number;
  /** What it cost, for the gain on a sale. Defaults to `value`. */
  costBasis?: number;
  /** Interest and dividends it pays out each year, as a share of its value. Defaults to the plan's `nonRegIncomeYield`. */
  incomeYield?: number;
  /** Where the payouts go: back into the account (default), or onto the loan until it is gone. They are taxed either way. */
  payouts?: 'reinvest' | 'repay-loan';
  /**
   * What a sale for spending does to the loan. 'repay-share' (default) repays the same share of the
   * loan as the share of the account sold, which keeps the rest of the interest deductible.
   * 'keep-loan' repays nothing, and the interest on that share is no longer deductible.
   */
  whenSold?: 'repay-share' | 'keep-loan';
  /** When it is sold for spending: along with other non-registered savings (default), or after every other account. */
  sell?: 'with-savings' | 'last';
  /**
   * Where TFSA savings go in a working year once the TFSA room is used up (ADR 0024): into other
   * non-registered savings (default), or onto the loan until it is gone.
   */
  spareSavings?: 'invest' | 'repay-loan';
}

/** The parts of a debt these rules read. */
export interface InvestmentLoanTerms {
  interestRate: number;
  annualPayment?: number;
  payoffAge?: number;
  interestDeductible?: boolean;
  investment: LoanInvestment;
}

export interface InvestmentLoanState {
  owed: number;
  value: number;
  cost: number;
  /** Share of the loan still tied to the account, so still deductible. */
  deductibleShare: number;
}

export interface InvestmentLoanYear {
  /** Paid from the household's cash, `payoff` included. */
  payment: number;
  /** The part of `payment` that clears the loan early, when the account could not. */
  payoff: number;
  interest: number;
  deductibleInterest: number;
  /** Payouts, taxed this year wherever they went. */
  income: number;
  repaidFromPayouts: number;
  /** Repaid by selling part of the account to clear the loan. */
  repaidFromSale: number;
  /** Gain on that sale, before the inclusion rate. */
  gain: number;
  taxDrag: number;
}

export function openInvestmentLoan(balance: number, investment: LoanInvestment): InvestmentLoanState {
  return {
    owed: Math.max(0, balance),
    value: Math.max(0, investment.value),
    cost: Math.max(0, investment.costBasis ?? investment.value),
    deductibleShare: 1,
  };
}

/**
 * One year before any sale for spending: interest and the regular payment, growth, payouts, and at
 * the payoff age a sale that clears the loan. Changes `state`.
 */
export function stepInvestmentLoan(
  loan: InvestmentLoanTerms,
  state: InvestmentLoanState,
  year: { age: number; returnRate: number; taxDragRate: number; incomeYield: number },
): InvestmentLoanYear {
  const interestCharged = state.owed * Math.max(0, loan.interestRate);
  const owed = state.owed + interestCharged;
  const regular = Math.min(loan.annualPayment != null ? Math.max(0, loan.annualPayment) : interestCharged, owed);
  const interest = Math.min(regular, interestCharged);
  state.owed = owed - regular;

  const growth = state.value * year.returnRate;
  const taxDrag = Math.max(0, growth) * year.taxDragRate;
  const income = state.value * Math.max(0, loan.investment.incomeYield ?? year.incomeYield);
  state.value = Math.max(0, state.value + growth - taxDrag);

  const repaidFromPayouts = loan.investment.payouts === 'repay-loan' ? Math.min(income, state.owed, state.value) : 0;
  state.owed -= repaidFromPayouts;
  state.value -= repaidFromPayouts;
  // Payouts that stay in the account buy more of it, which raises its cost.
  state.cost += income - repaidFromPayouts;

  let repaidFromSale = 0;
  let gain = 0;
  let payoff = 0;
  if (loan.payoffAge != null && year.age >= loan.payoffAge && state.owed > 0) {
    repaidFromSale = Math.min(state.owed, state.value);
    gain = sell(state, repaidFromSale);
    payoff = state.owed - repaidFromSale;
    state.owed = 0;
  }
  return {
    payment: regular + payoff,
    payoff,
    interest,
    deductibleInterest: loan.interestDeductible ? interest * state.deductibleShare : 0,
    income,
    repaidFromPayouts,
    repaidFromSale,
    gain,
    taxDrag,
  };
}

/** Takes `amount` out of the account and returns the gain on it. The cost falls in proportion. */
function sell(state: InvestmentLoanState, amount: number): number {
  if (!(amount > 0 && state.value > 0)) return 0;
  const share = Math.min(1, amount / state.value);
  const cost = state.cost * share;
  state.cost -= cost;
  state.value = Math.max(0, state.value - amount);
  return Math.max(0, amount - cost);
}

/** The most the account can give the household to spend: what a full sale leaves after its share of the loan. */
export function spendableFrom(loan: InvestmentLoanTerms, state: InvestmentLoanState): number {
  return loan.investment.whenSold === 'keep-loan' ? state.value : Math.max(0, state.value - state.owed);
}

/**
 * Sells enough of the account to give the household `needed`, at most `spendableFrom`. Returns the
 * state after it, leaving `state` as it was: a year is settled by trying several amounts.
 */
export function sellForSpending(
  loan: InvestmentLoanTerms,
  state: InvestmentLoanState,
  needed: number,
): { state: InvestmentLoanState; received: number; repaid: number; gain: number } {
  const spendable = spendableFrom(loan, state);
  const received = Math.min(Math.max(0, needed), spendable);
  if (received <= 0) return { state, received: 0, repaid: 0, gain: 0 };
  const share = received / spendable;
  const sold = state.value * share;
  const after = { ...state };
  const gain = sell(after, sold);
  const repaid = loan.investment.whenSold === 'keep-loan' ? 0 : state.owed * share;
  after.owed -= repaid;
  if (loan.investment.whenSold === 'keep-loan') after.deductibleShare *= 1 - share;
  return { state: after, received, repaid, gain };
}
