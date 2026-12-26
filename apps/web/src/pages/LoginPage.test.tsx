import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../contexts/AuthContext';
import { LoginPage } from './LoginPage';

function renderWhen(answer: () => Promise<Response>) {
  const asked = vi.fn(answer);
  vi.stubGlobal('fetch', asked);
  render(<AuthProvider><LoginPage /></AuthProvider>);
  return asked;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LoginPage', () => {
  it('offers to register while the server takes new accounts', async () => {
    renderWhen(async () => new Response('{"open":true}'));
    expect(await screen.findByRole('tab', { name: 'Register' })).toBeTruthy();
  });

  it.each([
    ['is closed', async () => new Response('{"open":false}')],
    ['cannot say', async () => new Response('', { status: 404 })],
  ])('only offers sign-in when the server %s', async (_when, answer) => {
    const asked = renderWhen(answer);
    await waitFor(() => expect(asked).toHaveBeenCalledWith('/api/auth/sign-ups'));
    await asked.mock.results[0].value;
    expect(screen.queryByRole('tab', { name: 'Register' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeTruthy();
  });
});
