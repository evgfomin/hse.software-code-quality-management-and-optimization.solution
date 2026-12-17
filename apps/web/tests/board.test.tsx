import type { DragEndEvent } from '@dnd-kit/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { boardKey } from '../src/api';
import { BoardView } from '../src/BoardView';
import { board, boardId, boardUrl, card, member, now, owner } from './fixtures';
import { json, mockApi, noContent, renderPage } from './support';

const dnd = vi.hoisted(() => ({
  finish: undefined as ((event: DragEndEvent) => void) | undefined,
}));

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof actual.DndContext>) => {
      dnd.finish = props.onDragEnd;
      return <actual.DndContext {...props} />;
    },
  };
});

const cardUrl = boardUrl + '/cards/' + card.id;
const openCard = () => screen.getByRole('button', { name: new RegExp('^' + card.title) });

const bounds = { width: 100, height: 100, top: 0, bottom: 100, left: 0, right: 100 };

function drop(
  target: { columnId: string; cardId?: string } | null,
  translated: typeof bounds | null = bounds,
) {
  dnd.finish?.({
    activatorEvent: new KeyboardEvent('keydown'),
    active: {
      id: card.id,
      data: { current: { columnId: card.column_id, cardId: card.id } },
      rect: { current: { initial: bounds, translated } },
    },
    collisions: null,
    delta: { x: 0, y: 0 },
    over: target && {
      id: target.cardId ?? target.columnId,
      data: { current: target },
      disabled: false,
      rect: bounds,
    },
  });
}

