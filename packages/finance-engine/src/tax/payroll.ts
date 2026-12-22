import { CPP_RULES, governmentFigures } from '@retiree-plan/shared';

/** One person's earnings from work in a year, and what decides which premiums they pay. */
export interface PayrollInput {
  /** Pay from a job. */
  employment: number;
  /** Net self-employment income. */
  selfEmployment: number;
  /** False once this person stops paying CPP: from 70, or from 65 while drawing it. */
  paysCpp: boolean;
  /** Indexes the earnings ceilings to the year (see calculateTotalTax). Default 1. */
  indexFactor?: number;
  /** Year whose published figures to use. Default: today's (see governmentFigures). */
  year?: number;
}

export interface PayrollResult {
  /** CPP, CPP2 and EI paid by this person. Cash that never reaches the household. */
  total: number;
  /** Part that lowers taxable income: the CPP enhancement, CPP2, and a self-employed person's employer half. */
  deduction: number;
  /** Part that earns a credit at the lowest rate: base CPP and EI. */
  creditAmount: number;
  /** Canada employment amount, for people with a job. */
  employmentAmount: number;
}

/**
 * CPP, CPP2 and EI on a year's earnings. A self-employed person pays both halves of CPP and, by
 * default, no EI. The CPP basic exemption is the same dollar amount every year; the ceilings are
 * indexed. Quebec's QPP, QPIP and lower EI rate are close enough to be treated the same.
 */
export function calculatePayrollContributions(input: PayrollInput): PayrollResult {
  const { cpp, ei, canadaEmploymentAmount } = governmentFigures(input.year);
  const f = input.indexFactor ?? 1;
  const employment = Math.max(0, input.employment);
  const selfEmployment = Math.max(0, input.selfEmployment);
  const earnings = employment + selfEmployment;
  if (earnings <= 0) return { total: 0, deduction: 0, creditAmount: 0, employmentAmount: 0 };

  let deduction = 0;
  let creditAmount = 0;
  if (input.paysCpp) {
    const firstCeiling = cpp.maxPensionableEarnings * f;
    const secondCeiling = cpp.secondMaxPensionableEarnings * f;
    const base = Math.max(0, Math.min(earnings, firstCeiling) - CPP_RULES.basicExemption);
    const second = Math.max(0, Math.min(earnings, secondCeiling) - firstCeiling);
    const enhanced = base * CPP_RULES.enhancedEmployeeRate + second * CPP_RULES.secondEmployeeRate;
    const credited = base * (cpp.employeeRate - CPP_RULES.enhancedEmployeeRate);
    // The self-employed also pay the employer's half, which is all deductible.
    const employerHalf = (enhanced + credited) * (selfEmployment / earnings);
    deduction = enhanced + employerHalf;
    creditAmount = credited;
  }
  creditAmount += Math.min(employment, ei.maxInsurableEarnings * f) * ei.employeeRate;

  return {
    total: deduction + creditAmount,
    deduction,
    creditAmount,
    employmentAmount: Math.min(employment, canadaEmploymentAmount * f),
  };
}
