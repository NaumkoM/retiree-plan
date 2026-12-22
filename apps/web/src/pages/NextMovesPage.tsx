import { useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Collapse, Grid, MenuItem, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { NextMove, NextMovesResult, PlanOutcome, PlanYear } from '@retiree-plan/finance-engine';
import { useApi } from '../hooks/useApi';
import { DifferenceChart } from '../components/charts/DifferenceChart';

interface Household { id: string; name: string }
interface Scenario { id: string; name: string }

const dollars = (n: number) =>
  n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const signed = (n: number) => (n > 0 ? `+${dollars(n)}` : dollars(n));

/** The gain a move is ranked by, in words. */
function gainOf(difference: NextMove['difference']): { amount: string; meaning: string } {
  return difference.unpaidSpending <= -1_000
    ? { amount: dollars(-difference.unpaidSpending), meaning: 'more spending paid for' }
    : { amount: signed(difference.afterTaxEstate), meaning: 'left at the end, after tax' };
}

const lasts = (plan: PlanOutcome) =>
  plan.firstShortfallAge == null ? 'The whole plan' : `Until age ${plan.firstShortfallAge}`;

function Figure({ label, value, was }: { label: string; value: string; was?: string }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="h3" component="p">{value}</Typography>
      {was && was !== value && <Typography variant="caption" color="text.secondary">Before your moves: {was}</Typography>}
    </Box>
  );
}

const WORKING_ROWS: { label: string; key: Exclude<keyof PlanOutcome, 'firstShortfallAge'>; }[] = [
  { label: 'Left at the end, after tax', key: 'afterTaxEstate' },
  { label: 'Spending the plan can\'t pay for', key: 'unpaidSpending' },
  { label: 'Tax over the whole plan', key: 'lifetimeTax' },
  { label: 'CPP and OAS received', key: 'governmentBenefits' },
  { label: 'Interest paid on debts', key: 'debtInterest' },
];