describe('BoardView', () => {
  it('lets an owner edit board settings', async () => {
    let detail = board;
    const fetch = mockApi({
      ['GET ' + boardUrl]: () => Response.json(detail),
      ['PATCH ' + boardUrl]: () => {
        detail = { ...board, title: 'Обновлённое название' };
        return Response.json(detail);
      },
    });
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: 'Настройки доски' }));
    const name = screen.getByLabelText('Название');
    expect(name).toHaveValue(board.title);
    await user.clear(name);
    await user.type(name, 'Обновлённое название');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(
      await screen.findByRole('heading', { name: 'Обновлённое название' }),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(boardUrl, expect.objectContaining({ method: 'PATCH' }));
  });

  it('displays members, card summaries and member actions', async () => {
    mockApi({ ['GET ' + boardUrl]: json(board) });
    renderPage(<BoardView boardId={boardId} userId={member.id} />);
    expect(await screen.findByRole('heading', { name: board.title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Настройки доски' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Пригласить' })).toBeEnabled();
    const people = screen.getByRole('list', { name: 'Участники доски' });
    expect(within(people).getByText(member.username)).toBeInTheDocument();
    expect(openCard()).toHaveTextContent('Файлы · 1');
    expect(openCard()).toHaveTextContent(member.username);
    expect(screen.getByRole('button', { name: /Переместить карточку/ })).toBeEnabled();
  });

  it('reports an inaccessible board', async () => {
    mockApi({ ['GET ' + boardUrl]: json({ detail: 'Доска не найдена.' }, 404) });
    renderPage(<BoardView boardId={boardId} userId={member.id} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Доска не найдена.');
    expect(screen.getByRole('link', { name: /Мои доски/ })).toHaveAttribute('href', '#boards');
  });

  it('shows blocked invites and lets a member retry with another username', async () => {
    const fetch = mockApi({
      ['GET ' + boardUrl]: json(board),
      ['POST ' + boardUrl + '/invitations']: ({ body }) =>
        JSON.parse(String(body)).username === 'blocked'
          ? Response.json(
              { detail: 'Этот пользователь не принимает приглашения.' },
              { status: 403 },
            )
          : noContent(),
    });
    const { user } = renderPage(<BoardView boardId={boardId} userId={member.id} />);
    await user.click(await screen.findByRole('button', { name: 'Пригласить' }));
    const username = screen.getByLabelText('Имя пользователя');
    await user.type(username, 'blocked');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Этот пользователь не принимает приглашения.',
    );
    await user.clear(username);
    await user.type(username, 'teammate');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('Приглашение отправлено.')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      boardUrl + '/invitations',
      expect.objectContaining({
        body: JSON.stringify({ username: 'teammate' }),
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('creates, renames and deletes a column', async () => {
    let detail = board;
    const column = { id: 'review', title: 'На проверке', cards: [] };
    const path = boardUrl + '/columns';
    const fetch = mockApi({
      ['GET ' + boardUrl]: () => Response.json(detail),
      ['POST ' + path]: () => {
        detail = { ...board, columns: [...board.columns, column] };
        return noContent();
      },
      ['PATCH ' + path + '/review']: () => {
        detail = { ...board, columns: [...board.columns, { ...column, title: 'Ревью' }] };
        return noContent();
      },
      ['DELETE ' + path + '/review']: () => {
        detail = board;
        return noContent();
      },
    });
    const { user } = renderPage(<BoardView boardId={boardId} userId={member.id} />);
    await user.click(await screen.findByRole('button', { name: /Добавить колонку/ }));
    await user.type(screen.getByLabelText('Название'), column.title);
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    await user.click(
      await screen.findByRole('button', { name: 'Настройки колонки «На проверке»' }),
    );
    await user.clear(screen.getByLabelText('Название'));
    await user.type(screen.getByLabelText('Название'), 'Ревью');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    await user.click(await screen.findByRole('button', { name: 'Настройки колонки «Ревью»' }));
    await user.click(screen.getByRole('button', { name: 'Удалить колонку' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Ревью' })).toBeNull());
    expect(fetch).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST' }));
    expect(fetch).toHaveBeenCalledWith(
      path + '/review',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('disables deleting a column that contains a card', async () => {
    mockApi({ ['GET ' + boardUrl]: json(board) });
    const { user } = renderPage(<BoardView boardId={boardId} userId={member.id} />);
    await user.click(
      await screen.findByRole('button', { name: 'Настройки колонки «К выполнению»' }),
    );
    expect(screen.getByRole('button', { name: 'Удалить колонку' })).toBeDisabled();
    expect(screen.getByText('Удалить можно только пустую колонку.')).toBeInTheDocument();
  });

  it('keeps a column open if the server refuses its deletion', async () => {
    mockApi({
      ['GET ' + boardUrl]: json(board),
      ['DELETE ' + boardUrl + '/columns/doing-id']: json({ detail: 'Колонка уже заполнена.' }, 409),
    });
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: 'Настройки колонки «В работе»' }));
    await user.click(screen.getByRole('button', { name: 'Удалить колонку' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Колонка уже заполнена.');
    expect(screen.getByLabelText('Название')).toHaveValue('В работе');
    await user.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('CardForm', () => {
  it('shows changes to attachments and hides the editor if the card disappears', async () => {
    mockApi({ ['GET ' + boardUrl]: json(board) });
    const { user, client } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: new RegExp('^' + card.title) }));
    expect(screen.getByRole('link', { name: 'отчёт.txt' })).toBeInTheDocument();

    const [todo, doing, done] = board.columns;
    const empty = { ...todo, cards: [] };
    const moved = { ...card, column_id: doing.id, attachments: [] };
    client.setQueryData(boardKey(boardId), {
      ...board,
      columns: [empty, { ...doing, cards: [moved] }, done],
    });
    expect(await screen.findByText('Файлов пока нет.')).toBeInTheDocument();
    expect(screen.getByLabelText('Название')).toHaveValue(card.title);

    client.setQueryData(boardKey(boardId), { ...board, columns: [empty, doing, done] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('creates a card in the selected column with an assignee', async () => {
    const destination = boardUrl + '/columns/doing-id/cards';
    const fetch = mockApi({ ['GET ' + boardUrl]: json(board), ['POST ' + destination]: noContent });
    const { user } = renderPage(<BoardView boardId={boardId} userId={member.id} />);
    await user.click((await screen.findAllByRole('button', { name: /Добавить карточку/ }))[0]);
    await user.type(screen.getByLabelText('Название'), 'Новая задача');
    await user.type(screen.getByLabelText('Описание'), 'Проверить компоненты');
    await user.selectOptions(screen.getByLabelText('Статус'), 'doing-id');
    await user.selectOptions(screen.getByLabelText('Исполнитель'), member.id);
    await user.click(screen.getByRole('button', { name: 'Создать карточку' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).toHaveBeenCalledWith(
      destination,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          title: 'Новая задача',
          description: 'Проверить компоненты',
          assignee_id: member.id,
        }),
      }),
    );
  });

  it('shows card metadata and saves edits with a new status', async () => {
    const fetch = mockApi({ ['GET ' + boardUrl]: json(board), ['PUT ' + cardUrl]: noContent });
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: new RegExp('^' + card.title) }));
    const dialog = screen.getByRole('dialog');
    const author = within(dialog).getByText('Автор');
    expect(author.parentElement).toHaveTextContent(owner.username);
    expect(within(dialog).getByText('Создана')).toBeInTheDocument();
    expect(within(dialog).getByText('Обновлена')).toBeInTheDocument();
    expect(within(dialog).getByText('15 Б')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'отчёт.txt' })).toHaveAttribute(
      'href',
      cardUrl + '/attachments/file-1',
    );
    await user.selectOptions(screen.getByLabelText('Статус'), 'done-id');
    await user.selectOptions(screen.getByLabelText('Исполнитель'), '');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).toHaveBeenCalledWith(
      cardUrl,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          title: card.title,
          description: card.description,
          assignee_id: null,
          column_id: 'done-id',
        }),
      }),
    );
  });

  it('accepts a file at the 10 MiB limit and waits for the upload before saving', async () => {
    let finish!: (response: Response) => void;
    const upload = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const endpoint = cardUrl + '/attachments';
    const fetch = mockApi({ ['GET ' + boardUrl]: json(board), ['POST ' + endpoint]: () => upload });
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: new RegExp('^' + card.title) }));
    const file = new File([], 'limit.txt');
    Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/^Прикрепить файл/), file);
    const save = screen.getByRole('button', { name: 'Сохранить' });
    await waitFor(() => expect(save).toBeDisabled());
    expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'POST' }));
    finish(Response.json({ detail: 'Загрузка прервана.' }, { status: 409 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Загрузка прервана.');
    expect(save).toBeEnabled();
  });

  it('rejects oversized uploads and uploads and removes a normal attachment', async () => {
    const uploaded = { id: 'file-2', filename: 'план.txt', size: 2048, created_at: now };
    let attachments = card.attachments;
    let receivedFile: FormDataEntryValue | null = null;
    const fetch = mockApi({
      ['GET ' + boardUrl]: () =>
        Response.json({
          ...board,
          columns: [
            { ...board.columns[0], cards: [{ ...card, attachments }] },
            ...board.columns.slice(1),
          ],
        }),
      ['POST ' + cardUrl + '/attachments']: (request) => {
        receivedFile = (request.body as FormData).get('file');
        attachments = [...attachments, uploaded];
        return Response.json(uploaded, { status: 201 });
      },
      ['DELETE ' + cardUrl + '/attachments/file-2']: () => {
        attachments = card.attachments;
        return noContent();
      },
    });
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: new RegExp('^' + card.title) }));
    const fileInput = screen.getByLabelText(/^Прикрепить файл/);
    const tooBig = new File([], 'big.txt');
    Object.defineProperty(tooBig, 'size', { value: 10 * 1024 * 1024 + 1 });
    await user.upload(fileInput, tooBig);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Максимальный размер файла — 10 МБ.',
    );
    expect(fetch).not.toHaveBeenCalledWith(cardUrl + '/attachments', expect.anything());
    await user.upload(fileInput, new File(['план'], uploaded.filename));
    expect(await screen.findByRole('link', { name: uploaded.filename })).toBeInTheDocument();
    expect(screen.getByText('2 КБ')).toBeInTheDocument();
    expect(receivedFile).toBeInstanceOf(File);
    expect(receivedFile).toMatchObject({ name: uploaded.filename });
    await user.click(screen.getByRole('button', { name: 'Удалить файл ' + uploaded.filename }));
    await waitFor(() => expect(screen.queryByRole('link', { name: uploaded.filename })).toBeNull());
  });

  it('deletes a card after confirmation', async () => {
    const fetch = mockApi({ ['GET ' + boardUrl]: json(board), ['DELETE ' + cardUrl]: noContent });
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { user } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await user.click(await screen.findByRole('button', { name: new RegExp('^' + card.title) }));
    const deleteCard = screen.getByRole('button', { name: 'Удалить карточку' });
    await user.click(deleteCard);
    expect(fetch).not.toHaveBeenCalledWith(cardUrl, expect.anything());
    await user.click(deleteCard);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).toHaveBeenCalledWith(cardUrl, expect.objectContaining({ method: 'DELETE' }));
  });
});

