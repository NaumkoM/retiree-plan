import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import {
  Box, Typography, Card, CardContent, Button, CircularProgress,
  Grid, Slider, TextField, InputAdornment, Chip, Stack, Alert,
  Tooltip, LinearProgress, Divider, MenuItem,
} from '@mui/material';
import EmojiPeopleIcon from '@mui/icons-material/EmojiPeople';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import SearchIcon from '@mui/icons-material/Search';
import TuneIcon from '@mui/icons-material/Tune';
import { useQuery } from '@tanstack/react-query';
import * as d3 from 'd3';
import { useApi } from '../hooks/useApi';
import { CashFlowChart } from '../components/charts/CashFlowChart';
import type { ProjectionYear } from '../components/charts/CashFlowChart';
import { ageOn, parseScenarioParameters, primaryMemberOf, type RetirementAgeResult } from '@retiree-plan/finance-engine';

interface Household { id: string; name: string; primaryMemberId?: string | null; members: any[]; accounts: any[]; scenarios?: any[]; }
interface Scenario { id: string; name: string; parameters: string; }
type SweepPoint = Omit<RetirementAgeResult, 'years'> & { years: ProjectionYear[] };

interface SweepAnswer { primaryMemberId: string; plannedAge: number; ages: SweepPoint[]; }

/** An age works when every year is paid for and enough is left at the end. */
const works = (p: SweepPoint, target: number) => p.firstShortfallAge == null && p.finalNetWorth >= target;

const fmt = (n: number): string => n < 0 ? `-${fmt(-n)}`
  : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;

// ── Sweep chart ───────────────────────────────────────────────────────────────

interface SweepChartProps {
  results: SweepPoint[];
  target: number;
  selectedAge: number | null;
  onSelect: (age: number) => void;
}

