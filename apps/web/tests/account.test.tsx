import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignIn } from '../src/Account';
import { App } from '../src/App';
import { now, owner } from './fixtures';
import { json, mockApi, noContent, renderPage } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: vi.fn(),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const assertion = {
  id: 'key',
  rawId: 'key',
  type: 'public-key' as const,
  clientExtensionResults: {},
  response: { authenticatorData: 'data', clientDataJSON: 'client', signature: 'sig' },
};
const attestation = {
  id: 'key',
  rawId: 'key',
  type: 'public-key' as const,
  clientExtensionResults: {},
  response: { clientDataJSON: 'client', attestationObject: 'data' },
};
const registrationOptions = { challenge: 'register' };
const signInOptions = { challenge: 'signin' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(browserSupportsWebAuthn).mockReturnValue(true);
});

describe('SignIn', () => {
  it('creates an account without asking for email', async () => {
    const fetch = mockApi({ 'POST /api/auth/register': json(owner, 201) });
    const authorized = vi.fn();
    const { user } = renderPage(<SignIn onSuccess={authorized} />);
    await user.click(screen.getByRole('button', { name: 'Регистрация' }));
    expect(screen.queryByLabelText(/почта|email/i)).toBeNull();
    await user.type(screen.getByLabelText('Имя пользователя'), owner.username);
    await user.type(screen.getByLabelText(/^Пароль/), 'password123');
    await user.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
    await waitFor(() => expect(authorized.mock.calls[0]?.[0]).toEqual(owner));
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/register',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ username: owner.username, password: 'password123' }),
      }),
    );
  });

  it('clears the failed login and its credentials when switching to registration', async () => {
    mockApi({
      'POST /api/auth/login': json({ detail: 'Неверное имя пользователя или пароль.' }, 401),
    });
    const { user } = renderPage(<SignIn onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText('Имя пользователя'), owner.username);
    await user.type(screen.getByLabelText('Пароль'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Войти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Неверное имя пользователя или пароль.',
    );
    await user.click(screen.getByRole('button', { name: 'Регистрация' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Имя пользователя')).toHaveValue('');
    expect(screen.getByLabelText(/^Пароль/)).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Войти с ключом доступа' })).toBeNull();
  });

  it('signs in with a discoverable passkey without entering a username', async () => {
    vi.mocked(startAuthentication).mockResolvedValue(assertion);
    const fetch = mockApi({
      'POST /api/auth/passkeys/options': json({
        challenge_id: 'signed-challenge',
        options: signInOptions,
      }),
      'POST /api/auth/passkeys': json(owner),
    });
    const authorized = vi.fn();
    const { user } = renderPage(<SignIn onSuccess={authorized} />);
    await user.click(screen.getByRole('button', { name: 'Войти с ключом доступа' }));
    await waitFor(() => expect(authorized.mock.calls[0]?.[0]).toEqual(owner));
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: signInOptions });
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/passkeys',
      expect.objectContaining({
        body: JSON.stringify({ challenge_id: 'signed-challenge', credential: assertion }),
      }),
    );
  });

  it.each([
    ['NotAllowedError', 'Операция с ключом доступа отменена'],
    ['AbortError', 'Операция с ключом доступа отменена'],
    ['InvalidStateError', 'Этот ключ доступа уже добавлен.'],
    ['UnknownError', 'Браузер не смог использовать ключ доступа.'],
  ])('reports %s from the WebAuthn browser operation', async (name, message) => {
    vi.mocked(startAuthentication).mockRejectedValue(
      Object.assign(new Error('WebAuthn'), { name }),
    );
    mockApi({
      'POST /api/auth/passkeys/options': json({
        challenge_id: 'challenge',
        options: signInOptions,
      }),
    });
    const { user } = renderPage(<SignIn onSuccess={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Войти с ключом доступа' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it.each(['browser', 'context'])(
    'shows password-only sign-in when WebAuthn is unavailable in the %s',
    (missing) => {
      if (missing === 'browser') vi.mocked(browserSupportsWebAuthn).mockReturnValue(false);
      else vi.stubGlobal('isSecureContext', false);
      renderPage(<SignIn onSuccess={vi.fn()} />);
      expect(screen.queryByRole('button', { name: 'Войти с ключом доступа' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Войти' })).toBeEnabled();
    },
  );
});

describe('Settings', () => {
  it('changes the invitation preference and updates the switch', async () => {
    window.history.replaceState(null, '', '/#settings');
    const fetch = mockApi({
      'GET /api/account': json(owner),
      'GET /api/invitations': json([]),
      'GET /api/account/passkeys': json([]),
      'PATCH /api/account': json({ ...owner, allow_invites: false }),
    });
    const { user } = renderPage(<App />);
    const preference = await screen.findByRole('switch', { name: /Разрешить приглашения/ });
    expect(preference).toBeChecked();
    await user.click(preference);
    await waitFor(() => expect(preference).not.toBeChecked());
    expect(fetch).toHaveBeenCalledWith(
      '/api/account',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ allow_invites: false }),
      }),
    );
  });

  it('adds and deletes a passkey after confirmation', async () => {
    window.history.replaceState(null, '', '/#settings');
    const passkey = { id: 'key-1', created_at: now };
    let passkeys: (typeof passkey)[] = [];
    vi.mocked(startRegistration).mockResolvedValue(attestation);
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const fetch = mockApi({
      'GET /api/account': json(owner),
      'GET /api/invitations': json([]),
      'GET /api/account/passkeys': () => Response.json(passkeys),
      'POST /api/account/passkeys/options': json({
        challenge_id: 'challenge',
        options: registrationOptions,
      }),
      'POST /api/account/passkeys': () => {
        passkeys = [passkey];
        return Response.json(passkey, { status: 201 });
      },
      'DELETE /api/account/passkeys/key-1': () => {
        passkeys = [];
        return noContent();
      },
    });
    const { user } = renderPage(<App />);
    expect(await screen.findByText('Ключей доступа пока нет.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Добавить ключ доступа' }));
    const remove = await screen.findByRole('button', { name: 'Удалить' });
    expect(startRegistration).toHaveBeenCalledWith({ optionsJSON: registrationOptions });
    expect(fetch).toHaveBeenCalledWith(
      '/api/account/passkeys',
      expect.objectContaining({
        body: JSON.stringify({ challenge_id: 'challenge', credential: attestation }),
      }),
    );
    await user.click(remove);
    expect(remove).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith('/api/account/passkeys/key-1', expect.anything());
    await user.click(remove);
    expect(await screen.findByText('Ключей доступа пока нет.')).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('explains why passkeys are unavailable in an insecure context', async () => {
    window.history.replaceState(null, '', '/#settings');
    vi.stubGlobal('isSecureContext', false);
    mockApi({
      'GET /api/account': json(owner),
      'GET /api/invitations': json([]),
      'GET /api/account/passkeys': json([]),
    });
    renderPage(<App />);
    expect(
      await screen.findByText(/Ключи доступа требуют поддерживаемый браузер/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить ключ доступа' })).toBeNull();
  });
});