describe('card drop', () => {
  it.each([
    { center: null, beforeId: 'target' },
    { center: 49, beforeId: 'target' },
    { center: 50, beforeId: 'target' },
    { center: 51, beforeId: 'next' },
  ])(
    'inserts before $beforeId when dragged into another column at y=$center',
    async ({ center, beforeId }) => {
      const [todo, doing, done] = board.columns;
      const target = { ...card, id: 'target', column_id: doing.id, title: 'Ревью' };
      const next = { ...target, id: 'next', title: 'Отчёт' };
      const detail = { ...board, columns: [todo, { ...doing, cards: [target, next] }, done] };
      const endpoint = cardUrl + '/position';
      const fetch = mockApi({
        ['GET ' + boardUrl]: json(detail),
        ['PATCH ' + endpoint]: noContent,
      });
      renderPage(<BoardView boardId={boardId} userId={owner.id} />);
      await screen.findByRole('heading', { name: board.title });

      const translated =
        center === null ? null : { ...bounds, top: center - 20, bottom: center + 20, height: 40 };
      await act(async () => drop({ columnId: doing.id, cardId: target.id }, translated));
      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
          endpoint,
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({ column_id: doing.id, before_card_id: beforeId }),
          }),
        ),
      );
    },
  );

  it('optimistically changes the status and rolls back a failed move', async () => {
    let resolve!: (response: Response) => void;
    const request = new Promise<Response>((finish) => {
      resolve = finish;
    });
    const fetch = mockApi({
      ['GET ' + boardUrl]: json(board),
      ['PATCH ' + cardUrl + '/position']: () => request,
    });
    const { client } = renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await screen.findByRole('heading', { name: board.title });
    await act(async () => drop({ columnId: 'doing-id' }));
    await waitFor(() => {
      expect(
        client.getQueryData<typeof board>(boardKey(boardId))?.columns[1].cards[0]?.column_id,
      ).toBe('doing-id');
    });
    expect(fetch).toHaveBeenCalledWith(
      cardUrl + '/position',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ column_id: 'doing-id', before_card_id: null }),
      }),
    );
    await act(async () =>
      resolve(Response.json({ detail: 'Расположение изменилось.' }, { status: 409 })),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Расположение изменилось.');
    expect(client.getQueryData<typeof board>(boardKey(boardId))?.columns[0].cards[0]?.id).toBe(
      card.id,
    );
  });

  it('ignores missing targets and persists order within a column', async () => {
    const second = { ...card, id: 'card-2', title: 'Ревью' };
    const third = { ...card, id: 'card-3', title: 'Подготовить отчёт' };
    let detail = {
      ...board,
      columns: [{ ...board.columns[0], cards: [card, second, third] }, ...board.columns.slice(1)],
    };
    const endpoint = cardUrl + '/position';
    const fetch = mockApi({
      ['GET ' + boardUrl]: () => Response.json(detail),
      ['PATCH ' + endpoint]: () => {
        detail = {
          ...board,
          columns: [
            { ...board.columns[0], cards: [second, card, third] },
            ...board.columns.slice(1),
          ],
        };
        return noContent();
      },
    });
    renderPage(<BoardView boardId={boardId} userId={owner.id} />);
    await screen.findByRole('heading', { name: board.title });
    await act(async () => drop(null));
    await act(async () => drop({ columnId: 'missing-column' }));
    expect(fetch).not.toHaveBeenCalledWith(endpoint, expect.anything());
    await act(async () => drop({ columnId: card.column_id, cardId: second.id }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        endpoint,
        expect.objectContaining({
          body: JSON.stringify({ column_id: card.column_id, before_card_id: third.id }),
        }),
      ),
    );
  });
});
