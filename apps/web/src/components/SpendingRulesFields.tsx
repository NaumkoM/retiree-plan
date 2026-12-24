import { FormControlLabel, Grid, Switch, TextField, Typography } from '@mui/material';
import type { SpendingRulesPlan } from '@retiree-plan/shared';

interface Props {
  rules: SpendingRulesPlan;
  onChange: (rules: SpendingRulesPlan) => void;
}

/** When a scenario spends less in retirement (ADR 0022). */
export function SpendingRulesFields({ rules, onChange }: Props) {
  const { badMarkets, later } = rules;
  const percent = (value: number, max: number, set: (share: number) => void) => ({
    type: 'number',
    fullWidth: true,
    value: Math.round(value * 100),
    slotProps: { htmlInput: { min: 1, max } },
    onChange: (e: { target: { value: string } }) => set(Math.min(max, Math.max(1, Math.round(Number(e.target.value)))) / 100),
  });
  return (
    <>
      <Grid size={{ xs: 12 }}>
        <FormControlLabel
          control={
            <Switch
              checked={badMarkets != null}
              onChange={(e) => onChange({ ...rules, badMarkets: e.target.checked ? { cut: 0.1, below: 0.75 } : null })}
            />
          }
          label="Spend less while savings are low"
        />
      </Grid>
      {badMarkets && (
        <>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              label="Spend this much less (%)"
              helperText="Loan payments are never cut"
              {...percent(badMarkets.cut, 50, (cut) => onChange({ ...rules, badMarkets: { ...badMarkets, cut } }))}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              label="When savings are under this % of retirement day"
              helperText="After inflation and debts, checked at the start of each year"
              {...percent(badMarkets.below, 100, (below) => onChange({ ...rules, badMarkets: { ...badMarkets, below: Math.max(0.1, below) } }))}
            />
          </Grid>
        </>
      )}
      <Grid size={{ xs: 12 }}>
        <FormControlLabel
          control={
            <Switch
              checked={later != null}
              onChange={(e) => onChange({ ...rules, later: e.target.checked ? { cut: 0.15, fromAge: 75 } : null })}
            />
          }
          label="Spend less later in life"
        />
      </Grid>
      {later && (
        <>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              label="Spend this much less (%)"
              {...percent(later.cut, 90, (cut) => onChange({ ...rules, later: { ...later, cut } }))}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              type="number" fullWidth label="From age" value={later.fromAge}
              slotProps={{ htmlInput: { min: 50, max: 110 } }}
              onChange={(e) => onChange({ ...rules, later: { ...later, fromAge: Math.round(Number(e.target.value)) } })}
            />
          </Grid>
        </>
      )}
      {(badMarkets || later) && (
        <Grid size={{ xs: 12 }}>
          <Typography variant="caption" color="text.secondary">
            Both can apply at once. They work on top of the spending phases below.
          </Typography>
        </Grid>
      )}
    </>
  );
}