function SweepChart({ results, target, selectedAge, onSelect }: SweepChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = svgRef.current;
    const cont = containerRef.current;
    if (!el || !cont || results.length === 0) return;

    const W = cont.clientWidth;
    const H = 300;
    const pL = 72, pR = 20, pT = 20, pB = 40;
    const iW = W - pL - pR;
    const iH = H - pT - pB;

    const sorted = [...results].sort((a, b) => a.retirementAge - b.retirementAge);

    const xScale = d3.scaleBand()
      .domain(sorted.map((d) => String(d.retirementAge)))
      .range([0, iW])
      .padding(0.25);

    const maxNW = Math.max(d3.max(sorted, (d) => d.finalNetWorth) ?? 0, target * 1.25, 1);
    const yScale = d3.scaleLinear().domain([0, maxNW]).range([iH, 0]).nice();

    d3.select(el).selectAll('*').remove();
    const svg = d3.select(el).attr('width', W).attr('height', H);
    const g = svg.append('g').attr('transform', `translate(${pL},${pT})`);

    // Grid lines
    g.selectAll('line.grid')
      .data(yScale.ticks(5))
      .join('line')
      .attr('class', 'grid')
      .attr('x1', 0).attr('x2', iW)
      .attr('y1', (d) => yScale(d)).attr('y2', (d) => yScale(d))
      .attr('stroke', 'rgba(255,255,255,0.06)').attr('stroke-dasharray', '3,3');

    // Bars
    const barEnter = g.selectAll('rect.bar')
      .data(sorted)
      .join('rect')
      .attr('class', 'bar')
      .attr('x', (d) => xScale(String(d.retirementAge)) ?? 0)
      .attr('width', xScale.bandwidth())
      .attr('y', (d) => Math.min(iH - 4, yScale(Math.max(0, d.finalNetWorth))))
      // An age that runs short may leave nothing: keep a stub so it can be seen and clicked.
      .attr('height', (d) => Math.max(4, iH - yScale(Math.max(0, d.finalNetWorth))))
      .attr('rx', 3)
      .attr('fill', (d) =>
        d.retirementAge === selectedAge
          ? '#90CAF9'
          : works(d, target)
          ? '#66BB6A'
          : d.firstShortfallAge == null
          ? '#FFA726'
          : '#EF5350'
      )
      .attr('opacity', (d) => (selectedAge == null || d.retirementAge === selectedAge ? 1 : 0.65))
      .style('cursor', 'pointer')
      .on('click', (_e, d) => onSelect(d.retirementAge));

    barEnter.append('title').text((d) => d.firstShortfallAge == null
      ? `Retire at ${d.retirementAge}: ${fmt(d.finalNetWorth)} left`
      : `Retire at ${d.retirementAge}: runs short at ${d.firstShortfallAge}`);

    // Target line
    if (target > 0 && target <= maxNW) {
      const ty = yScale(target);
      g.append('line')
        .attr('x1', -10).attr('x2', iW + 6)
        .attr('y1', ty).attr('y2', ty)
        .attr('stroke', '#FFD54F').attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '6,4');

      g.append('text')
        .attr('x', -8).attr('y', ty - 4)
        .attr('fill', '#FFD54F').attr('font-size', 10)
        .text(`${fmt(target)} target`);
    }

    // X axis
    g.append('g').attr('transform', `translate(0,${iH})`)
      .call(d3.axisBottom(xScale).tickSize(0))
      .call((ax) => ax.select('.domain').remove())
      .selectAll('text')
      .attr('fill', 'rgba(255,255,255,0.5)').attr('font-size', 11);

    // Y axis
    g.append('g')
      .call(d3.axisLeft(yScale).ticks(5).tickFormat((v) => fmt(Number(v))))
      .call((ax) => ax.select('.domain').remove())
      .call((ax) => ax.selectAll('.tick line').remove())
      .selectAll('text')
      .attr('fill', 'rgba(255,255,255,0.5)').attr('font-size', 11);
  }, [results, target, selectedAge, onSelect]);

  return (
    <Box ref={containerRef} sx={{ width: '100%' }}>
      <svg ref={svgRef} style={{ width: '100%', height: 300 }} />
    </Box>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export function EarliestRetirePage() {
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

  // ── Controls state ────────────────────────────────────────────────────────
  const [selectedScenarioId, setSelectedScenarioId] = useState('');
  const [targetNW, setTargetNW] = useState(0);
  const [targetInput, setTargetInput] = useState('');
  const [lifeExpectancy, setLifeExpectancy] = useState(100);
  const [sweepMin, setSweepMin] = useState(45);
  const [sweepMax, setSweepMax] = useState(72);

  // ── Sweep state ───────────────────────────────────────────────────────────
  const [sweeping, setSweeping] = useState(false);
  const [answer, setAnswer] = useState<SweepAnswer | null>(null);
  const [ranTo, setRanTo] = useState(90);
  const [sweepError, setSweepError] = useState('');
  const [selectedAge, setSelectedAge] = useState<number | null>(null);

  // When scenario changes, populate defaults from its parameters
  const selectedScenario = useMemo(
    () => scenarios?.find((s) => s.id === selectedScenarioId),
    [scenarios, selectedScenarioId],
  );

  useEffect(() => {
    if (!selectedScenarioId && scenarios?.length) {
      setSelectedScenarioId(scenarios[0].id);
    }
  }, [scenarios, selectedScenarioId]);

  useEffect(() => {
    if (!selectedScenario) return;
    setLifeExpectancy(parseScenarioParameters(selectedScenario.parameters).lifeExpectancy ?? 100);
  }, [selectedScenario]);

  const primaryMember = primaryMemberOf<any>(household?.members ?? [], household?.primaryMemberId);
  const currentAge = primaryMember?.dateOfBirth ? ageOn(primaryMember.dateOfBirth) : 40;

  const runSweep = useCallback(async () => {
    if (!selectedScenario || !household) {
      setSweepError('Select a scenario first.');
      return;
    }
    setSweeping(true);
    setSweepError('');
    setAnswer(null);
    setSelectedAge(null);
    try {
      const minAge = Math.max(sweepMin, currentAge + 1);
      const result = await apiFetch<SweepAnswer>(`/projections/household/${household.id}/retirement-ages`, {
        method: 'POST',
        body: JSON.stringify({ scenarioId: selectedScenario.id, minAge, maxAge: Math.max(sweepMax, minAge), endAge: lifeExpectancy }),
      });
      setAnswer(result);
      setRanTo(lifeExpectancy);
      setSelectedAge((result.ages.find((p) => works(p, targetNW)) ?? result.ages.at(-1))?.retirementAge ?? null);
    } catch (e) {
      setSweepError((e as Error).message);
    } finally {
      setSweeping(false);
    }
  }, [selectedScenario, household, sweepMin, sweepMax, currentAge, lifeExpectancy, apiFetch, targetNW]);

  // ── Derived values ────────────────────────────────────────────────────────
  const sorted = useMemo(() => answer?.ages ?? [], [answer]);
  const earliestViable = useMemo(() => sorted.find((p) => works(p, targetNW)), [sorted, targetNW]);
  const selectedPoint = useMemo(() => sorted.find((p) => p.retirementAge === selectedAge), [sorted, selectedAge]);

  const names = (household?.members ?? []) as { id: string; name: string }[];
  const who = names.find((m) => m.id === answer?.primaryMemberId)?.name ?? primaryMember?.name;

  return (
    <Box>
      {/* Header */}
      <Box sx={{ mb: 3 }}>
        <Typography variant="h3" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <EmojiPeopleIcon fontSize="inherit" sx={{ color: 'primary.main' }} />
          Earliest Retirement Finder
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mt: 0.5 }}>
          The earliest age {who ?? 'you'} could retire with every year of the plan still paid for. Amounts are in today's dollars.
          {names.length > 1 && ' Everyone else retires at the age the scenario gives them.'}
        </Typography>
      </Box>

      {/* Controls */}
      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
            <TuneIcon fontSize="small" color="primary" />
            <Typography variant="subtitle1" fontWeight={600}>Configuration</Typography>
          </Stack>
          <Grid container spacing={2} alignItems="flex-end">
            {/* Scenario */}
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField
                label="Base Scenario" select fullWidth size="small"
                value={selectedScenarioId}
                onChange={(e) => setSelectedScenarioId(e.target.value)}
                disabled={!scenarios?.length}
                helperText="Everything else comes from your saved plan"
              >
                {(scenarios ?? []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
              </TextField>
            </Grid>

            {/* Target NW */}
            <Grid size={{ xs: 12, sm: 3 }}>
              <TextField
                label="Leave at the end" placeholder="0" size="small" fullWidth
                value={targetInput}
                onChange={(e) => {
                  setTargetInput(e.target.value);
                  setTargetNW(Number(e.target.value.replace(/\D/g, '')) || 0);
                }}
                InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
                InputLabelProps={{ shrink: true }}
                helperText="Savings less debts, property not counted"
              />
            </Grid>

            {/* Life expectancy */}
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField
                label="Life Expectancy" size="small" fullWidth type="number"
                value={lifeExpectancy}
                onChange={(e) => setLifeExpectancy(Number(e.target.value))}
                InputProps={{ inputProps: { min: 70, max: 100 } }}
              />
            </Grid>

            {/* Sweep range */}
            <Grid size={{ xs: 12, sm: 3 }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                Test retirement ages: {sweepMin}–{sweepMax}
              </Typography>
              <Slider
                value={[sweepMin, sweepMax]}
                min={Math.max(currentAge + 1, 40)}
                max={75}
                step={1}
                onChange={(_e, v) => { const [lo, hi] = v as number[]; setSweepMin(lo); setSweepMax(hi); }}
                valueLabelDisplay="auto"
                size="small"
              />
            </Grid>

            {/* Run button */}
            <Grid size={{ xs: 12, sm: 'auto' }}>
              <Button
                variant="contained" size="large" fullWidth
                startIcon={sweeping ? <CircularProgress size={18} color="inherit" /> : <SearchIcon />}
                disabled={sweeping || !selectedScenarioId}
                onClick={runSweep}
                sx={{ minWidth: 160 }}
              >
                {sweeping ? 'Scanning…' : 'Find Earliest'}
              </Button>
            </Grid>
          </Grid>

          {sweeping && <LinearProgress sx={{ mt: 2 }} />}
          {sweepError && <Alert severity="error" sx={{ mt: 2 }}>{sweepError}</Alert>}
        </CardContent>
      </Card>

      {/* ── Results ── */}
      {sorted.length > 0 && (
        <>
          {/* KPI row */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <Card sx={{
                borderLeft: '4px solid',
                borderColor: earliestViable ? 'success.main' : 'error.main',
                height: '100%',
              }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">Earliest Viable Age</Typography>
                  {earliestViable ? (
                    <>
                      <Typography variant="h2" fontWeight={700} color="success.main">
                        {earliestViable.retirementAge}
                      </Typography>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                        <CheckCircleIcon color="success" fontSize="small" />
                        <Typography variant="body2" color="success.main">
                          {fmt(earliestViable.finalNetWorth)} left at {ranTo}
                        </Typography>
                      </Stack>
                    </>
                  ) : (
                    <>
                      <Typography variant="h5" fontWeight={700} color="error.main" sx={{ mt: 1 }}>
                        Not found
                      </Typography>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                        <CancelIcon color="error" fontSize="small" />
                        <Typography variant="body2" color="error.main">
                          {targetNW > 0 ? `No age tested lasts and leaves ${fmt(targetNW)}` : 'The plan runs short at every age tested'}
                        </Typography>
                      </Stack>
                    </>
                  )}
                </CardContent>
              </Card>
            </Grid>

            <Grid size={{ xs: 12, sm: 4 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">Ages That Work</Typography>
                  <Typography variant="h3" fontWeight={700}>
                    {sorted.filter((p) => works(p, targetNW)).length}
                    <Typography component="span" variant="h6" color="text.secondary"> / {sorted.length}</Typography>
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    retirement ages tested
                  </Typography>
                </CardContent>
              </Card>
            </Grid>

            {selectedPoint && (
              <Grid size={{ xs: 12, sm: 4 }}>
                <Card sx={{
                  borderLeft: '4px solid',
                  borderColor: works(selectedPoint, targetNW) ? '#90CAF9' : 'warning.main',
                  height: '100%',
                }}>
                  <CardContent>
                    <Typography variant="overline" color="text.secondary">Selected Age {selectedAge}</Typography>
                    <Typography variant="h3" fontWeight={700}>
                      {fmt(selectedPoint.finalNetWorth)}
                    </Typography>
                    <Chip
                      size="small"
                      icon={works(selectedPoint, targetNW) ? <CheckCircleIcon /> : <CancelIcon />}
                      label={selectedPoint.firstShortfallAge != null ? `Runs short at age ${selectedPoint.firstShortfallAge}`
                        : works(selectedPoint, targetNW) ? 'Every year is paid for'
                        : `${fmt(targetNW - selectedPoint.finalNetWorth)} less than you want to leave`}
                      color={works(selectedPoint, targetNW) ? 'success' : 'warning'}
                      variant="outlined"
                      sx={{ mt: 0.75 }}
                    />
                  </CardContent>
                </Card>
              </Grid>
            )}
          </Grid>

          {/* Sweep chart */}
          <Card sx={{ mb: 3 }}>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1.5 }}>
                <Box>
                  <Typography variant="subtitle1" fontWeight={600}>What Is Left by Retirement Age</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Savings less debts at age {ranTo}, in today's dollars. Click a bar to see the full projection.
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: 1, bgcolor: '#66BB6A' }} />
                    <Typography variant="caption" color="text.secondary">Works</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: 1, bgcolor: '#FFA726' }} />
                    <Typography variant="caption" color="text.secondary">Lasts, but leaves less</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: 1, bgcolor: '#EF5350' }} />
                    <Typography variant="caption" color="text.secondary">Runs short</Typography>
                  </Box>
                </Stack>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                The plan has {who ?? 'you'} retiring at {answer?.plannedAge}. Pensions keep their recorded amounts, so an age that would shrink one looks better than it is.
              </Typography>
              <SweepChart
                results={sorted}
                target={targetNW}
                selectedAge={selectedAge}
                onSelect={setSelectedAge}
              />
            </CardContent>
          </Card>

          {/* Age slider + projection detail */}
          <Card>
            <CardContent>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 0.5 }}>
                Projection Detail — Retirement Age: {selectedAge ?? '—'}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Drag the slider to explore any retirement age from the sweep
              </Typography>
              <Box sx={{ px: 2, mb: 3 }}>
                <Slider
                  value={selectedAge ?? sweepMin}
                  min={sorted[0]?.retirementAge ?? sweepMin}
                  max={sorted[sorted.length - 1]?.retirementAge ?? sweepMax}
                  step={1}
                  marks={sorted.map((p) => ({ value: p.retirementAge }))}
                  valueLabelDisplay="on"
                  valueLabelFormat={(v) => `Age ${v}`}
                  onChange={(_e, v) => setSelectedAge(v as number)}
                  sx={{
                    '& .MuiSlider-mark': { height: 8, width: 2, borderRadius: 0 },
                    '& .MuiSlider-markActive': { bgcolor: 'primary.light' },
                  }}
                />
              </Box>

              {selectedPoint && selectedPoint.years.length > 0 ? (
                <>
                  <Divider sx={{ mb: 2 }} />
                  <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2 }}>
                    <Chip label={`Retire at ${selectedAge}`} color="primary" variant="outlined" size="small" />
                    <Chip
                      label={`Left at the end: ${fmt(selectedPoint.finalNetWorth)}`}
                      color={works(selectedPoint, targetNW) ? 'success' : 'warning'}
                      size="small"
                    />
                    <Chip
                      label={`Plan to age ${ranTo}`}
                      variant="outlined"
                      size="small"
                    />
                  </Box>
                  <CashFlowChart
                    data={selectedPoint.years}
                    milestones={[
                      { age: selectedAge!, label: 'Retire', color: '#FF9800', type: 'event' },
                    ]}
                  />
                </>
              ) : (
                <Box sx={{ py: 4, textAlign: 'center' }}>
                  <Typography variant="body2" color="text.secondary">
                    Select an age from the chart above to view the full projection
                  </Typography>
                </Box>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Empty state */}
      {!sweeping && sorted.length === 0 && (
        <Card sx={{ textAlign: 'center', py: 6 }}>
          <CardContent>
            <EmojiPeopleIcon sx={{ fontSize: 64, color: 'text.disabled', mb: 2 }} />
            <Typography variant="h6" color="text.secondary" gutterBottom>
              Configure your settings and click "Find Earliest"
            </Typography>
            <Typography variant="body2" color="text.disabled">
              Each retirement age from {sweepMin} to {sweepMax} is run through your whole plan. A pension keeps its
              recorded amount at every age, so an age that would shrink it looks better than it is.
            </Typography>
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
