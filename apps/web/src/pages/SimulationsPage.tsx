import {
  Box, Typography, Card, CardContent, Grid, Button, FormControl, InputLabel, Select,
  MenuItem, Slider, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Paper, Chip, CircularProgress, Alert, Divider, Tabs, Tab, Collapse, List, ListItem, ListItemIcon, ListItemText,
  TextField, IconButton,
} from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlineOutlined';
import TuneIcon from '@mui/icons-material/Tune';
import BarChartIcon from '@mui/icons-material/BarChart';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlineOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useApi } from '../hooks/useApi';
import { MonteCarloChart } from '../components/charts/MonteCarloChart';
import { BacktestChart } from '../components/charts/BacktestChart';
import { GuytonKlingerChart } from '../components/charts/GuytonKlingerChart';
import { HeatmapChart, type HeatmapData } from '../components/charts/HeatmapChart';
import { HistoricalFanChart } from '../components/charts/HistoricalFanChart';
import { OutcomeGauge } from '../components/charts/OutcomeGauge';
import { inTodaysDollars, type PlanBacktest, type PlanGuardrails } from '@retiree-plan/finance-engine';

interface Scenario { id: string; name: string; parameters: string; }
interface Household { id: string; }
interface PercentileYear { age: number; p5: number; p25: number; p50: number; p75: number; p95: number; }
interface MCResult { percentilesByYear: PercentileYear[]; successRate: number; inflationRate: number; }
type BacktestResult = PlanBacktest & { equityFraction: number };

interface OutcomeCategory { count: number; pct: number; }
interface HistoricalScenariosResult {
  successRate: number;
  trials: number;
  initialNetWorth: number;
  percentilesByYear: Array<{ age: number; year: number; p1: number; p5: number; p25: number; p50: number; p75: number; p95: number }>;
  outcomeCategories: {
    largeSurplus: OutcomeCategory;
    comfortable: OutcomeCategory;
    barelyMadeIt: OutcomeCategory;
    almostMadeIt: OutcomeCategory;
    failedInTheMiddle: OutcomeCategory;
  };
  // returned by backend when equityAsset/bondAsset/label are forwarded
  label?: string;
  equityAsset?: string;
  bondAsset?: string;
  dataYears?: number;
}

interface SeriesInfo {
  asset: string;
  source: string;
  count: number;
  methodology: string;
}

interface InfoPanelProps {
  title: string;
  what: string;
  inputs: string[];
  interpretation: string;
  relevance: string;
}

function InfoPanel({ title, what, inputs, interpretation, relevance }: InfoPanelProps) {
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ mb: 2 }}>
      <Button
        size="small"
        variant="text"
        startIcon={<InfoOutlinedIcon />}
        onClick={() => setOpen((o) => !o)}
        sx={{ color: 'text.secondary', textTransform: 'none', fontWeight: 400, fontSize: '0.8rem' }}
      >
        {open ? 'Hide' : 'How does this work?'}
      </Button>
      <Collapse in={open}>
        <Card variant="outlined" sx={{ mt: 1, bgcolor: 'background.default', borderColor: 'divider' }}>
          <CardContent sx={{ pt: 2, pb: '12px !important' }}>
            <Typography variant="subtitle2" sx={{ mb: 1.5 }}>{title}</Typography>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 4 }}>
                <Box sx={{ display: 'flex', gap: 1, mb: 0.5 }}>
                  <BarChartIcon fontSize="small" color="primary" />
                  <Typography variant="caption" color="primary" sx={{ fontWeight: 600 }}>What it does</Typography>
                </Box>
                <Typography variant="caption" color="text.secondary">{what}</Typography>
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <Box sx={{ display: 'flex', gap: 1, mb: 0.5 }}>
                  <TuneIcon fontSize="small" color="warning" />
                  <Typography variant="caption" color="warning.main" sx={{ fontWeight: 600 }}>Key inputs</Typography>
                </Box>
                <List dense disablePadding>
                  {inputs.map((inp) => (
                    <ListItem key={inp} disablePadding sx={{ alignItems: 'flex-start', mb: 0.25 }}>
                      <ListItemIcon sx={{ minWidth: 18, mt: '2px' }}>
                        <CheckCircleOutlineIcon sx={{ fontSize: 12, color: 'text.disabled' }} />
                      </ListItemIcon>
                      <ListItemText primary={inp} primaryTypographyProps={{ variant: 'caption', color: 'text.secondary' }} />
                    </ListItem>
                  ))}
                </List>
              </Grid>
              <Grid size={{ xs: 12, sm: 4 }}>
                <Box sx={{ display: 'flex', gap: 1, mb: 0.5 }}>
                  <CheckCircleOutlineIcon fontSize="small" color="success" />
                  <Typography variant="caption" color="success.main" sx={{ fontWeight: 600 }}>How to read results</Typography>
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>{interpretation}</Typography>
                <Typography variant="caption" color="text.secondary" fontStyle="italic">{relevance}</Typography>
              </Grid>
            </Grid>
          </CardContent>
        </Card>
      </Collapse>
    </Box>
  );
}

