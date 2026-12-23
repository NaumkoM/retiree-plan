import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '../contexts/AuthContext';
import { EarliestRetirePage } from './EarliestRetirePage';
import { SimulationsPage } from './SimulationsPage';

const household = {
  id: 'h1', name: 'Home', accounts: [],
  members: [{ id: 'm1', name: 'Alex', dateOfBirth: '1980-01-01', province: 'ON', incomeSources: [{ annualAmount: 90_000 }] }],
};
const scenarios = [{ id: 's1', name: 'Base', parameters: JSON.stringify({ retirementAge: 62, lifeExpectancy: 90 }) }];
const year = (age: number) => ({ age, year: 2030, totalNetWorth: 1000 });
const answers: Record<string, unknown> = {
  'retirement-ages': {
    primaryMemberId: 'm1', plannedAge: 62,
    ages: [
      { retirementAge: 60, finalNetWorth: 900_000, firstShortfallAge: 84, years: [year(60)] },
      { retirementAge: 61, finalNetWorth: 50_000, firstShortfallAge: null, years: [year(61)] },
      { retirementAge: 62, finalNetWorth: 400_000, firstShortfallAge: null, years: [year(62)] },
    ],
  },
  'monte-carlo': {
    successRate: 0.9, inflationRate: 0.02,
    percentilesByYear: [0, 1].map((i) => ({ year: 2026 + i, age: 60 + i, p5: 1, p25: 1, p50: 102_000, p75: 1, p95: 1 })),
  },
};
const posted: { url: string; body: any }[] = [];

beforeEach(() => {
  posted.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const reply = (body: unknown) => new Response(JSON.stringify(body));
    if (options?.method === 'POST') {
      posted.push({ url, body: JSON.parse(String(options.body)) });
      return reply(answers[url.split('/').pop()!]);
    }
    if (url.endsWith('/households')) return reply([household]);
    if (url.includes('/scenarios/')) return reply(scenarios);
    return reply([]);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(page: ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><AuthProvider>{page}</AuthProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('pages that show the stored plan', () => {
  it('finds the earliest age whose years are all paid for, not the one with the most left', async () => {
    show(<EarliestRetirePage />);
    const find = await screen.findByRole('button', { name: /find earliest/i });
    await waitFor(() => expect(find).toBeEnabled());
    fireEvent.click(find);
    expect(await screen.findByText('$50K left at 90')).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(posted[0].url).toContain('/projections/household/h1/retirement-ages');
  });

  it('runs Monte Carlo on the stored plan and shows it in today’s dollars', async () => {
    show(<SimulationsPage />);
    fireEvent.mouseDown(await screen.findByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Base' }));
    fireEvent.click(screen.getByRole('button', { name: /run simulation/i }));
    // 102,000 a year from now is 100,000 today at 2% inflation.
    expect((await screen.findAllByText('$100,000')).length).toBeGreaterThan(0);
    // Nothing about the household is sent: the server reads it.
    expect(posted).toEqual([{ url: expect.stringContaining('/household/h1/monte-carlo'), body: { scenarioId: 's1', trials: expect.any(Number) } }]);
  });
});
