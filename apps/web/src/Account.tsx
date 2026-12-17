import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  api,
  accountKey,
  passkeysKey,
  type Account,
  type AuthenticationOptions,
  type Passkey,
  type RegistrationOptions,
} from './api';
import { Brand, formatDate, Notice, Pending } from './ui';

function passkeyError(error: unknown) {
  if (error instanceof Error && ['NotAllowedError', 'AbortError'].includes(error.name)) {
    return new Error('Операция с ключом доступа отменена или время ожидания истекло.');
  }
  if (error instanceof Error && error.name === 'InvalidStateError') {
    return new Error('Этот ключ доступа уже добавлен.');
  }
  return new Error('Браузер не смог использовать ключ доступа.');
}

export function SignIn({ onSuccess }: { onSuccess: (account: Account) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const passwords = useMutation({
    mutationFn: (body: { username: string; password: string }) =>
      api<Account>('/auth/' + mode, 'POST', body),
    onSuccess,
  });
  const passkey = useMutation({
    mutationFn: async () => {
      const { challenge_id, options } = await api<AuthenticationOptions>(
        '/auth/passkeys/options',
        'POST',
      );
      const credential = await startAuthentication({ optionsJSON: options }).catch(
        (error: unknown) => {
          throw passkeyError(error);
        },
      );
      return api<Account>('/auth/passkeys', 'POST', { challenge_id, credential });
    },
    onSuccess,
  });
  const busy = passwords.isPending || passkey.isPending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    passkey.reset();
    const form = new FormData(event.currentTarget);
    passwords.mutate({
      username: String(form.get('username')).trim(),
      password: String(form.get('password')),
    });
  }

  return (
    <main className="auth-page">
      <div className="auth-brand">
        <Brand />
      </div>
      <div className="auth-body">
        <section className="auth-intro">
          <h1>Задачи на своих местах.</h1>
          <p>
            Планируйте работу на канбан-досках, назначайте исполнителей и делитесь досками с
            командой.
          </p>
        </section>
        <section className="auth-card">
          <div className="auth-tabs" aria-label="Действия с аккаунтом">
            {(['login', 'register'] as const).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={mode === value}
                disabled={busy}
                onClick={() => {
                  setMode(value);
                  passwords.reset();
                  passkey.reset();
                }}
              >
                {value === 'login' ? 'Вход' : 'Регистрация'}
              </button>
            ))}
          </div>
          <h2>{mode === 'login' ? 'Вход в аккаунт' : 'Создание аккаунта'}</h2>
          <form className="form" onSubmit={submit} key={mode}>
            <label>
              Имя пользователя
              <input
                name="username"
                required
                minLength={3}
                maxLength={32}
                autoComplete="username"
                pattern={'[\\p{L}\\p{N}_.\\-]{3,32}'}
                title="От 3 до 32 букв, цифр, точек, дефисов или подчёркиваний."
              />
            </label>
            <label>
              Пароль
              <input
                type="password"
                name="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
              {mode === 'register' && <span className="field-note">Минимум 8 символов</span>}
            </label>
            <button type="submit" className="button primary" disabled={busy}>
              {passwords.isPending
                ? 'Подождите…'
                : mode === 'login'
                  ? 'Войти'
                  : 'Зарегистрироваться'}
            </button>
          </form>
          {mode === 'login' && browserSupportsWebAuthn() && window.isSecureContext && (
            <button
              type="button"
              className="button secondary passkey-button"
              disabled={busy}
              onClick={() => {
                passwords.reset();
                passkey.mutate();
              }}
            >
              {passkey.isPending ? 'Ожидание ключа…' : 'Войти с ключом доступа'}
            </button>
          )}
          <Notice error={passwords.error ?? passkey.error} />
        </section>
      </div>
    </main>
  );
}

export function Settings({ account }: { account: Account }) {
  const client = useQueryClient();
  const credentials = useQuery({
    queryKey: passkeysKey,
    queryFn: () => api<Passkey[]>('/account/passkeys'),
  });
  const preference = useMutation({
    mutationFn: (allowed: boolean) => api<Account>('/account', 'PATCH', { allow_invites: allowed }),
    onSuccess: (updated) => client.setQueryData(accountKey, updated),
  });
  const addPasskey = useMutation({
    mutationFn: async () => {
      const { challenge_id, options } = await api<RegistrationOptions>(
        '/account/passkeys/options',
        'POST',
      );
      const credential = await startRegistration({ optionsJSON: options }).catch(
        (error: unknown) => {
          throw passkeyError(error);
        },
      );
      return api<Passkey>('/account/passkeys', 'POST', { challenge_id, credential });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: passkeysKey }),
  });
  const removePasskey = useMutation({
    mutationFn: (id: string) => api<void>('/account/passkeys/' + id, 'DELETE'),
    onSuccess: () => client.invalidateQueries({ queryKey: passkeysKey }),
  });
  const canAdd = browserSupportsWebAuthn() && window.isSecureContext;

  return (
    <div className="settings stack">
      <header className="page-heading">
        <h1>Настройки</h1>
        <p>
          Аккаунт <strong>{account.username}</strong>
        </p>
      </header>
      <section className="panel stack">
        <h2>Приглашения на доски</h2>
        <label className="switch-row">
          <input
            type="checkbox"
            role="switch"
            checked={account.allow_invites}
            disabled={preference.isPending}
            onChange={(event) => preference.mutate(event.currentTarget.checked)}
          />
          <span>
            <strong>Разрешить приглашения</strong>
            <span className="field-note">
              Другие пользователи могут отправлять вам приглашения.
            </span>
          </span>
        </label>
        <Notice error={preference.error} />
      </section>
      <section className="panel stack">
        <h2>Ключи доступа</h2>
        <p className="muted">
          Добавьте ключ, чтобы входить с помощью устройства или менеджера паролей.
        </p>
        {credentials.isPending && <Pending />}
        <Notice error={credentials.error} />
        {credentials.data?.length === 0 && <p className="muted">Ключей доступа пока нет.</p>}
        <ul className="plain-list rows">
          {credentials.data?.map((key) => (
            <li key={key.id}>
              <span>Добавлен {formatDate(key.created_at)}</span>
              <button
                type="button"
                className="button secondary compact"
                disabled={removePasskey.isPending}
                onClick={() => {
                  if (window.confirm('Удалить этот ключ доступа?')) removePasskey.mutate(key.id);
                }}
              >
                Удалить
              </button>
            </li>
          ))}
        </ul>
        <Notice error={addPasskey.error ?? removePasskey.error} />
        {canAdd ? (
          <div>
            <button
              type="button"
              className="button primary"
              disabled={addPasskey.isPending}
              onClick={() => addPasskey.mutate()}
            >
              {addPasskey.isPending ? 'Ожидание ключа…' : 'Добавить ключ доступа'}
            </button>
          </div>
        ) : (
          <p className="muted">
            Ключи доступа требуют поддерживаемый браузер и защищённое подключение.
          </p>
        )}
      </section>
    </div>
  );
}
