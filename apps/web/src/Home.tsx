import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  api,
  boardKey,
  boardPath,
  boardsKey,
  invitationsKey,
  type Board,
  type Invitation,
} from './api';
import { formatDate, Modal, Notice, Pending } from './ui';

export function BoardForm({ board, onClose }: { board?: Board; onClose: () => void }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { title: string; description: string }) =>
      board ? api<Board>(boardPath(board.id), 'PATCH', body) : api<Board>('/boards', 'POST', body),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: boardsKey });
      void client.invalidateQueries({ queryKey: boardKey(saved.id) });
      onClose();
      window.location.hash = '#board/' + saved.id;
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      title: String(form.get('title')).trim(),
      description: String(form.get('description')).trim(),
    });
  }

  return (
    <Modal title={board ? 'Настройки доски' : 'Новая доска'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Название
          <input name="title" required maxLength={100} defaultValue={board?.title} />
        </label>
        <label>
          Описание
          <textarea name="description" rows={3} maxLength={500} defaultValue={board?.description} />
        </label>
        <Notice error={save.error} />
        <footer className="form-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="button primary" disabled={save.isPending}>
            {board ? 'Сохранить' : 'Создать доску'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function Home({ userId }: { userId: string }) {
  const [creating, setCreating] = useState(false);
  const boards = useQuery({ queryKey: boardsKey, queryFn: () => api<Board[]>('/boards') });

  return (
    <>
      <header className="page-heading page-heading-row">
        <div>
          <h1>Мои доски</h1>
          <p>Ваши доски и доски, к которым у вас есть доступ.</p>
        </div>
        <button className="button primary" onClick={() => setCreating(true)}>
          ＋ Создать доску
        </button>
      </header>
      {boards.isPending && <Pending />}
      <Notice error={boards.error} />
      {boards.data?.length === 0 && (
        <section className="empty panel">
          <h2>Здесь появятся ваши доски</h2>
          <p>Создайте доску, чтобы добавить первые задачи.</p>
        </section>
      )}
      <div className="board-grid">
        {boards.data?.map((board) => (
          <a className="board-tile" key={board.id} href={'#board/' + board.id}>
            <div className="tile-header">
              <span className="tile-icon" aria-hidden="true">
                ▥
              </span>
              <span className="muted">{board.owner_id === userId ? 'Владелец' : 'Участник'}</span>
            </div>
            <h2>{board.title}</h2>
            {board.description && <p>{board.description}</p>}
          </a>
        ))}
      </div>
      {creating && <BoardForm onClose={() => setCreating(false)} />}
    </>
  );
}

export function Inbox({
  invitations,
  loading,
  error,
}: {
  invitations: Invitation[];
  loading: boolean;
  error: Error | null;
}) {
  const client = useQueryClient();
  const decision = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'accepted' | 'declined' }) =>
      api<void>('/invitations/' + id, 'PATCH', { status }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: invitationsKey }),
        client.invalidateQueries({ queryKey: boardsKey }),
      ]);
    },
  });
  const ordered = [...invitations].sort(
    (a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'),
  );

  return (
    <div className="settings stack">
      <header className="page-heading">
        <h1>Приглашения</h1>
        <p>Приглашения на общие доски и история ответов.</p>
      </header>
      {loading && <Pending />}
      <Notice error={error ?? decision.error} />
      {!loading && !error && !invitations.length && (
        <section className="empty panel">
          <h2>Приглашений пока нет</h2>
        </section>
      )}
      {ordered.length > 0 && (
        <ul className="plain-list inbox">
          {ordered.map((invitation) => (
            <li key={invitation.id} className="panel">
              <div>
                <h2>
                  {invitation.status === 'accepted' ? (
                    <a href={'#board/' + invitation.board_id}>{invitation.board_title}</a>
                  ) : (
                    invitation.board_title
                  )}
                </h2>
                <p className="muted">
                  {invitation.inviter_username} · {formatDate(invitation.created_at)}
                </p>
              </div>
              {invitation.status === 'pending' ? (
                <div className="inbox-actions">
                  <button
                    className="button secondary compact"
                    disabled={decision.isPending}
                    onClick={() => decision.mutate({ id: invitation.id, status: 'declined' })}
                  >
                    Отклонить
                  </button>
                  <button
                    className="button primary compact"
                    disabled={decision.isPending}
                    onClick={() => decision.mutate({ id: invitation.id, status: 'accepted' })}
                  >
                    Принять
                  </button>
                </div>
              ) : (
                <span className={'invitation-status ' + invitation.status}>
                  {invitation.status === 'accepted' ? 'Принято' : 'Отклонено'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
