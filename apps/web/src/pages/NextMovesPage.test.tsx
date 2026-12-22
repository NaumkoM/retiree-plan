import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { findNextMoves, type CashFlowInput } from '@retiree-plan/finance-engine';
import { AuthProvider } from '../contexts/AuthContext';
import { NextMovesPage } from './NextMovesPage';

const input: CashFlowInput = {
  currentAge: 60, endAge: 90, province: 'ON', employmentIncome: 0, retirementAge: 63, annualExpenses: 70_000,
  inflationRate: 0.02, nominalReturnRate: 0.045, cppStartAge: 65, oasStartAge: 65,
  rrspBalance: 500_000, tfsaBalance: 100_000, nonRegBalance: 100_000, cashBalance: 20_000,
  members: [{ id: 'a', name: 'Alex', province: 'ON', currentAge: 60, cppMonthlyAt65: 1_200 }],
  memberIncomeSources: [{ memberId: 'a', type: 'Employment', annualAmount: 90_000 }],
  liabilities: [{ name: 'Cottage loan', balance: 400_000, interestRate: 0.08, annualPayment: 45_000 }],
};
const posted: any[] = [];

function renderPage(route = '/next-moves') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[route]}><AuthProvider><NextMovesPage /></AuthProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  posted.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.endsWith('/households')) return reply([{ id: 'h1', name: 'Home' }]);
    if (url.includes('/scenarios/')) return reply([{ id: 's1', name: 'Base' }, { id: 's2', name: 'Early' }]);
    if (!url.endsWith('/projections/household/h1/next-moves')) return reply({ message: 'Not found' }, 404);
    const body = JSON.parse(String(options?.body));
    posted.push(body);
    if (body.accepted.includes('cpp:gone:70')) return reply({ message: 'No longer fits' }, 400);
    return reply({ scenario: { id: 's1', name: 'Base' }, ...findNextMoves(input, { accepted: body.accepted }) });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('NextMovesPage', () => {
  it('lists the moves, separates lifestyle changes and says what is out of reach', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'If you are willing to change something' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Alex works until 64' })).toBeInTheDocument();
    expect(screen.getByText(/Pay off Cottage loan this year/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept: Pay off Cottage loan/ })).not.toBeInTheDocument();
  });

  it('accepts a move, asks again with it, and removes it', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept: Alex works until 64' }));
    const remove = await screen.findByRole('button', { name: 'Remove: Alex works until 64' });
    expect(posted.at(-1)).toEqual({ scenarioId: 's1', accepted: ['work:a:64'] });
    expect(await screen.findByRole('button', { name: 'Accept: Alex works until 65' })).toBeInTheDocument();
    fireEvent.click(remove);
    expect(await screen.findByRole('button', { name: 'Accept: Alex works until 64' })).toBeInTheDocument();
  });

  it('shows the working: totals and every year, before and after', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Show the working: Alex works until 64' }));
    const totals = screen.getByRole('table', { name: 'Alex works until 64: totals now and with this move' });
    expect(within(totals).getByText('Tax over the whole plan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show every year' }));
    const years = screen.getByRole('table', { name: 'Alex works until 64: every year now and with this move' });
    expect(within(years).getAllByRole('row')).toHaveLength(32);
  });

  it('offers to start over when an accepted move no longer fits', async () => {
    renderPage('/next-moves?scenarioId=s1&move=cpp:gone:70');
    fireEvent.click(await screen.findByRole('button', { name: 'Start over' }));
    expect(await screen.findByRole('button', { name: 'Accept: Alex works until 64' })).toBeInTheDocument();
  });
});
