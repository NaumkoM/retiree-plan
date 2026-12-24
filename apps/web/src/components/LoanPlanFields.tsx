import { Grid, MenuItem, TextField, Typography } from '@mui/material';
import type { Liability, LoanPlan } from '@retiree-plan/shared';

interface Props {
  loan: Liability;
  plan: LoanPlan;
  onChange: (plan: LoanPlan) => void;
}

/** How a scenario pays down a loan that bought an account (ADR 0021). */
export function LoanPlanFields({ loan, plan, onChange }: Props) {
  const amount = (name: 'payoffAge' | 'annualPayment') => {
    const value = plan[name] === undefined ? loan[name] : plan[name];
    return {
      type: 'number',
      fullWidth: true,
      value: value ?? '',
      onChange: (e: { target: { value: string } }) =>
        onChange({ ...plan, [name]: e.target.value === '' ? null : Math.round(Number(e.target.value)) }),
    };
  };
  return (
    <>
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" fontWeight={600}>{loan.name}</Typography>
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          select fullWidth label="The account's dividends and interest"
          value={plan.payouts ?? 'reinvest'}
          helperText="Taxed every year either way"
          onChange={(e) => onChange({ ...plan, payouts: e.target.value as LoanPlan['payouts'] })}
        >
          <MenuItem value="reinvest">Stay in the account</MenuItem>
          <MenuItem value="repay-loan">Pay down the loan</MenuItem>
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          select fullWidth label="When the account is sold to spend"
          value={plan.whenSold ?? 'repay-share'}
          onChange={(e) => onChange({ ...plan, whenSold: e.target.value as LoanPlan['whenSold'] })}
        >
          <MenuItem value="repay-share">Repay the same share of the loan</MenuItem>
          <MenuItem value="keep-loan">Keep the loan, and deduct less interest</MenuItem>
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          select fullWidth label="Sell the account"
          value={plan.sell ?? 'with-savings'}
          onChange={(e) => onChange({ ...plan, sell: e.target.value as LoanPlan['sell'] })}
        >
          <MenuItem value="with-savings">With other non-registered savings</MenuItem>
          <MenuItem value="last">Last, after every other account</MenuItem>
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          select fullWidth label="TFSA savings once the room is used up"
          value={plan.spareSavings ?? 'invest'}
          helperText="In working years, as far as pay covers them"
          onChange={(e) => onChange({ ...plan, spareSavings: e.target.value as LoanPlan['spareSavings'] })}
        >
          <MenuItem value="invest">Go into a non-registered account</MenuItem>
          <MenuItem value="repay-loan">Pay down the loan</MenuItem>
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 3 }}>
        <TextField label="Clear the loan at age" helperText="Empty: no set age" {...amount('payoffAge')} />
      </Grid>
      <Grid size={{ xs: 12, sm: 3 }}>
        <TextField label="Payments per year" helperText="Empty: interest only" {...amount('annualPayment')} />
      </Grid>
    </>
  );
}
