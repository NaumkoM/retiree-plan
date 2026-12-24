import { useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack,
  Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { engineBucketOf, type Liability } from '@retiree-plan/shared';
import { useApi } from '../hooks/useApi';

export const LIABILITY_TYPES = [
  { value: 'MORTGAGE', label: 'Mortgage' },
  { value: 'INVESTMENT_LOAN', label: 'Investment loan' },
  { value: 'LINE_OF_CREDIT', label: 'Line of credit' },
  { value: 'CAR_LOAN', label: 'Car loan' },
  { value: 'STUDENT_LOAN', label: 'Student loan' },
  { value: 'CREDIT_CARD', label: 'Credit card' },
  { value: 'OTHER', label: 'Other' },
];

interface Member { id: string; name: string }
interface Account { id: string; name: string; type: string }

interface Props {
  householdId: string;
  members?: Member[];
  accounts?: Account[];
}

const emptyForm = {
  name: '',
  liabilityType: 'MORTGAGE',
  balance: '',
  interestRate: '',
  annualPayment: '',
  payoffAge: '',
  interestDeductible: false,
  memberId: '',
  investmentAccountId: '',
};

const money = (n: number) => `$${n.toLocaleString('en-CA', { maximumFractionDigits: 0 })}`;

/** Debts the household owes. The projection pays them down and counts them against net worth. */
export function DebtsSection({ householdId, members = [], accounts = [] }: Props) {
  const investable = accounts.filter((a) => engineBucketOf(a.type) === 'nonReg');
  const { apiFetch } = useApi();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Liability | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState<string | null>(null);

  const { data: debts = [] } = useQuery<Liability[]>({
    queryKey: ['liabilities', householdId],
    queryFn: () => apiFetch(`/liabilities/household/${householdId}`),
    enabled: !!householdId,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['liabilities'] });
    // Projections read debts from the household, so refresh it too.
    queryClient.invalidateQueries({ queryKey: ['households'] });
  };

  const close = () => { setOpen(false); setEditing(null); setForm(emptyForm); setError(null); };
  const onError = (e: unknown) => setError(e instanceof Error ? e.message : 'Could not save the debt');

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editing
        ? apiFetch(`/liabilities/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : apiFetch('/liabilities', { method: 'POST', body: JSON.stringify({ ...body, householdId }) }),
    onSuccess: () => { invalidate(); close(); },
    onError,
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/liabilities/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });

  const openDialog = (debt?: Liability) => {
    setError(null);
    if (debt) {
      setEditing(debt);
      setForm({
        name: debt.name,
        liabilityType: debt.liabilityType,
        balance: String(debt.balance),
        interestRate: String(+(debt.interestRate * 100).toFixed(4)),
        annualPayment: debt.annualPayment != null ? String(debt.annualPayment) : '',
        payoffAge: debt.payoffAge != null ? String(debt.payoffAge) : '',
        interestDeductible: debt.interestDeductible,
        memberId: debt.memberId ?? '',
        investmentAccountId: debt.investmentAccountId ?? '',
      });
    } else {
      setEditing(null);
      setForm(emptyForm);
    }
    setOpen(true);
  };

  const submit = () => {
    if (!form.name.trim()) return setError('Give the debt a name');
    const balance = Number(form.balance);
    if (!Number.isFinite(balance) || balance < 0) return setError('Enter the amount owed');
    save.mutate({
      name: form.name.trim(),
      liabilityType: form.liabilityType,
      balance,
      interestRate: form.interestRate === '' ? 0 : Number(form.interestRate) / 100,
      annualPayment: form.annualPayment === '' ? null : Number(form.annualPayment),
      payoffAge: form.payoffAge === '' ? null : Math.round(Number(form.payoffAge)),
      interestDeductible: form.interestDeductible,
      memberId: form.memberId || null,
      investmentAccountId: form.investmentAccountId || null,
    });
  };

  const total = debts.reduce((sum, d) => sum + d.balance, 0);
  const yearlyPayments = debts.reduce(
    (sum, d) => sum + (d.annualPayment ?? d.balance * d.interestRate), 0,
  );

  return (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
          <Typography variant="h6">Debts</Typography>
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => openDialog()}>
            Add Debt
          </Button>
        </Box>

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Card variant="outlined"><CardContent>
              <Typography variant="overline" color="text.secondary">Total Owed</Typography>
              <Typography variant="h5">{money(total)}</Typography>
            </CardContent></Card>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Card variant="outlined"><CardContent>
              <Typography variant="overline" color="text.secondary">Payments This Year</Typography>
              <Typography variant="h5">{money(yearlyPayments)}</Typography>
            </CardContent></Card>
          </Grid>
        </Grid>

        {debts.length === 0 ? (
          <Alert severity="info">
            No debts added. Add mortgages and loans so projections pay them down and count them against net worth.
          </Alert>
        ) : (
          <Grid container spacing={2}>
            {debts.map((debt) => (
              <Grid size={{ xs: 12, md: 6 }} key={debt.id}>
                <Card variant="outlined">
                  <CardContent>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                      <Typography variant="subtitle1" fontWeight={600}>{debt.name}</Typography>
                      <Chip size="small" label={LIABILITY_TYPES.find((t) => t.value === debt.liabilityType)?.label ?? debt.liabilityType} />
                      {debt.interestDeductible && <Chip size="small" color="success" variant="outlined" label="Tax-deductible" />}
                      <Box sx={{ ml: 'auto' }}>
                        <Tooltip title="Edit debt">
                          <IconButton size="small" aria-label={`Edit ${debt.name}`} onClick={() => openDialog(debt)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete debt">
                          <IconButton size="small" aria-label={`Delete ${debt.name}`} onClick={() => remove.mutate(debt.id)}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Box>
                    </Box>
                    <Stack spacing={0.5}>
                      <Typography variant="body2">Owed: <strong>{money(debt.balance)}</strong> at <strong>{(debt.interestRate * 100).toFixed(2)}%</strong></Typography>
                      <Typography variant="body2">
                        {debt.annualPayment != null
                          ? <>Payments: <strong>{money(debt.annualPayment)}/yr</strong></>
                          : <>Interest-only: <strong>{money(debt.balance * debt.interestRate)}/yr</strong></>}
                      </Typography>
                      {accounts.some((a) => a.id === debt.investmentAccountId) && (
                        <Typography variant="body2">
                          Borrowed to buy <strong>{accounts.find((a) => a.id === debt.investmentAccountId)!.name}</strong>
                        </Typography>
                      )}
                      {debt.payoffAge != null && (
                        <Typography variant="body2">Repaid in full at age <strong>{debt.payoffAge}</strong></Typography>
                      )}
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </CardContent>

      <Dialog open={open} maxWidth="sm" fullWidth onClose={close}>
        <DialogTitle>{editing ? 'Edit Debt' : 'Add Debt'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} sx={{ mt: 1 }} />
          <TextField select label="Type" value={form.liabilityType} onChange={(e) => setForm({ ...form, liabilityType: e.target.value })}>
            {LIABILITY_TYPES.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
          </TextField>
          <TextField
            label="Amount owed" type="number" value={form.balance}
            onChange={(e) => setForm({ ...form, balance: e.target.value })}
            InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          />
          <TextField
            label="Interest rate" type="number" value={form.interestRate}
            onChange={(e) => setForm({ ...form, interestRate: e.target.value })}
            InputProps={{ endAdornment: <InputAdornment position="end">%/yr</InputAdornment> }}
          />
          <TextField
            label="Payments per year" type="number" value={form.annualPayment}
            helperText="Leave empty if you only pay the interest"
            onChange={(e) => setForm({ ...form, annualPayment: e.target.value })}
            InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          />
          <TextField
            label="Repay in full at age" type="number" value={form.payoffAge}
            helperText="Optional. Age of the primary member when the rest is paid off"
            onChange={(e) => setForm({ ...form, payoffAge: e.target.value })}
          />
          <FormControlLabel
            control={<Switch checked={form.interestDeductible} onChange={(e) => setForm({ ...form, interestDeductible: e.target.checked })} />}
            label="Interest is tax-deductible (money borrowed to invest)"
          />
          {form.interestDeductible && members.length > 1 && (
            <TextField
              select label="Who claims the interest" value={form.memberId}
              onChange={(e) => setForm({ ...form, memberId: e.target.value })}
            >
              <MenuItem value="">Split evenly</MenuItem>
              {members.map((m) => <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>)}
            </TextField>
          )}
          {(investable.length > 0 || form.investmentAccountId) && (
            <TextField
              select label="Account it was borrowed to buy" value={form.investmentAccountId}
              helperText="Optional. Scenarios can then pay the loan down from this account"
              onChange={(e) => setForm({ ...form, investmentAccountId: e.target.value })}
            >
              <MenuItem value="">None</MenuItem>
              {form.investmentAccountId && !investable.some((a) => a.id === form.investmentAccountId) && (
                <MenuItem value={form.investmentAccountId}>An account that is no longer here</MenuItem>
              )}
              {investable.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
            </TextField>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={save.isPending}>{editing ? 'Save' : 'Add'}</Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
