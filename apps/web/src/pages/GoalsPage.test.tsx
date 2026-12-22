import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FundedGoal, GoalFundingResult } from '@retiree-plan/finance-engine';
import { AuthProvider } from '../contexts/AuthContext';
import { GoalsPage } from './GoalsPage';

const stored = (id: string, name: string, priority: string, targetAge: number | null) =>
  ({ id, name, description: null, targetAmount: 50_000, targetAge, priority, category: 'purchase', householdId: 'h1' });
const goals = [stored('g1', 'Boat', 'discretionary', 62), stored('g2', 'Roof', 'essential', 65), stored('g3', 'Someday trip', 'discretionary', null)];
const funded = (id: string, status: FundedGoal['status'], more: Partial<FundedGoal> = {}): FundedGoal => ({
  id, name: id, status, targetAmount: 50_000, affordable: 0, possibleAge: null, holdsIfReturnsAreLower: false, leftAtEnd: null, ...more,
});
const funding: GoalFundingResult = {
  planRunsShortAt: null, leftAtEnd: 10_000,
  goals: [
    funded('g2', 'paid-for', { holdsIfReturnsAreLower: true }),
    funded('g1', 'not-paid-for', { affordable: 31_250, possibleAge: 67 }),
    funded('g3', 'needs-age'),
  ],
};
let answer: GoalFundingResult;

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><AuthProvider><GoalsPage /></AuthProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  answer = funding;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const reply = (body: unknown) => new Response(JSON.stringify(body));
    if (url.endsWith('/households')) return reply([{ id: 'h1', name: 'Home' }]);
    if (url.endsWith('/goals/household/h1')) return reply(goals);
    return reply({ scenario: { id: 's1', name: 'Base' }, ...answer });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('GoalsPage', () => {
  it('says what the plan can pay for, in the order it pays', async () => {
    renderPage();
    expect(await screen.findByText('Your plan can pay for this, even if returns are 1 point lower.')).toBeInTheDocument();
    expect(screen.getByText("Your plan can't pay for this in full. It could manage about $31,200. All of it works at age 67.")).toBeInTheDocument();
    expect(screen.getByText('Add a target age to see whether your plan can pay for it.')).toBeInTheDocument();
    const names = screen.getAllByRole('heading').map((h) => h.textContent).filter((t) => ['Boat', 'Roof', 'Someday trip'].includes(t ?? ''));
    expect(names).toEqual(['Roof', 'Boat', 'Someday trip']);
    expect(screen.getByText(/Checked against the Base scenario/)).toBeInTheDocument();
  });

  it('says so when the plan runs short before any goal', async () => {
    answer = { ...funding, planRunsShortAt: 84, goals: goals.map((g) => funded(g.id, 'not-paid-for')) };
    const { container } = renderPage();
    expect(await screen.findByText(/runs short at age 84 before any goal is added/)).toBeInTheDocument();
    expect(within(container).getAllByText("Your plan can't pay for this in full.")).toHaveLength(3);
  });
});
