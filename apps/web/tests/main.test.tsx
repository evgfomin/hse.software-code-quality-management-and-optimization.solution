import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { json, mockApi } from './support';

it('mounts the application at its normal entry point', async () => {
  mockApi({ 'GET /api/account': json({ detail: 'Войдите в аккаунт.' }, 401) });
  document.body.innerHTML = '<div id="root"></div>';
  await import('../src/main');
  expect(await screen.findByRole('heading', { name: 'Вход в аккаунт' })).toBeInTheDocument();
});
