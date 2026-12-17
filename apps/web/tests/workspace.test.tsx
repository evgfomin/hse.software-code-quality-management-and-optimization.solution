import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { Home } from '../src/Home';
import { board, boardId, boardUrl, invitation, member, owner } from './fixtures';
import { json, mockApi, noContent, renderPage } from './support';

describe('App', () => {
  it('opens a board by its URL and keeps the boards tab active', async () => {
    window.history.replaceState(null, '', '/#board/' + boardId);
    mockApi({
      'GET /api/account': json(owner),
      'GET /api/invitations': json([]),
      ['GET ' + boardUrl]: json(board),
    });
    const { user } = renderPage(<App />);
    expect(await screen.findByRole('heading', { name: board.title })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Мои доски' })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('link', { name: 'Перейти к содержимому' }));
    expect(screen.getByRole('main')).toHaveFocus();
    expect(window.location.hash).toBe('#board/' + boardId);
  });

  it('falls back to the board list for an invalid board ID', async () => {
    window.history.replaceState(null, '', '/#board/invalid');
    mockApi({
      'GET /api/account': json(owner),
      'GET /api/invitations': json([]),
      'GET /api/boards': json([]),
    });
    renderPage(<App />);
    expect(await screen.findByRole('heading', { name: 'Мои доски' })).toBeInTheDocument();
  });

  it('signs in, navigates the workspace, and logs out', async () => {
    const fetch = mockApi({
      'GET /api/account': json({ detail: 'Войдите в аккаунт.' }, 401),
      'POST /api/auth/login': json(owner),
      'POST /api/auth/logout': noContent,
      'GET /api/boards': json([]),
      'GET /api/invitations': json([]),
      'GET /api/account/passkeys': json([]),
    });
    const { user, client } = renderPage(<App />);
    expect(await screen.findByRole('heading', { name: 'Вход в аккаунт' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Имя пользователя'), owner.username);
    await user.type(screen.getByLabelText('Пароль'), 'valid-password');
    await user.click(screen.getByRole('button', { name: 'Войти' }));
    expect(
      await screen.findByRole('heading', { name: 'Здесь появятся ваши доски' }),
    ).toBeInTheDocument();
    expect(client.getQueryData(['boards'])).toEqual([]);
    await user.click(screen.getByRole('link', { name: 'Настройки' }));
    expect(await screen.findByRole('heading', { name: 'Ключи доступа' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(await screen.findByRole('heading', { name: 'Вход в аккаунт' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(client.getQueryData(['account'])).toBeNull();
    expect(client.getQueryData(['boards'])).toBeUndefined();
  });

  it('retries a failed account request', async () => {
    const routes = {
      'GET /api/account': json({ detail: 'Сервер недоступен.' }, 503),
      'GET /api/boards': json([]),
      'GET /api/invitations': json([]),
    };
    mockApi(routes);
    const { user } = renderPage(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Сервер недоступен.');
    routes['GET /api/account'] = json(owner);
    await user.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: 'Мои доски' })).toBeInTheDocument();
  });
});

describe('Home', () => {
  it('distinguishes owned and shared boards', async () => {
    mockApi({
      'GET /api/boards': json([
        board,
        {
          ...board,
          id: 'shared-board',
          owner_id: member.id,
          title: 'Общая доска',
          description: '',
        },
      ]),
    });
    renderPage(<Home userId={owner.id} />);
    expect(await screen.findByRole('link', { name: new RegExp(board.title) })).toHaveAttribute(
      'href',
      '#board/' + boardId,
    );
    expect(screen.getByText('Владелец')).toBeInTheDocument();
    expect(screen.getByText('Участник')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Общая доска/ })).toHaveAttribute(
      'href',
      '#board/shared-board',
    );
  });

  it('creates a board and navigates to it', async () => {
    const fetch = mockApi({ 'GET /api/boards': json([]), 'POST /api/boards': json(board, 201) });
    const { user } = renderPage(<Home userId={owner.id} />);
    await user.click(screen.getByRole('button', { name: /Создать доску/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Название'), '  ' + board.title + '  ');
    await user.type(screen.getByLabelText('Описание'), board.description);
    await user.click(screen.getByRole('button', { name: 'Создать доску' }));
    await waitFor(() => expect(window.location.hash).toBe('#board/' + boardId));
    expect(fetch).toHaveBeenCalledWith(
      '/api/boards',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: board.title, description: board.description }),
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reports a failure to load boards', async () => {
    mockApi({ 'GET /api/boards': json({ detail: 'Доски недоступны.' }, 503) });
    renderPage(<Home userId={owner.id} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Доски недоступны.');
  });
});

describe('Inbox', () => {
  it.each([
    ['Принять', 'accepted', 'Принято'],
    ['Отклонить', 'declined', 'Отклонено'],
  ] as const)('handles the invitation action %s', async (action, decision, label) => {
    let status: 'pending' | 'accepted' | 'declined' = 'pending';
    const fetch = mockApi({
      'GET /api/account': json(owner),
      'GET /api/boards': json([]),
      'GET /api/invitations': () => Response.json([{ ...invitation, status }]),
      'PATCH /api/invitations/invitation-id': () => {
        status = decision;
        return noContent();
      },
    });
    const { user } = renderPage(<App />);
    expect(await screen.findByLabelText('Новых: 1')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^Приглашения/ }));
    await user.click(await screen.findByRole('button', { name: action }));
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      '/api/invitations/invitation-id',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: decision }),
      }),
    );
    expect(screen.queryByRole('button', { name: 'Принять' })).toBeNull();
    expect(screen.queryByLabelText('Новых: 1')).toBeNull();
    if (decision === 'accepted') {
      expect(screen.getByRole('link', { name: board.title })).toHaveAttribute(
        'href',
        '#board/' + boardId,
      );
    } else {
      expect(screen.queryByRole('link', { name: board.title })).toBeNull();
    }
  });

  it('shows an empty inbox', async () => {
    window.history.replaceState(null, '', '/#invitations');
    mockApi({ 'GET /api/account': json(owner), 'GET /api/invitations': json([]) });
    renderPage(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Приглашений пока нет' }),
    ).toBeInTheDocument();
  });
});
