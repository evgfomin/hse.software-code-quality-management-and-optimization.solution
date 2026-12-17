import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api, boardKey, boardPath, cardPath, type BoardDetail, type Card } from './api';
import { formatDate, Modal, Notice } from './ui';

function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' Б';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(bytes / 1024) + ' КБ';
}

export function CardForm({
  board,
  card,
  columnId,
  onClose,
}: {
  board: BoardDetail;
  card?: Card;
  columnId: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: boardKey(board.id) });
  const save = useMutation({
    mutationFn: (body: {
      title: string;
      description: string;
      assignee_id: string | null;
      column_id: string;
    }) => {
      if (card) return api<void>(cardPath(board.id, card.id), 'PUT', body);
      return api<void>(boardPath(board.id) + '/columns/' + body.column_id + '/cards', 'POST', {
        title: body.title,
        description: body.description,
        assignee_id: body.assignee_id,
      });
    },
    onSuccess: () => {
      void refresh();
      onClose();
    },
  });
  const removeCard = useMutation({
    mutationFn: (id: string) => api<void>(cardPath(board.id, id), 'DELETE'),
    onSuccess: () => {
      void refresh();
      onClose();
    },
  });
  const upload = useMutation({
    mutationFn: ({ file, cardId }: { file: File; cardId: string }) => {
      if (file.size > 10 * 1024 * 1024) throw new Error('Максимальный размер файла — 10 МБ.');
      const body = new FormData();
      body.append('file', file);
      return api(cardPath(board.id, cardId) + '/attachments', 'POST', body);
    },
    onSuccess: refresh,
  });
  const removeFile = useMutation({
    mutationFn: ({ cardId, id }: { cardId: string; id: string }) =>
      api<void>(cardPath(board.id, cardId) + '/attachments/' + id, 'DELETE'),
    onSuccess: refresh,
  });
  const busy = save.isPending || removeCard.isPending || upload.isPending || removeFile.isPending;
  const author = board.members.find((member) => member.id === card?.author_id)?.username;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      title: String(form.get('title')).trim(),
      description: String(form.get('description')).trim(),
      assignee_id: String(form.get('assignee_id')) || null,
      column_id: String(form.get('column_id')),
    });
  }

  return (
    <Modal title={card ? 'Карточка задачи' : 'Новая карточка'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Название
          <input name="title" required maxLength={160} defaultValue={card?.title} />
        </label>
        <label>
          Описание
          <textarea
            name="description"
            rows={4}
            maxLength={10000}
            defaultValue={card?.description}
          />
        </label>
        <div className="form-columns">
          <label>
            Статус
            <select name="column_id" defaultValue={card?.column_id ?? columnId}>
              {board.columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {column.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Исполнитель
            <select name="assignee_id" defaultValue={card?.assignee_id ?? ''}>
              <option value="">Не назначен</option>
              {board.members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.username}
                </option>
              ))}
            </select>
          </label>
        </div>
        {card && (
          <>
            <section className="attachment-section">
              <h3>Вложения</h3>
              {card.attachments.length > 0 ? (
                <ul className="plain-list rows">
                  {card.attachments.map((file) => (
                    <li key={file.id}>
                      <div className="file-name">
                        <a href={'/api' + cardPath(board.id, card.id) + '/attachments/' + file.id}>
                          {file.filename}
                        </a>
                        <span className="field-note">{formatSize(file.size)}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={busy}
                        aria-label={'Удалить файл ' + file.filename}
                        onClick={() => removeFile.mutate({ cardId: card.id, id: file.id })}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Файлов пока нет.</p>
              )}
              <label>
                <span>{upload.isPending ? 'Загрузка файла…' : 'Прикрепить файл'}</span>
                <input
                  type="file"
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) upload.mutate({ file, cardId: card.id });
                    event.currentTarget.value = '';
                  }}
                />
                <span className="field-note">До 10 МБ на файл</span>
              </label>
              <Notice error={upload.error ?? removeFile.error} />
            </section>
            <dl className="metadata">
              <div>
                <dt>Автор</dt>
                <dd>{author ?? '—'}</dd>
              </div>
              <div>
                <dt>Создана</dt>
                <dd>{formatDate(card.created_at)}</dd>
              </div>
              <div>
                <dt>Обновлена</dt>
                <dd>{formatDate(card.updated_at)}</dd>
              </div>
            </dl>
          </>
        )}
        <Notice error={save.error ?? removeCard.error} />
        <footer className="form-actions">
          {card && (
            <button
              type="button"
              className="button danger push-left"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Удалить карточку и её вложения?')) removeCard.mutate(card.id);
              }}
            >
              Удалить карточку
            </button>
          )}
          <button type="button" className="button secondary" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {card ? 'Сохранить' : 'Создать карточку'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
