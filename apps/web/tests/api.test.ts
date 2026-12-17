import { describe, expect, it, vi } from 'vitest';
import { ApiError, api, boardKey, boardPath, cardPath, getAccount } from '../src/api';
import { json, mockApi, noContent } from './support';

describe('api', () => {
  it('sends JSON requests and reads JSON responses', async () => {
    const fetch = mockApi({ 'POST /api/boards': json({ id: 'board' }, 201) });
    const body = { title: 'План' };
    await expect(api('/boards', 'POST', body)).resolves.toEqual({ id: 'board' });
    expect(fetch).toHaveBeenCalledWith('/api/boards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  it('lets the browser encode FormData and handles empty responses', async () => {
    const fetch = mockApi({ 'POST /api/upload': noContent });
    const form = new FormData();
    form.append('file', new File(['abc'], 'proof.txt'));
    await expect(api('/upload', 'POST', form)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith('/api/upload', {
      method: 'POST',
      headers: undefined,
      body: form,
    });
  });

  it('converts an API error to a localized message with the status', async () => {
    mockApi({
      'POST /api/invite': json({ detail: 'Этот пользователь не принимает приглашения.' }, 403),
    });
    await expect(api('/invite', 'POST')).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'Этот пользователь не принимает приглашения.',
    });
  });

  it.each([
    [413, 'Максимальный размер файла — 10 МБ.'],
    [502, 'Не удалось выполнить запрос. Попробуйте ещё раз.'],
  ])('uses the fallback message for HTTP %s responses without JSON', async (status, message) => {
    mockApi({ 'GET /api/failed': () => new Response('<html>', { status }) });
    await expect(api('/failed')).rejects.toMatchObject({ status, message });
  });

  it('prefers the server detail to the default upload limit message', async () => {
    mockApi({ 'POST /api/upload': json({ detail: 'Файл слишком большой.' }, 413) });
    await expect(api('/upload', 'POST')).rejects.toMatchObject({
      status: 413,
      message: 'Файл слишком большой.',
    });
  });

  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    await expect(api('/boards')).rejects.toThrow('Не удалось связаться с сервером.');
  });

  it('treats a 401 as signed out and propagates other account errors', async () => {
    const responses = { 'GET /api/account': json({ detail: 'Войдите в аккаунт.' }, 401) };
    mockApi(responses);
    await expect(getAccount()).resolves.toBeNull();
    responses['GET /api/account'] = json({ detail: 'Попробуйте позже.' }, 503);
    await expect(getAccount()).rejects.toBeInstanceOf(ApiError);
  });

  it('composes board and card routes and the board cache key', () => {
    expect(boardKey('a')).toEqual(['board', 'a']);
    expect(boardPath('a')).toBe('/boards/a');
    expect(cardPath('a', 'b')).toBe('/boards/a/cards/b');
  });
});
