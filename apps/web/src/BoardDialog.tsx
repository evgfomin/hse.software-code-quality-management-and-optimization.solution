import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api, boardKey, boardPath, type BoardDetail, type Column } from './api';
import { findCard } from './boardCards';
import { CardForm } from './CardForm';
import { BoardForm } from './Home';
import { Modal, Notice } from './ui';

export type Dialog =
  | { kind: 'board' | 'invite' }
  | { kind: 'column'; column?: Column }
  | { kind: 'card'; columnId: string; cardId?: string };

function InviteForm({ board, onClose }: { board: BoardDetail; onClose: () => void }) {
  const send = useMutation({
    mutationFn: (username: string) =>
      api<void>(boardPath(board.id) + '/invitations', 'POST', { username }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = String(new FormData(event.currentTarget).get('username')).trim();
    send.mutate(username);
  }
  return (
    <Modal title="Пригласить на доску" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Имя пользователя
          <input
            name="username"
            required
            minLength={3}
            maxLength={32}
            autoComplete="off"
            disabled={send.isSuccess}
          />
        </label>
        <Notice error={send.error} />
        {send.isSuccess && (
          <p className="success" role="status">
            Приглашение отправлено.
          </p>
        )}
        <footer className="form-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            {send.isSuccess ? 'Готово' : 'Отмена'}
          </button>
          {!send.isSuccess && (
            <button type="submit" className="button primary" disabled={send.isPending}>
              Отправить
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}

function ColumnForm({
  boardId,
  column,
  onClose,
}: {
  boardId: string;
  column?: Column;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const columns = boardPath(boardId) + '/columns';
  const action = column
    ? {
        endpoint: columns + '/' + column.id,
        method: 'PATCH',
        title: 'Настройки колонки',
        label: 'Сохранить',
      }
    : { endpoint: columns, method: 'POST', title: 'Новая колонка', label: 'Добавить' };
  const onSuccess = () => {
    void client.invalidateQueries({ queryKey: boardKey(boardId) });
    onClose();
  };
  const save = useMutation({
    mutationFn: (title: string) => api<void>(action.endpoint, action.method, { title }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => api<void>(action.endpoint, 'DELETE'), onSuccess });
  const busy = save.isPending || remove.isPending;
  const hasCards = Boolean(column?.cards.length);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(String(new FormData(event.currentTarget).get('title')).trim());
  }
  return (
    <Modal title={action.title} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Название
          <input name="title" required maxLength={100} defaultValue={column?.title} />
        </label>
        <Notice error={save.error ?? remove.error} />
        {hasCards && <p className="field-note">Удалить можно только пустую колонку.</p>}
        <footer className="form-actions">
          {column && (
            <button
              type="button"
              className="button danger push-left"
              disabled={hasCards || busy}
              onClick={() => remove.mutate()}
            >
              Удалить колонку
            </button>
          )}
          <button type="button" className="button secondary" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {action.label}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function BoardDialog({
  dialog,
  boardId,
  board,
  onClose,
}: {
  dialog: Dialog;
  boardId: string;
  board: BoardDetail;
  onClose: () => void;
}) {
  switch (dialog.kind) {
    case 'board':
      return <BoardForm board={board} onClose={onClose} />;
    case 'invite':
      return <InviteForm board={board} onClose={onClose} />;
    case 'column':
      return <ColumnForm boardId={boardId} column={dialog.column} onClose={onClose} />;
    case 'card': {
      const selected = findCard(board, dialog.cardId);
      if (dialog.cardId && !selected) return null;
      return (
        <CardForm board={board} card={selected} columnId={dialog.columnId} onClose={onClose} />
      );
    }
  }
}