function useCommonData() {
  const { apiFetch } = useApi();
  const { data: households } = useQuery<Household[]>({
    queryKey: ['households'],
    queryFn: () => apiFetch('/households'),
  });
  const household = households?.[0];
  const { data: scenarios } = useQuery<Scenario[]>({
    queryKey: ['scenarios', household?.id],
    queryFn: () => apiFetch(`/scenarios/household/${household!.id}`),
    enabled: !!household?.id,
  });
  /** Asks about the household's own plan: the server builds everything from what is stored. */
  const ask = <T,>(question: string, body: Record<string, unknown>) => {
    if (!household) return Promise.reject(new Error('Add your household first.'));
    return apiFetch<T>(`/projections/household/${household.id}/${question}`, { method: 'POST', body: JSON.stringify(body) });
  };
  return { scenarios, household, ask, apiFetch };
}

// ─── Monte Carlo Tab ──────────────────────────────────────────────────────────
function MonteCarloTab() {
  const { scenarios, ask } = useCommonData();
  const [scenarioId, setScenarioId] = useState('');
  const [numSimulations, setNumSimulations] = useState(1000);
  const [result, setResult] = useState<MCResult | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const answer = await ask<MCResult>('monte-carlo', { scenarioId, trials: numSimulations });
      return { ...answer, percentilesByYear: inTodaysDollars(answer.percentilesByYear, answer.inflationRate) };
    },
    onSuccess: (data) => setResult(data),
  });

  const successColor = (rate: number) => (rate >= 90 ? 'success' : rate >= 75 ? 'warning' : 'error') as 'success' | 'warning' | 'error';

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12 }}>
        <InfoPanel
          title="Monte Carlo Simulation"
          what="Runs thousands of randomised annual-return sequences through your cash-flow model. Each trial uses a different random return path drawn from a normal distribution, revealing the full spectrum of possible retirement outcomes."
          inputs={[
            'Your saved plan: people, incomes, pensions, accounts, debts and expenses',
            'The scenario you pick: retirement ages, returns, volatility and inflation',
            'Number of simulations (more = more precise, slower)',
          ]}
          interpretation="Success rate >= 90% = strong plan. 75-89% = acceptable with some risk. < 75% = consider adjusting spending or retirement age. The fan chart shows the p5-p95 wealth range at each age - a wide fan means high uncertainty."
          relevance="Addresses sequence-of-returns risk: the same average return can produce very different outcomes depending on whether bad years come early or late in retirement."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Card>
          <CardContent>
            <Typography variant="h6" sx={{ mb: 2 }}>Parameters</Typography>
            <FormControl fullWidth sx={{ mb: 3 }}>
              <InputLabel>Scenario</InputLabel>
              <Select value={scenarioId} label="Scenario" onChange={(e) => setScenarioId(e.target.value)}>
                {(scenarios ?? []).map((s) => (<MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>))}
              </Select>
            </FormControl>
            <Typography variant="body2" gutterBottom>
              Simulations: <strong>{numSimulations.toLocaleString()}</strong>
            </Typography>
            <Slider
              value={numSimulations} min={100} max={5000} step={null}
              marks={[{ value: 100, label: '100' }, { value: 500, label: '500' }, { value: 1000, label: '1K' }, { value: 2500, label: '2.5K' }, { value: 5000, label: '5K' }]}
              valueLabelDisplay="auto" onChange={(_, v) => setNumSimulations(v as number)} sx={{ mb: 3 }}
            />
            <Button variant="contained" fullWidth size="large"
              startIcon={mutation.isPending ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
              disabled={!scenarioId || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Running…' : 'Run Simulation'}
            </Button>
            {mutation.isError && <Alert severity="error" sx={{ mt: 2 }}>{(mutation.error as Error).message}</Alert>}
          </CardContent>
        </Card>
        {result && (
          <Card sx={{ mt: 2 }}>
            <CardContent>
              <Typography variant="h6" sx={{ mb: 2 }}>Summary</Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">Success Rate</Typography>
                  <Chip label={`${result.successRate.toFixed(1)}%`} color={successColor(result.successRate)} size="small" />
                </Box>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Median left at the end</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    ${(result.percentilesByYear?.slice(-1)[0]?.p50 ?? 0).toLocaleString('en-CA', { maximumFractionDigits: 0 })}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Years modelled</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{result.percentilesByYear?.length ?? 0}</Typography>
                </Box>
              </Box>
            </CardContent>
          </Card>
        )}
      </Grid>
      <Grid size={{ xs: 12, md: 8 }}>
        {!result ? (
          <Card sx={{ height: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography color="text.secondary" sx={{ mb: 1 }}>No simulation run yet</Typography>
              <Typography variant="caption" color="text.secondary">Select a scenario and click "Run Simulation"</Typography>
            </Box>
          </Card>
        ) : (
          <>
            <MonteCarloChart data={result.percentilesByYear ?? []} successRate={result.successRate} />
            <Card sx={{ mt: 2, maxHeight: 320, overflow: 'hidden' }}>
              <CardContent sx={{ p: 0 }}>
                <Typography variant="subtitle2" sx={{ p: 2, pb: 1 }}>Percentile Breakdown by Age, in today's dollars</Typography>
                <TableContainer component={Paper} sx={{ maxHeight: 260 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        {['Age', 'p5', 'p25', 'p50 (Median)', 'p75', 'p95'].map((h) => (<TableCell key={h} align="right">{h}</TableCell>))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(result.percentilesByYear ?? []).filter((_, i) => i % 5 === 0).map((row) => (
                        <TableRow key={row.age} sx={{ bgcolor: (row.p50 ?? 0) <= 0 ? 'error.main' : undefined }}>
                          {[row.age, row.p5, row.p25, row.p50, row.p75, row.p95].map((v, i) => (
                            <TableCell key={i} align="right">{i === 0 ? v : `$${(v ?? 0).toLocaleString('en-CA', { maximumFractionDigits: 0 })}`}</TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </CardContent>
            </Card>
          </>
        )}
      </Grid>
    </Grid>
  );
}

// ─── Backtesting Tab ──────────────────────────────────────────────────────────
function BacktestingTab() {
  const { scenarios, ask } = useCommonData();
  const [scenarioId, setScenarioId] = useState('');
  const [result, setResult] = useState<BacktestResult | null>(null);

  const mutation = useMutation({
    mutationFn: () => ask<BacktestResult>('backtest', { scenarioId }),
    onSuccess: (data) => setResult(data),
  });

  const successColor = (rate: number) => (rate >= 90 ? 'success' : rate >= 75 ? 'warning' : 'error') as 'success' | 'warning' | 'error';

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12 }}>
        <InfoPanel
          title="Historical Backtesting"
          what="Retires your saved plan into every past market from 1970 to 2024, using real TSX Composite and FTSE Canada Bond returns. Each window is a complete retirement starting in a different year. Until you retire, returns are the plan's own."
          inputs={[
            'Your saved plan: people, incomes, pensions, accounts, debts and expenses',
            'The scenario you pick: retirement ages and inflation',
            'A mix of 60% stocks and 40% bonds for every account but cash, once you retire',
          ]}
          interpretation="Success rate = % of historical windows where every year of the plan was paid for. The worst start year reveals sequence-of-returns risk. Best-case shows upside. Unlike Monte Carlo, these are real market returns - not simulated."
          relevance="Complements Monte Carlo by grounding results in actual history. A rate set on a single account counts only until you retire. Inflation stays at the scenario's rate in every window, so the high inflation of the 1970s is not part of the test."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Card>
          <CardContent>
            <Typography variant="h6" sx={{ mb: 1 }}>Historical Backtesting</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Tests your plan against every recorded historical return window using TSX + Canadian bond data (1970–2024).
            </Typography>
            <FormControl fullWidth sx={{ mb: 3 }}>
              <InputLabel>Scenario</InputLabel>
              <Select value={scenarioId} label="Scenario" onChange={(e) => setScenarioId(e.target.value)}>
                {(scenarios ?? []).map((s) => (<MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>))}
              </Select>
            </FormControl>
            <Button variant="contained" fullWidth size="large"
              startIcon={mutation.isPending ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
              disabled={!scenarioId || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Running…' : 'Run Backtest'}
            </Button>
            {mutation.isError && <Alert severity="error" sx={{ mt: 2 }}>{(mutation.error as Error).message}</Alert>}
          </CardContent>
        </Card>
        {result && (
          <Card sx={{ mt: 2 }}>
            <CardContent>
              <Typography variant="h6" sx={{ mb: 2 }}>Results</Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">Historical Success Rate</Typography>
                  <Chip label={`${result.successRate.toFixed(1)}%`} color={successColor(result.successRate)} size="small" />
                </Box>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Windows Tested</Typography>
                  <Typography variant="body2" fontWeight={600}>{result.numWindows}</Typography>
                </Box>
                {result.worstCase && (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="body2" color="text.secondary">Worst Start Year</Typography>
                    <Typography variant="body2" fontWeight={600}>{result.worstCase.startYear}</Typography>
                  </Box>
                )}
                {result.bestCase && (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="body2" color="text.secondary">Best Start Year</Typography>
                    <Typography variant="body2" fontWeight={600}>{result.bestCase.startYear}</Typography>
                  </Box>
                )}
              </Box>
            </CardContent>
          </Card>
        )}
      </Grid>
      <Grid size={{ xs: 12, md: 8 }}>
        {!result ? (
          <Card sx={{ height: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography color="text.secondary" sx={{ mb: 1 }}>No backtest run yet</Typography>
              <Typography variant="caption" color="text.secondary">Select a scenario and click "Run Backtest"</Typography>
            </Box>
          </Card>
        ) : (
          <Card>
            <CardContent>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>{result.windows.length} historical windows tested. Savings from retirement on, in today's dollars, with {Math.round(result.equityFraction * 100)}% in stocks.</Typography>
              {result.dataConstrained && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  Retirement in this plan is longer than the record ({result.firstYear} to {result.lastYear}), so the years past it use average returns.
                </Alert>
              )}
              <BacktestChart windows={result.windows} successRate={result.successRate} />
            </CardContent>
          </Card>
        )}
      </Grid>
    </Grid>
  );
}

// ─── Guyton-Klinger Tab ───────────────────────────────────────────────────────
function GuytonKlingerTab() {
  const { scenarios, ask } = useCommonData();
  const [scenarioId, setScenarioId] = useState('');
  const [result, setResult] = useState<PlanGuardrails | null>(null);

  const mutation = useMutation({
    mutationFn: () => ask<PlanGuardrails>('guardrails', { scenarioId }),
    onSuccess: (data) => setResult(data),
  });

  const fmt = (v: number) => `$${v.toLocaleString('en-CA', { maximumFractionDigits: 0 })}`;

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12 }}>
        <InfoPanel
          title="Guyton-Klinger Guardrails"
          what="Takes your plan's own yearly withdrawals through one made-up run of good and bad markets. In a year that would take more than 7% of your savings, the withdrawal is cut by 10%. In a year that takes less than 4%, once savings are a fifth above where retirement started, it rises by 10%."
          inputs={[
            'Savings at retirement, from your saved plan',
            'What the plan takes from savings each year, after pensions, CPP and OAS',
            'The scenario you pick: returns, volatility and inflation',
          ]}
          interpretation="Savings lasted means every withdrawal could be paid. Watch the cut/increase counts - frequent cuts signal the plan is stressed. Flat withdrawal periods after cuts confirm the guardrails are working. Compare final portfolio to initial to judge legacy value."
          relevance="Demonstrates why rigid 4% fixed-withdrawal rules can fail in volatile markets, and how dynamic spending rules give a plan much greater longevity."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Card>
          <CardContent>
            <Typography variant="h6" sx={{ mb: 1 }}>Guyton-Klinger Guardrails</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Flexible spending model — withdrawals adapt automatically to portfolio performance via upper/lower guardrails.
            </Typography>
            <FormControl fullWidth sx={{ mb: 3 }}>
              <InputLabel>Scenario</InputLabel>
              <Select value={scenarioId} label="Scenario" onChange={(e) => setScenarioId(e.target.value)}>
                {(scenarios ?? []).map((s) => (<MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>))}
              </Select>
            </FormControl>
            <Button variant="contained" fullWidth size="large"
              startIcon={mutation.isPending ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
              disabled={!scenarioId || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Running…' : 'Run G-K Analysis'}
            </Button>
            {mutation.isError && <Alert severity="error" sx={{ mt: 2 }}>{(mutation.error as Error).message}</Alert>}
          </CardContent>
        </Card>
        {result && (
          <Card sx={{ mt: 2 }}>
            <CardContent>
              <Typography variant="h6" sx={{ mb: 2 }}>Outcome</Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">Savings lasted</Typography>
                  <Chip label={result.portfolioSurvived ? 'Yes' : 'No'} color={result.portfolioSurvived ? 'success' : 'error'} size="small" />
                </Box>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">First year's withdrawal</Typography>
                  <Typography variant="body2" fontWeight={600}>{fmt(result.initialWithdrawal)}/yr</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Left at the end</Typography>
                  <Typography variant="body2" fontWeight={600}>{fmt(result.finalPortfolio)}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Total withdrawn</Typography>
                  <Typography variant="body2" fontWeight={600}>{fmt(result.totalWithdrawn)}</Typography>
                </Box>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Cuts triggered</Typography>
                  <Typography variant="body2" fontWeight={600}>{result.years.filter((y: any) => y.guardrailAction === 'cut').length}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">Increases triggered</Typography>
                  <Typography variant="body2" fontWeight={600}>{result.years.filter((y: any) => y.guardrailAction === 'increase').length}</Typography>
                </Box>
              </Box>
            </CardContent>
          </Card>
        )}
      </Grid>
      <Grid size={{ xs: 12, md: 8 }}>
        {!result ? (
          <Card sx={{ height: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography color="text.secondary" sx={{ mb: 1 }}>No analysis run yet</Typography>
              <Typography variant="caption" color="text.secondary">Select a scenario and click "Run G-K Analysis"</Typography>
            </Box>
          </Card>
        ) : (
          <>
            <Card>
              <CardContent>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Savings and withdrawals, in today's dollars</Typography>
                <GuytonKlingerChart years={result.years} initialWithdrawal={result.initialWithdrawal} />
              </CardContent>
            </Card>
            <Card sx={{ mt: 2, maxHeight: 280, overflow: 'hidden' }}>
              <CardContent sx={{ p: 0 }}>
                <Typography variant="subtitle2" sx={{ p: 2, pb: 1 }}>Year-by-Year Withdrawals</Typography>
                <TableContainer component={Paper} sx={{ maxHeight: 230 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        {['Age', 'Portfolio', 'Withdrawal', 'W-Rate', 'Action'].map((h) => (<TableCell key={h} align="right">{h}</TableCell>))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {result.years.filter((_: any, i: number) => i % 2 === 0).map((row: any) => (
                        <TableRow key={row.age}>
                          <TableCell align="right">{row.age}</TableCell>
                          <TableCell align="right">{fmt(row.portfolioBalance)}</TableCell>
                          <TableCell align="right">{fmt(row.withdrawal)}</TableCell>
                          <TableCell align="right">{(row.withdrawalRate * 100).toFixed(1)}%</TableCell>
                          <TableCell align="right">
                            {row.guardrailAction !== 'none' ? (
                              <Chip label={row.guardrailAction} color={row.guardrailAction === 'cut' ? 'error' : 'success'} size="small" />
                            ) : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </CardContent>
            </Card>
          </>
        )}
      </Grid>
    </Grid>
  );
}

// ─── Heatmap Tab ──────────────────────────────────────────────────────────────
const SPENDING_SHARES = [0.8, 0.9, 1, 1.1, 1.2, 1.3];
const EQUITY_FRACTIONS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
const percent = (n: number) => `${Math.round(n * 100)}%`;
const SPENDING_LABELS = SPENDING_SHARES.map(percent);
const EQUITY_LABELS = EQUITY_FRACTIONS.map(percent);

function HeatmapTab() {
  const { scenarios, ask } = useCommonData();
  const [scenarioId, setScenarioId] = useState('');
  const [heatmapData, setHeatmapData] = useState<HeatmapData[] | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const running = done != null;
  const cells = SPENDING_SHARES.length * EQUITY_FRACTIONS.length;

  async function runHeatmap() {
    setErr('');
    setHeatmapData(null);
    setDone(0);
    try {
      const results: HeatmapData[] = [];
      // One cell at a time, so the server stays free for other pages in between.
      for (const equityFraction of EQUITY_FRACTIONS) {
        for (const spendingShare of SPENDING_SHARES) {
          const { successRate } = await ask<{ successRate: number }>('success-with', { scenarioId, equityFraction, spendingShare });
          results.push({ xLabel: percent(spendingShare), yLabel: percent(equityFraction), value: successRate });
          setDone(results.length);
        }
      }
      setHeatmapData(results);
    } catch (e: any) {
      setErr(e.message ?? 'Failed to run heatmap');
    } finally {
      setDone(null);
    }
  }

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12 }}>
        <InfoPanel
          title="Success Rate Heatmap"
          what="Runs your saved plan 36 times over, with retirement spending from 80% to 130% of what you plan and 30% to 80% of your investments in stocks. Each cell is how often every year was paid for in 200 simulated markets."
          inputs={[
            'Your saved plan and the scenario you pick',
            'Stocks return 7% a year on average, give or take 16%',
            'Bonds return 3% a year on average, give or take 5%',
          ]}
          interpretation="Green cells = every year paid for in more than 90% of markets. The 100% column is the spending in your plan. Read across to see how much room there is to spend more, and up to see what more stocks would do."
          relevance="Rates set on single accounts are left out here, because every account is given the same mix. Compare cells with each other, not with the Monte Carlo tab."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Card>
          <CardContent>
            <Typography variant="h6" sx={{ mb: 2 }}>Parameters</Typography>
            <FormControl fullWidth size="small" sx={{ mb: 2 }}>
              <InputLabel>Scenario</InputLabel>
              <Select value={scenarioId} label="Scenario" onChange={(e) => setScenarioId(e.target.value)}>
                {(scenarios ?? []).map((s) => (
                  <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Tries your plan with six levels of retirement spending and six shares of stocks. It can take a minute or two.
            </Typography>
            {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
            <Button
              fullWidth variant="contained"
              startIcon={running ? <CircularProgress size={16} /> : <PlayArrowIcon />}
              disabled={!scenarioId || running}
              onClick={runHeatmap}
            >
              {running ? `Running ${done} of ${cells}…` : 'Generate Heatmap'}
            </Button>
          </CardContent>
        </Card>
      </Grid>
      <Grid size={{ xs: 12, md: 8 }}>
        {heatmapData ? (
          <Card>
            <CardContent>
              <Typography variant="h6" sx={{ mb: 1 }}>Success Rate Heatmap</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                How often every year of the plan is paid for
              </Typography>
              <HeatmapChart
                data={heatmapData}
                xValues={SPENDING_LABELS}
                yValues={EQUITY_LABELS}
                xTitle="Retirement spending, as a share of your plan"
                yTitle="Share in stocks"
              />
            </CardContent>
          </Card>
        ) : (
          <Card sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CardContent sx={{ textAlign: 'center', py: 8 }}>
              <Typography color="text.secondary">
                Select a scenario and click Generate Heatmap to see success rates across parameter combinations.
              </Typography>
            </CardContent>
          </Card>
        )}
      </Grid>
    </Grid>
  );
}

// ─── Historical Scenarios Tab ─────────────────────────────────────────────────

const OUTCOME_ROWS: { key: keyof HistoricalScenariosResult['outcomeCategories']; label: string; color: string }[] = [
  { key: 'largeSurplus',      label: 'Large Surplus',        color: '#2e7d32' },
  { key: 'comfortable',       label: 'Comfortable',          color: '#388e3c' },
  { key: 'barelyMadeIt',      label: 'Barely Made It',       color: '#f9a825' },
  { key: 'almostMadeIt',      label: 'Almost Made It',       color: '#e65100' },
  { key: 'failedInTheMiddle', label: 'Failed in the Middle', color: '#c62828' },
];

const RUN_COLORS = ['#1565c0', '#2e7d32', '#b71c1c', '#6a1b9a'];

type RunResult = HistoricalScenariosResult & {
  label: string;
  equityAsset: string;
  bondAsset: string;
  dataYears: number;
};

interface RunConfig {
  id: string;
  label: string;
  color: string;
  scenarioId: string;
  equityAsset: string;
  bondAsset: string;
  equityFraction: number;
  trials: number;
  result: RunResult | null;
  isPending: boolean;
  error: string;
}

function mkRun(idx: number): RunConfig {
  return {
    id: generateId(),
    label: `Run ${idx + 1}`,
    color: RUN_COLORS[idx % RUN_COLORS.length],
    scenarioId: '',
    equityAsset: 'TSX',
    bondAsset: 'CA_BOND',
    equityFraction: 0.6,
    trials: 500,
    result: null,
    isPending: false,
    error: '',
  };
}

function generateId(): string {
  const c = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant
    const hex = Array.from(bytes).map((b: number) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'id-' + Math.random().toString(36).slice(2, 9);
}

function HistoricalScenariosTab() {
  const { scenarios, ask, apiFetch } = useCommonData();
  const [runs, setRuns] = useState<RunConfig[]>([mkRun(0)]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [tickerInput, setTickerInput] = useState('');
  const [fetchingTicker, setFetchingTicker] = useState('');
  const [fetchMsg, setFetchMsg] = useState('');

  const { data: sources, refetch: refetchSources } = useQuery<SeriesInfo[]>({
    queryKey: ['market-data-sources'],
    queryFn: () => apiFetch('/market-data/sources'),
    enabled: sourcesOpen,
  });

  function updateRun(id: string, patch: Partial<RunConfig>) {
    setRuns(prev => prev.map(r => r.id === id ? { ...r, ...patch } : r));
  }

  function addRun() {
    if (runs.length >= 4) return;
    setRuns(prev => [...prev, mkRun(prev.length)]);
  }

  function removeRun(id: string) {
    setRuns(prev => prev.filter(r => r.id !== id));
  }

  async function handleFetchTicker(ticker: string) {
    if (!ticker.trim()) return;
    setFetchingTicker(ticker.trim());
    setFetchMsg('');
    try {
      await apiFetch('/market-data/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker: ticker.trim() }),
      });
      setFetchMsg(`✓ Fetched data for ${ticker.trim()}`);
      if (sourcesOpen) refetchSources();
    } catch (e: any) {
      setFetchMsg(`Error: ${e.message}`);
    } finally {
      setFetchingTicker('');
    }
  }

  async function handleFetchBoC() {
    setFetchingTicker('BOC');
    setFetchMsg('');
    try {
      await apiFetch('/market-data/fetch-boc', { method: 'POST' });
      setFetchMsg('✓ BoC data fetched (BOC_OVERNIGHT, BOC_10Y_BOND)');
      if (sourcesOpen) refetchSources();
    } catch (e: any) {
      setFetchMsg(`Error: ${e.message}`);
    } finally {
      setFetchingTicker('');
    }
  }

  async function runScenario(runId: string) {
    const run = runs.find(r => r.id === runId);
    if (!run || !run.scenarioId) return;

    updateRun(runId, { isPending: true, error: '', result: null });
    try {
      const data = await ask<RunResult>('historical-scenarios', {
        scenarioId: run.scenarioId,
        trials: run.trials,
        equityFraction: run.equityFraction,
        equityAsset: run.equityAsset,
        bondAsset: run.bondAsset,
        label: run.label,
      });
      updateRun(runId, { result: data, isPending: false });
    } catch (e: any) {
      updateRun(runId, { error: e.message, isPending: false });
    }
  }

  const completedRuns = runs.filter(r => r.result);
  const fanSeries = completedRuns.map(r => ({
    label: r.label,
    color: r.color,
    data: r.result!.percentilesByYear,
    successRate: r.result!.successRate,
  }));

  const successColor = (rate: number) => (rate >= 90 ? 'success' : rate >= 75 ? 'warning' : 'error') as 'success' | 'warning' | 'error';
  const successMsg = (rate: number) => {
    if (rate >= 90) return 'Excellent — survives the vast majority of historical environments.';
    if (rate >= 75) return 'Solid but carries some risk. Consider modest adjustments.';
    if (rate >= 50) return 'At risk — a significant fraction of histories result in depletion.';
    return 'Needs attention — most historical scenarios result in depletion.';
  };

  return (
    <Grid container spacing={3}>

      {/* ── InfoPanel ── */}
      <Grid size={{ xs: 12 }}>
        <InfoPanel
          title="Historical Scenarios (Bootstrap Simulation)"
          what="Samples random annual returns from the actual historical record — including real crises, inflation shocks, and bull markets. Add up to 4 comparison runs with different asset mixes or ETF proxies, then overlay them in a single fan chart for direct perspective comparison."
          inputs={[
            'Your saved plan and the scenario you pick',
            'Equity asset: TSX (seeded) or any Yahoo Finance ticker (e.g. XIC.TO, SPY)',
            'Bond asset: CA_BOND (seeded), BOC_10Y_BOND, BOC_OVERNIGHT, or a fetched ticker',
            'Equity fraction (% stocks vs bonds)',
            'Number of bootstrap trials',
          ]}
          interpretation="Overlay multiple runs to compare asset class assumptions side by side. Wide fan = high uncertainty. Green/yellow/red gauge = overall success rate. Outcome breakdown shows how trials ended across the full distribution."
          relevance="Bootstrap resampling from real history preserves fat tails and regime shifts (1970s stagflation, dot-com bust) that parametric models consistently underestimate. Every account but cash is given the same mix, so rates set on single accounts are left out."
        />
      </Grid>

      {/* ── Data Sources & Live Fetch ── */}
      <Grid size={{ xs: 12 }}>
        <Card variant="outlined">
          <CardContent sx={{ '&:last-child': { pb: 1.5 } }}>
            <Box
              sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', py: 0.5 }}
              onClick={() => setSourcesOpen(p => !p)}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <TuneIcon fontSize="small" color="action" />
                <Typography variant="subtitle2">Data Sources &amp; Live Fetch</Typography>
              </Box>
              <ExpandMoreIcon sx={{ color: 'text.secondary', transform: sourcesOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
            </Box>
            <Collapse in={sourcesOpen}>
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Fetch live data from Yahoo Finance (equities) or the Bank of Canada Valet API (bond/rate proxies).
                  Fetched series are stored by their asset key and available to any run.
                </Typography>
                <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
                  <TextField
                    size="small" label="Yahoo ticker (e.g. XIC.TO)" variant="outlined" sx={{ minWidth: 240 }}
                    value={tickerInput}
                    onChange={e => setTickerInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleFetchTicker(tickerInput); }}
                  />
                  <Button
                    variant="outlined" size="small"
                    disabled={!!fetchingTicker || !tickerInput.trim()}
                    startIcon={fetchingTicker && fetchingTicker !== 'BOC' ? <CircularProgress size={14} /> : undefined}
                    onClick={() => handleFetchTicker(tickerInput)}
                  >
                    Fetch Equity
                  </Button>
                  <Button
                    variant="outlined" size="small"
                    disabled={!!fetchingTicker}
                    startIcon={fetchingTicker === 'BOC' ? <CircularProgress size={14} /> : undefined}
                    onClick={handleFetchBoC}
                  >
                    Fetch BoC Rates
                  </Button>
                  {fetchMsg && (
                    <Typography variant="caption" color={fetchMsg.startsWith('✓') ? 'success.main' : 'error.main'}>
                      {fetchMsg}
                    </Typography>
                  )}
                </Box>

                {sources && sources.length > 0 && (
                  <Table size="small" sx={{ mb: 1.5 }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Asset Key</TableCell>
                        <TableCell>Source</TableCell>
                        <TableCell align="right">Years</TableCell>
                        <TableCell>Methodology</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {sources.map((s: SeriesInfo) => (
                        <TableRow key={s.asset}>
                          <TableCell>
                            <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{s.asset}</Typography>
                          </TableCell>
                          <TableCell><Chip size="small" label={s.source} /></TableCell>
                          <TableCell align="right"><Typography variant="caption">{s.count}</Typography></TableCell>
                          <TableCell><Typography variant="caption" color="text.secondary">{s.methodology}</Typography></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                <Alert severity="info" icon={false} sx={{ py: 0.5 }}>
                  <Typography variant="caption">
                    <strong>Methodology transparency:</strong> Yahoo Finance equity returns are year-over-year from monthly adjusted-close prices (unofficial v8 API).
                    Bond proxy uses BoC V39056 10-year GoC yield converted via modified-duration formula: <em>TR ≈ avg_yield − 8 × Δyield</em> (duration ≈ 8 for universe bond index).
                    GIC proxy uses BoC V122514 overnight rate averaged annually. Data is best-effort; always verify with official sources.
                  </Typography>
                </Alert>
              </Box>
            </Collapse>
          </CardContent>
        </Card>
      </Grid>

      {/* ── Run Configuration Cards ── */}
      {runs.map((run, idx) => (
        <Grid size={{ xs: 12, md: 6 }} key={run.id}>
          <Card variant="outlined" sx={{ borderLeft: `4px solid ${run.color}` }}>
            <CardContent>
              {/* Card header: editable label + remove button */}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: run.color, flexShrink: 0 }} />
                  <TextField
                    size="small" variant="standard" value={run.label}
                    onChange={e => updateRun(run.id, { label: e.target.value })}
                    sx={{
                      width: 130,
                      '& .MuiInputBase-input': {
                        fontWeight: 600,
                      },
                    }}
                  />
                  <Typography variant="caption" color="text.disabled">#{idx + 1}</Typography>
                </Box>
                {runs.length > 1 && (
                  <IconButton size="small" onClick={() => removeRun(run.id)} title="Remove this run">
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                )}
              </Box>

              {/* Scenario select */}
              <FormControl fullWidth size="small" sx={{ mb: 2 }}>
                <InputLabel>Scenario</InputLabel>
                <Select value={run.scenarioId} label="Scenario" onChange={e => updateRun(run.id, { scenarioId: e.target.value })}>
                  {(scenarios ?? []).map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
                </Select>
              </FormControl>

              {/* Asset key inputs */}
              <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
                <TextField
                  size="small" label="Equity asset" fullWidth
                  value={run.equityAsset}
                  onChange={e => updateRun(run.id, { equityAsset: e.target.value })}
                  helperText="TSX or Yahoo ticker"
                />
                <TextField
                  size="small" label="Bond asset" fullWidth
                  value={run.bondAsset}
                  onChange={e => updateRun(run.id, { bondAsset: e.target.value })}
                  helperText="CA_BOND or ticker"
                />
              </Box>

              {/* Equity fraction slider */}
              <Typography variant="body2" gutterBottom>
                Equity: <strong>{(run.equityFraction * 100).toFixed(0)}%</strong> stocks / {((1 - run.equityFraction) * 100).toFixed(0)}% bonds
              </Typography>
              <Slider
                value={run.equityFraction} min={0.2} max={1} step={0.1}
                marks={[{ value: 0.2, label: '20%' }, { value: 0.6, label: '60%' }, { value: 1.0, label: '100%' }]}
                valueLabelDisplay="auto" valueLabelFormat={v => `${(v * 100).toFixed(0)}%`}
                onChange={(_, v) => updateRun(run.id, { equityFraction: v as number })}
                sx={{ mb: 2 }}
              />

              {/* Trials slider */}
              <Typography variant="body2" gutterBottom>Trials: <strong>{run.trials.toLocaleString()}</strong></Typography>
              <Slider
                value={run.trials} min={100} max={1000} step={null}
                marks={[{ value: 100, label: '100' }, { value: 250, label: '250' }, { value: 500, label: '500' }, { value: 1000, label: '1K' }]}
                valueLabelDisplay="auto"
                onChange={(_, v) => updateRun(run.id, { trials: v as number })}
                sx={{ mb: 2.5 }}
              />

              {/* Run button */}
              <Button
                variant="contained" fullWidth size="large"
                sx={{ bgcolor: run.color, '&:hover': { bgcolor: run.color, filter: 'brightness(0.85)' } }}
                startIcon={run.isPending ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
                disabled={!run.scenarioId || run.isPending}
                onClick={() => runScenario(run.id)}
              >
                {run.isPending ? 'Running…' : 'Run'}
              </Button>
              {run.error && <Alert severity="error" sx={{ mt: 1.5 }}>{run.error}</Alert>}

              {/* Result summary */}
              {run.result && (
                <Box sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1 }}>
                    <OutcomeGauge successRate={run.result.successRate} size={80} />
                    <Box>
                      <Chip
                        label={`${run.result.successRate.toFixed(1)}% success`}
                        color={successColor(run.result.successRate)}
                        size="small"
                        sx={{ mb: 0.5 }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {run.result.dataYears ? `${run.result.dataYears} data yrs · ` : ''}{run.result.trials} trials
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        Eq: <strong>{run.result.equityAsset ?? run.equityAsset}</strong> · Bd: <strong>{run.result.bondAsset ?? run.bondAsset}</strong>
                      </Typography>
                    </Box>
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                    {successMsg(run.result.successRate)}
                  </Typography>
                  <Divider sx={{ mb: 1 }} />
                  <Table size="small">
                    <TableBody>
                      {OUTCOME_ROWS.map(({ key, label, color }) => (
                        <TableRow key={key}>
                          <TableCell sx={{ py: 0.3, border: 0 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
                              <Typography variant="caption">{label}</Typography>
                            </Box>
                          </TableCell>
                          <TableCell align="right" sx={{ py: 0.3, border: 0 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600 }}>
                              {run.result!.outcomeCategories[key].pct.toFixed(1)}%
                            </Typography>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>
      ))}

      {/* Add Run tile */}
      {runs.length < 4 && (
        <Grid size={{ xs: 12, md: 6 }}>
          <Box
            sx={{
              border: '2px dashed', borderColor: 'divider', borderRadius: 2,
              minHeight: 160, display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', transition: 'all 0.15s',
              '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
            }}
            onClick={addRun}
          >
            <Box sx={{ textAlign: 'center', py: 3 }}>
              <AddCircleOutlineIcon sx={{ color: 'text.disabled', fontSize: 36, mb: 0.5 }} />
              <Typography variant="body2" color="text.secondary">Add Comparison Run</Typography>
              <Typography variant="caption" color="text.disabled">Up to 4 overlays</Typography>
            </Box>
          </Box>
        </Grid>
      )}

      {/* ── Multi-series Fan Chart ── */}
      <Grid size={{ xs: 12 }}>
        {fanSeries.length === 0 ? (
          <Card variant="outlined" sx={{ height: 440, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Box sx={{ textAlign: 'center' }}>
              <BarChartIcon sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
              <Typography color="text.secondary" sx={{ mb: 0.5 }}>No simulations run yet</Typography>
              <Typography variant="caption" color="text.secondary">
                Configure a run above and click the play button — completed runs appear here as overlays
              </Typography>
            </Box>
          </Card>
        ) : (
          <Card>
            <CardContent>
              <Box sx={{ mb: 1.5 }}>
                <Typography variant="subtitle2">Net Worth — Percentile Fan Chart</Typography>
                <Typography variant="caption" color="text.secondary">
                  {fanSeries.length} scenario{fanSeries.length > 1 ? 's' : ''} overlaid · medians + p5–p95 bands per series
                </Typography>
              </Box>
              <HistoricalFanChart series={fanSeries} />
            </CardContent>
          </Card>
        )}
      </Grid>
    </Grid>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export function SimulationsPage() {
  const [tab, setTab] = useState(0);

  return (
    <Box>
      <Typography variant="h3" sx={{ mb: 1 }}>Simulations</Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
        Probabilistic and historical modelling to stress-test your retirement plan.
      </Typography>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 3, borderBottom: 1, borderColor: 'divider' }}>
        <Tab label="Monte Carlo" />
        <Tab label="Historical Backtesting" />
        <Tab label="Guyton-Klinger" />
        <Tab label="Success Rate Heatmap" />
        <Tab label="Historical Scenarios" />
      </Tabs>

      {tab === 0 && <MonteCarloTab />}
      {tab === 1 && <BacktestingTab />}
      {tab === 2 && <GuytonKlingerTab />}
      {tab === 3 && <HeatmapTab />}
      {tab === 4 && <HistoricalScenariosTab />}
    </Box>
  );
}
