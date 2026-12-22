import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MaxSpendingResult } from '@retiree-plan/finance-engine';
import { AuthProvider } from '../contexts/AuthContext';
import { MaxSpendingPage } from './MaxSpendingPage';

const result: MaxSpendingResult = {
  fromAge: 62, plannedPerYear: 70_000, shortBeforeRetirement: null,
  answers: [
    { shape: 'level', perYear: 82_345, steps: [{ fromAge: 62, perYear: 82_345 }], ifReturnsAreLower: 73_210, ifYouLiveLonger: 78_000, years: [] },
    { shape: 'more-early', perYear: 90_050, steps: [{ fromAge: 62, perYear: 90_050 }, { fromAge: 75, perYear: 76_540 }], ifReturnsAreLower: 80_000, ifYouLiveLonger: 86_000, years: [] },
  ],
};
let answer: MaxSpendingResult;
const posted: any[] = [];

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><AuthProvider><MaxSpendingPage /></AuthProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  answer = result;
  posted.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const reply = (body: unknown) => new Response(JSON.stringify(body));
    if (url.endsWith('/households')) return reply([{ id: 'h1', name: 'Home' }]);
    if (url.includes('/scenarios/')) return reply([{ id: 's1', name: 'Base' }]);
    posted.push(JSON.parse(String(options?.body)));
    return reply({ scenario: { id: 's1', name: 'Base' }, ...answer });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('MaxSpendingPage', () => {
  it('shows both answers, rounded down, against the plan', async () => {
    renderPage();
    expect(await screen.findByText('$82,300 a year')).toBeInTheDocument();
    expect(screen.getByText('$90,000 a year')).toBeInTheDocument();
    expect(screen.getByText(/room for about \$12,300 more every year/)).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'From age 75 $76,500' })).toBeInTheDocument();
  });

  it('asks again with an amount to leave behind', async () => {
    renderPage();
    await screen.findByText('$82,300 a year');
    const field = screen.getByLabelText('Leave behind, after tax');
    fireEvent.change(field, { target: { value: '250,000' } });
    fireEvent.blur(field);
    await waitFor(() => expect(posted.at(-1)).toEqual({ leaveBehind: 250_000 }));
  });

  it('says when the plan spends too much, or runs short before retirement', async () => {
    answer = { ...result, plannedPerYear: 100_000, shortBeforeRetirement: 59 };
    renderPage();
    expect(await screen.findByText(/about \$17,600 a year more than it can keep up/)).toBeInTheDocument();
    expect(screen.getByText(/runs short at age 59, before retirement/)).toBeInTheDocument();
  });
});