/** The totals and yearly amounts behind a move, before and after. */
function Working({ move, current, currentYears }: { move: NextMove; current: PlanOutcome; currentYears: PlanYear[] }) {
  const [everyYear, setEveryYear] = useState(false);
  const years = move.years.map((after, i) => ({ after, before: currentYears[i] })).filter((y) => y.before);
  return (
    <Box sx={{ mt: 2 }}>
      <TableContainer>
        <Table size="small" aria-label={`${move.title}: totals now and with this move`} sx={{ '& td, & th': { px: { xs: 0.5, sm: 2 } } }}>
          <TableHead>
            <TableRow>
              <TableCell>Over the whole plan</TableCell>
              <TableCell align="right">Now</TableCell>
              <TableCell align="right">With this move</TableCell>
              <TableCell align="right">Difference</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {WORKING_ROWS.filter(({ key }) => current[key] !== 0 || move.outcome[key] !== 0).map(({ label, key }) => (
              <TableRow key={key}>
                <TableCell>{label}</TableCell>
                <TableCell align="right">{dollars(current[key])}</TableCell>
                <TableCell align="right">{dollars(move.outcome[key])}</TableCell>
                <TableCell align="right">{signed(move.difference[key])}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell>Savings last</TableCell>
              <TableCell align="right">{lasts(current)}</TableCell>
              <TableCell align="right">{lasts(move.outcome)}</TableCell>
              <TableCell />
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>
      <Box sx={{ mt: 3 }}>
        <DifferenceChart
          label="How far savings, less debts, move ahead of or behind the plan now"
          data={years.map(({ before, after }) => ({ age: after.age, before: before.netWorth, after: after.netWorth }))}
        />
      </Box>
      <Button size="small" onClick={() => setEveryYear((v) => !v)} aria-expanded={everyYear} sx={{ mt: 1 }}>
        {everyYear ? 'Hide every year' : 'Show every year'}
      </Button>
      <Collapse in={everyYear} unmountOnExit>
        <TableContainer sx={{ maxHeight: 360 }}>
          <Table size="small" stickyHeader aria-label={`${move.title}: every year now and with this move`}>
            <TableHead>
              <TableRow>
                <TableCell>Age</TableCell>
                {['Income', 'Tax', 'Savings less debts'].flatMap((name) => [
                  <TableCell key={`${name}-now`} align="right">{name} now</TableCell>,
                  <TableCell key={`${name}-with`} align="right">With move</TableCell>,
                ])}
              </TableRow>
            </TableHead>
            <TableBody>
              {years.map(({ before, after }) => (
                <TableRow key={after.age}>
                  <TableCell>{after.age}</TableCell>
                  {(['income', 'tax', 'netWorth'] as const).flatMap((key) => [
                    <TableCell key={`${key}-now`} align="right">{dollars(before[key])}</TableCell>,
                    <TableCell key={`${key}-with`} align="right">{dollars(after[key])}</TableCell>,
                  ])}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Collapse>
    </Box>
  );
}

function StillHelps({ checks }: { checks: NextMove['stillHelps'] }) {
  const items = [
    { ok: checks.lowerReturns, text: 'if returns are 1 point lower' },
    { ok: checks.longerLife, text: 'if you live 5 years longer' },
  ];
  return (
    <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
      {items.map(({ ok, text }) => (
        <Chip
          key={text}
          size="small"
          variant="outlined"
          color={ok ? 'success' : 'warning'}
          icon={ok ? <CheckIcon /> : <WarningAmberIcon />}
          label={`${ok ? 'Still helps' : 'Does not help'} ${text}`}
          sx={{ height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } }}
        />
      ))}
    </Stack>
  );
}

function MoveCard({ move, result, busy, onAccept }: {
  move: NextMove; result: NextMovesResult; busy: boolean; onAccept: () => void;
}) {
  const [open, setOpen] = useState(false);
  const gain = gainOf(move.difference);
  return (
    <Card component="li" sx={{ listStyle: 'none' }}>
      <CardContent>
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 2, justifyContent: 'space-between' }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h5" component="h3">{move.title}</Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>{move.detail}</Typography>
            {move.caution && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{move.caution}</Typography>}
            <StillHelps checks={move.stillHelps} />
          </Box>
          <Box sx={{ textAlign: { sm: 'right' }, flexShrink: 0 }}>
            <Typography variant="h3" component="p">{gain.amount}</Typography>
            <Typography variant="caption" color="text.secondary">{gain.meaning}</Typography>
          </Box>
        </Box>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button variant="contained" size="small" onClick={onAccept} disabled={busy} aria-label={`Accept: ${move.title}`}>
            Accept
          </Button>
          <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`Show the working: ${move.title}`}>
            {open ? 'Hide the working' : 'Show the working'}
          </Button>
        </Stack>
        <Collapse in={open} unmountOnExit>
          <Working move={move} current={result.current} currentYears={result.currentYears} />
        </Collapse>
      </CardContent>
    </Card>
  );
}

function MoveList({ title, note, moves, ...rest }: {
  title: string; note: string; moves: NextMove[]; result: NextMovesResult; busy: boolean; onAccept: (id: string) => void;
}) {
  if (moves.length === 0) return null;
  return (
    <Box component="section" sx={{ mt: 4 }}>
      <Typography variant="h4" component="h2">{title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{note}</Typography>
      <Stack component="ol" spacing={2} sx={{ p: 0, m: 0 }}>
        {moves.map((move) => (
          <MoveCard key={move.id} move={move} result={rest.result} busy={rest.busy} onAccept={() => rest.onAccept(move.id)} />
        ))}
      </Stack>
    </Box>
  );
}

/** Ranks the changes that would improve the plan most, and re-ranks as moves are accepted. */
export function NextMovesPage() {
  const { apiFetch } = useApi();
  // The scenario and accepted moves live in the address, so a reload keeps them.
  const [params, setParams] = useSearchParams();
  const accepted = params.getAll('move');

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
  const pickedScenario = params.get('scenarioId') ?? '';

  const { data: result, error, isFetching } = useQuery<NextMovesResult & { scenario: Scenario | null }>({
    queryKey: ['next-moves', household?.id, pickedScenario, accepted],
    queryFn: () => apiFetch(`/projections/household/${household!.id}/next-moves`, {
      method: 'POST',
      body: JSON.stringify({ ...(pickedScenario ? { scenarioId: pickedScenario } : {}), accepted }),
    }),
    enabled: !!household?.id,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const show = (scenarioId: string, moves: string[]) =>
    setParams([...(scenarioId ? [['scenarioId', scenarioId]] : []), ...moves.map((id) => ['move', id])] as [string, string][]);

  const scenarioId = pickedScenario || result?.scenario?.id || '';
  const lists = { result: result!, busy: isFetching, onAccept: (id: string) => show(scenarioId, [...accepted, id]) };

  return (
    <Box sx={{ maxWidth: 960 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Box sx={{ flex: '1 1 320px' }}>
          <Typography variant="h3" component="h1">Best next moves</Typography>
          <Typography variant="body2" color="text.secondary">
            Each change is run through your whole plan and ranked by the difference it makes, in today's dollars.
            Accept one and the rest are measured again on top of it. Your saved plan does not change.
          </Typography>
        </Box>
        {!!scenarios?.length && (
          <TextField
            select size="small" label="Scenario" sx={{ minWidth: 200 }}
            value={scenarios.some((s) => s.id === scenarioId) ? scenarioId : ''}
            onChange={(e) => show(e.target.value, [])}
          >
            {scenarios.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
        )}
      </Box>

      {!loadingHousehold && !household && (
        <Alert severity="info" sx={{ mt: 3 }}>Add your household and accounts first, then come back to see your moves.</Alert>
      )}
      {error && (
        <Alert
          severity="error" sx={{ mt: 3 }}
          action={accepted.length > 0 ? <Button color="inherit" size="small" onClick={() => show(scenarioId, [])}>Start over</Button> : undefined}
        >
          {error.message}
        </Alert>
      )}
      {!result && (loadingHousehold || isFetching) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 4 }} role="status">
          <CircularProgress size={24} />
          <Typography variant="body2">Running your plan with each change</Typography>
        </Box>
      )}

      {result && !error && (
        <Box aria-busy={isFetching} sx={{ opacity: isFetching ? 0.6 : 1, transition: 'opacity 150ms' }}>
          <Card sx={{ mt: 3 }}>
            <CardContent>
              <Grid container spacing={3}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Figure label="Savings last" value={lasts(result.current)} was={accepted.length ? lasts(result.plan) : undefined} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Figure
                    label="Left at the end, after tax" value={dollars(result.current.afterTaxEstate)}
                    was={accepted.length ? dollars(result.plan.afterTaxEstate) : undefined}
                  />
                </Grid>
              </Grid>
              {result.accepted.length > 0 && (
                <Box sx={{ mt: 3 }}>
                  <Typography variant="h6" component="h2">Moves you accepted</Typography>
                  <Box component="ul" sx={{ p: 0, m: 0 }}>
                    {result.accepted.map((move) => {
                      const gain = gainOf(move.difference);
                      return (
                        <Box component="li" key={move.id} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, py: 0.5 }}>
                          <Typography variant="body2" sx={{ mr: 'auto' }}>{move.title}</Typography>
                          <Typography variant="body2" color="text.secondary">{gain.amount} {gain.meaning}</Typography>
                          <Button
                            size="small" disabled={isFetching} aria-label={`Remove: ${move.title}`}
                            onClick={() => show(scenarioId, accepted.filter((id) => id !== move.id))}
                          >
                            Remove
                          </Button>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              )}
            </CardContent>
          </Card>

          {result.moves.length === 0 && (
            <Alert severity="success" sx={{ mt: 3 }}>
              No other change improves this plan by $1,000 or more.
            </Alert>
          )}
          <MoveList
            title="Without changing how you live" moves={result.moves.filter((m) => !m.lifestyle)} {...lists}
            note="Timing, taxes, debts and where the money sits."
          />
          <MoveList
            title="If you are willing to change something" moves={result.moves.filter((m) => m.lifestyle)} {...lists}
            note="Working longer or spending less always helps the numbers. Whether it is worth it is up to you."
          />
          {result.outOfReach.length > 0 && (
            <Box component="section" sx={{ mt: 4 }}>
              <Typography variant="h4" component="h2">Would help, but out of reach for now</Typography>
              {result.outOfReach.map((m) => (
                <Typography key={m.title} variant="body2" sx={{ mt: 1 }}>
                  {m.title}. <Box component="span" sx={{ color: 'text.secondary' }}>{m.reason}</Box>
                </Typography>
              ))}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
