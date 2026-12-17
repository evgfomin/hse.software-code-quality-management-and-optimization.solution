import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import {
  api,
  boardKey,
  boardPath,
  cardPath,
  type BoardDetail,
  type Card,
  type CardInput,
} from './api';
import { CardAttachments, useCardAttachments } from './CardAttachments';
import { formatDate, Modal, Notice } from './ui';

type CardValues = CardInput & { column_id: string };

type CardFieldsProps = {
  board: BoardDetail;
  card?: Card;
  columnId: string;
};

function CardFields({ board, card, columnId }: CardFieldsProps) {
  return (
    <>
      <label>
        Название
        <input name="title" required maxLength={160} defaultValue={card?.title} />
      </label>
      <label>
        Описание
        <textarea name="description" rows={4} maxLength={10000} defaultValue={card?.description} />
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
    </>
  );
}

function readCard(form: FormData): CardValues {
  return {
    title: String(form.get('title')).trim(),
    description: String(form.get('description')).trim(),
    assignee_id: String(form.get('assignee_id')) || null,
    column_id: String(form.get('column_id')),
  };
}

export function CardForm({
  board,
  card,
  columnId,
  onClose,
}: CardFieldsProps & { onClose: () => void }) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: boardKey(board.id) });

  function closeAfterChange() {
    void refresh();
    onClose();
  }

  const save = useMutation({
    mutationFn: (body: CardValues) => {
      if (card) return api<void>(cardPath(board.id, card.id), 'PUT', body);
      const { column_id, ...fields } = body;
      return api<void>(boardPath(board.id) + '/columns/' + column_id + '/cards', 'POST', fields);
    },
    onSuccess: closeAfterChange,
  });
  const removeCard = useMutation({
    mutationFn: (id: string) => api<void>(cardPath(board.id, id), 'DELETE'),
    onSuccess: closeAfterChange,
  });
  const attachments = useCardAttachments(board.id, refresh);
  const busy = save.isPending || removeCard.isPending || attachments.isPending;
  const author = board.members.find((member) => member.id === card?.author_id)?.username;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(readCard(new FormData(event.currentTarget)));
  }

  return (
    <Modal title={card ? 'Карточка задачи' : 'Новая карточка'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <CardFields board={board} card={card} columnId={columnId} />
        {card && (
          <>
            <CardAttachments card={card} actions={attachments} busy={busy} />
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
