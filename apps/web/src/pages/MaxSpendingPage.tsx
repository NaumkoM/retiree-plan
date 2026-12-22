import { useState } from 'react';
import {
  Alert, Box, Card, CardContent, CircularProgress, Grid, InputAdornment, MenuItem,
  Table, TableBody, TableCell, TableRow, TextField, Typography,
} from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { MaxSpendingResult, SpendingAnswer } from '@retiree-plan/finance-engine';
import { useApi } from '../hooks/useApi';

interface Household { id: string; name: string }
interface Scenario { id: string; name: string }

/** Rounded down to $100, since the plan is not exact to the dollar and more would not last. */
const about = (n: number) =>
  (Math.floor(n / 100) * 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });

const SHAPE_TEXT: Record<SpendingAnswer['shape'], { title: string; note: string }> = {
  level: { title: 'The same every year', note: 'Rises only with inflation.' },
  'more-early': { title: 'More early on', note: 'Spends most in the active years, then 15% less from 75 and 25% less from 85.' },
};

function AnswerCard({ answer }: { answer: SpendingAnswer }) {
  const { title, note } = SHAPE_TEXT[answer.shape];
  const rows = [
    ...answer.steps.slice(1).map((s) => [`From age ${s.fromAge}`, s.perYear] as const),
    ['If returns are 1 point lower', answer.ifReturnsAreLower] as const,
    ['If you live 5 years longer', answer.ifYouLiveLonger] as const,
  ];
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="h5" component="h2">{title}</Typography>
        <Typography variant="body2" color="text.secondary">{note}</Typography>
        <Typography variant="h2" component="p" sx={{ mt: 2 }}>{about(answer.perYear)} a year</Typography>
        <Typography variant="body2" color="text.secondary">{about(answer.perYear / 12)} a month</Typography>
        <Table size="small" sx={{ mt: 2, '& td, & th': { px: 0 } }} aria-label={`${title}: other amounts`}>
          <TableBody>
            {rows.map(([label, amount]) => (
              <TableRow key={label}>
                <TableCell component="th" scope="row">{label}</TableCell>
                <TableCell align="right">{about(amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** The most the household can spend each year of retirement before the plan runs short. */
export function MaxSpendingPage() {
  const { apiFetch } = useApi();
  const [pickedScenario, setPickedScenario] = useState('');
  const [typed, setTyped] = useState('');
  const [leaveBehind, setLeaveBehind] = useState(0);

  const { data: households, isLoading: loadingHousehold } = useQuery<Household[]>({
    queryKey: ['households'],
    queryFn: () => apiFetch('/households'),
  });
  const household = households?.[0];
  const { data: scenarios } = useQuery<Scenario[]>({
    queryKey: ['scenarios', household?.id],
    queryFn: () => apiFetch(`/scenarios/household/${household!.id}`),
    enabled: !!household?.id,
  });
  // Until one is picked the server uses the household's first scenario and names it.
  const { data: result, error, isFetching } = useQuery<MaxSpendingResult & { scenario: Scenario | null }>({
    queryKey: ['max-spending', household?.id, pickedScenario, leaveBehind],
    queryFn: () => apiFetch(`/projections/household/${household!.id}/max-spending`, {
      method: 'POST',
      body: JSON.stringify({ ...(pickedScenario ? { scenarioId: pickedScenario } : {}), leaveBehind }),
    }),
    enabled: !!household?.id,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const scenarioId = pickedScenario || result?.scenario?.id || '';
  const applyTyped = () => setLeaveBehind(Number(typed.replace(/\D/g, '')) || 0);
  const level = result?.answers.find((a) => a.shape === 'level');

  return (
    <Box sx={{ maxWidth: 960 }}>
      <Typography variant="h3" component="h1">How much can we spend?</Typography>
      <Typography variant="body2" color="text.secondary">
        The most you could spend each year of retirement before the plan runs short, after tax and in today's dollars.
        Debt payments come on top. Your saved plan does not change.
      </Typography>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mt: 3 }}>
        {!!scenarios?.length && (
          <TextField
            select size="small" label="Scenario" sx={{ minWidth: 200 }}
            value={scenarios.some((s) => s.id === scenarioId) ? scenarioId : ''}
            onChange={(e) => setPickedScenario(e.target.value)}
          >
            {scenarios.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
        )}
        <Box component="form" onSubmit={(e) => { e.preventDefault(); applyTyped(); }}>
          <TextField
            size="small" label="Leave behind, after tax" placeholder="0" value={typed}
            onChange={(e) => setTyped(e.target.value)} onBlur={applyTyped}
            slotProps={{
              htmlInput: { inputMode: 'numeric' },
              input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
              inputLabel: { shrink: true },
            }}
          />
        </Box>
      </Box>

      {!loadingHousehold && !household && (
        <Alert severity="info" sx={{ mt: 3 }}>Add your household and accounts first, then come back to see the answer.</Alert>
      )}
      {error && <Alert severity="error" sx={{ mt: 3 }}>{error.message}</Alert>}
      {!result && (loadingHousehold || isFetching) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 4 }} role="status">
          <CircularProgress size={24} />
          <Typography variant="body2">Trying different amounts on your plan</Typography>
        </Box>
      )}

      {result && !error && (
        <Box aria-busy={isFetching} sx={{ mt: 3, opacity: isFetching ? 0.6 : 1, transition: 'opacity 150ms' }}>
          {result.shortBeforeRetirement != null && (
            <Alert severity="warning" sx={{ mb: 3 }}>
              The plan already runs short at age {result.shortBeforeRetirement}, before retirement. These amounts do not fix that.
            </Alert>
          )}
          {level ? (
            <>
              <Typography sx={{ mb: 2 }}>
                Your plan spends {about(result.plannedPerYear)} a year from age {result.fromAge}.{' '}
                {level.perYear >= result.plannedPerYear
                  ? `That leaves room for about ${about(level.perYear - result.plannedPerYear)} more every year.`
                  : `That is about ${about(result.plannedPerYear - level.perYear)} a year more than it can keep up.`}
              </Typography>
              <Grid container spacing={2}>
                {result.answers.map((answer) => (
                  <Grid key={answer.shape} size={{ xs: 12, md: 6 }}><AnswerCard answer={answer} /></Grid>
                ))}
              </Grid>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                These amounts use up your savings by the end of the plan{leaveBehind > 0 ? `, apart from the ${about(leaveBehind)} you leave behind` : ''}.
                They assume the plan's return every year, and a poor first ten years would mean spending less. Your home is not counted unless the plan sells it.
              </Typography>
            </>
          ) : (
            <Alert severity="info">Add your expenses first. The answer starts from what you spend now.</Alert>
          )}
        </Box>
      )}
    </Box>
  );
}
