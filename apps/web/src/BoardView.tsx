import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  api,
  boardKey,
  boardPath,
  cardPath,
  type BoardDetail,
  type Card,
  type Column,
  type User,
} from './api';
import { CardForm } from './CardForm';
import { BoardForm } from './Home';
import { Avatar, Modal, Notice, Pending } from './ui';

type Dialog =
  | { kind: 'board' | 'invite' }
  | { kind: 'column'; column?: Column }
  | { kind: 'card'; columnId: string; cardId?: string };

type DropData = {
  columnId: string;
  title: string;
  cardId?: string;
};

type Move = { cardId: string; column_id: string; before_card_id: string | null };

const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (args.pointerCoordinates) {
    const card = hits.find((hit) => hit.data?.droppableContainer.data.current?.cardId);
    return card ? [card] : hits;
  }
  return closestCorners({
    ...args,
    droppableContainers: args.droppableContainers.filter((item) => item.id !== args.active.id),
  });
};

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
  const endpoint = boardPath(boardId) + '/columns' + (column ? '/' + column.id : '');
  const onSuccess = () => {
    void client.invalidateQueries({ queryKey: boardKey(boardId) });
    onClose();
  };
  const save = useMutation({
    mutationFn: (title: string) => api<void>(endpoint, column ? 'PATCH' : 'POST', { title }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => api<void>(endpoint, 'DELETE'), onSuccess });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(String(new FormData(event.currentTarget).get('title')).trim());
  }
  return (
    <Modal title={column ? 'Настройки колонки' : 'Новая колонка'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Название
          <input name="title" required maxLength={100} defaultValue={column?.title} />
        </label>
        <Notice error={save.error ?? remove.error} />
        {column && column.cards.length > 0 && (
          <p className="field-note">Удалить можно только пустую колонку.</p>
        )}
        <footer className="form-actions">
          {column && (
            <button
              type="button"
              className="button danger push-left"
              disabled={column.cards.length > 0 || save.isPending || remove.isPending}
              onClick={() => remove.mutate()}
            >
              Удалить колонку
            </button>
          )}
          <button type="button" className="button secondary" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="button primary"
            disabled={save.isPending || remove.isPending}
          >
            {column ? 'Сохранить' : 'Добавить'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function CardContent({ card, assignee }: { card: Card; assignee?: User }) {
  return (
    <>
      <strong className="task-title">{card.title}</strong>
      {card.description && <span className="task-description">{card.description}</span>}
      {(assignee || card.attachments.length > 0) && (
        <span className="task-footer">
          {assignee && (
            <span className="task-assignee">
              <Avatar username={assignee.username} />
              {assignee.username}
            </span>
          )}
          {card.attachments.length > 0 && <span>Файлы · {card.attachments.length}</span>}
        </span>
      )}
    </>
  );
}

function TaskCard({
  card,
  assignee,
  disabled,
  onOpen,
}: {
  card: Card;
  assignee?: User;
  disabled: boolean;
  onOpen: () => void;
}) {
  const data: DropData = { columnId: card.column_id, cardId: card.id, title: card.title };
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, isDragging, isOver } =
    useSortable({
      id: card.id,
      data,
      disabled: { draggable: disabled, droppable: false },
    });
  return (
    <article
      ref={setNodeRef}
      className={
        'task-card' + (isDragging ? ' is-dragging' : '') + (isOver && !isDragging ? ' is-over' : '')
      }
    >
      <button type="button" className="task-open" onClick={onOpen}>
        <CardContent card={card} assignee={assignee} />
      </button>
      <button
        ref={setActivatorNodeRef}
        className="drag-handle icon-button"
        type="button"
        {...attributes}
        {...listeners}
        aria-label={'Переместить карточку «' + card.title + '»'}
        disabled={disabled}
      >
        ⠿
      </button>
    </article>
  );
}

function BoardLane({
  column,
  index,
  members,
  disabled,
  onEdit,
  onCreate,
  onCard,
}: {
  column: Column;
  index: number;
  members: User[];
  disabled: boolean;
  onEdit: () => void;
  onCreate: () => void;
  onCard: (id: string) => void;
}) {
  const data: DropData = { columnId: column.id, title: column.title };
  const { setNodeRef, isOver } = useDroppable({ id: column.id, data });
  return (
    <section ref={setNodeRef} className={'lane' + (isOver ? ' is-over' : '')}>
      <header className="lane-header">
        <span className={'lane-dot tone-' + (index % 4)} aria-hidden="true" />
        <h2>{column.title}</h2>
        <span className="count" aria-label={'Карточек: ' + column.cards.length}>
          {column.cards.length}
        </span>
        <button
          type="button"
          className="icon-button"
          aria-label={'Настройки колонки «' + column.title + '»'}
          onClick={onEdit}
        >
          ⋯
        </button>
      </header>
      <div className="lane-cards">
        <SortableContext
          items={column.cards.map((card) => card.id)}
          strategy={verticalListSortingStrategy}
        >
          {column.cards.map((card) => (
            <TaskCard
              key={card.id}
              card={card}
              assignee={members.find((member) => member.id === card.assignee_id)}
              disabled={disabled}
              onOpen={() => onCard(card.id)}
            />
          ))}
        </SortableContext>
      </div>
      <button type="button" className="add-card" onClick={onCreate}>
        ＋ Добавить карточку
      </button>
    </section>
  );
}

function applyMove(board: BoardDetail, move: Move): BoardDetail {
  const card = board.columns.flatMap((column) => column.cards).find(({ id }) => id === move.cardId);
  if (!card) return board;
  return {
    ...board,
    columns: board.columns.map((column) => {
      if (column.id !== move.column_id && column.id !== card.column_id) return column;
      const cards = column.cards.filter(({ id }) => id !== card.id);
      if (column.id === move.column_id) {
        const index = cards.findIndex(({ id }) => id === move.before_card_id);
        cards.splice(index < 0 ? cards.length : index, 0, { ...card, column_id: move.column_id });
      }
      return { ...column, cards };
    }),
  };
}

export function BoardView({ boardId, userId }: { boardId: string; userId: string }) {
  const client = useQueryClient();
  const queryKey = boardKey(boardId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const boardQuery = useQuery({
    queryKey,
    queryFn: () => api<BoardDetail>(boardPath(boardId)),
    refetchInterval: 15_000,
  });
  const move = useMutation({
    mutationFn: ({ cardId, ...body }: Move) =>
      api<void>(cardPath(boardId, cardId) + '/position', 'PATCH', body),
    onMutate: async (target) => {
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<BoardDetail>(queryKey);
      if (previous) client.setQueryData(queryKey, applyMove(previous, target));
      return previous;
    },
    onError: (_error, _target, previous) => {
      if (previous) client.setQueryData(queryKey, previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const board = boardQuery.data;
  if (!board)
    return boardQuery.isPending ? (
      <Pending />
    ) : (
      <div className="stack">
        <a href="#boards">← Мои доски</a>
        <Notice error={boardQuery.error} />
      </div>
    );

  const cards = board.columns.flatMap((column) => column.cards);
  const active = cards.find((card) => card.id === activeCardId);
  const selected =
    dialog?.kind === 'card' ? cards.find((card) => card.id === dialog.cardId) : undefined;
  const close = () => setDialog(null);

  function finishDrag(event: DragEndEvent) {
    setActiveCardId(null);
    const source = event.active.data.current as DropData | undefined;
    const target = event.over?.data.current as DropData | undefined;
    if (!source?.cardId || !target || source.cardId === target.cardId || !board) return;
    const destination = board.columns.find((column) => column.id === target.columnId);
    if (!destination) return;
    let beforeId = target.cardId ?? null;
    if (target.cardId) {
      const targetIndex = destination.cards.findIndex((card) => card.id === target.cardId);
      const sourceIndex = destination.cards.findIndex((card) => card.id === source.cardId);
      const translated = event.active.rect.current.translated;
      const over = event.over?.rect;
      const afterTarget =
        sourceIndex >= 0
          ? sourceIndex < targetIndex
          : Boolean(
              translated &&
              over &&
              translated.top + translated.height / 2 > over.top + over.height / 2,
            );
      if (afterTarget) beforeId = destination.cards[targetIndex + 1]?.id ?? null;
    }
    move.mutate({ cardId: source.cardId, column_id: target.columnId, before_card_id: beforeId });
  }

  return (
    <div className="board-page">
      <a className="back-link" href="#boards">
        ← Мои доски
      </a>
      <header className="page-heading page-heading-row board-heading">
        <div>
          <h1>{board.title}</h1>
          {board.description && <p>{board.description}</p>}
        </div>
        <div className="board-actions">
          {userId === board.owner_id && (
            <button className="button secondary" onClick={() => setDialog({ kind: 'board' })}>
              Настройки доски
            </button>
          )}
          <button className="button primary" onClick={() => setDialog({ kind: 'invite' })}>
            Пригласить
          </button>
        </div>
      </header>
      <ul className="board-members plain-list" aria-label="Участники доски">
        {board.members.map((member) => (
          <li
            key={member.id}
            title={member.id === board.owner_id ? 'Владелец доски' : 'Участник доски'}
          >
            <Avatar username={member.username} />
            {member.username}
          </li>
        ))}
      </ul>
      <Notice error={move.error ?? boardQuery.error} />
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={({ active: dragged }) => setActiveCardId(String(dragged.id))}
        onDragEnd={finishDrag}
        onDragCancel={() => setActiveCardId(null)}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              'Нажмите пробел, чтобы взять карточку. Перемещайте её стрелками. Нажмите пробел, чтобы положить, или Escape, чтобы отменить.',
          },
          announcements: {
            onDragStart: ({ active: dragged }) => 'Карточка взята: ' + dragged.data.current?.title,
            onDragOver: ({ over }) =>
              over ? 'Позиция: ' + over.data.current?.title : 'Вне колонки.',
            onDragEnd: ({ over }) =>
              over ? 'Карточка перемещена.' : 'Карточка осталась на месте.',
            onDragCancel: () => 'Перемещение отменено.',
          },
        }}
      >
        <div className="lanes">
          {board.columns.map((column, index) => (
            <BoardLane
              key={column.id}
              column={column}
              index={index}
              members={board.members}
              disabled={move.isPending}
              onEdit={() => setDialog({ kind: 'column', column })}
              onCreate={() => setDialog({ kind: 'card', columnId: column.id })}
              onCard={(cardId) => setDialog({ kind: 'card', columnId: column.id, cardId })}
            />
          ))}
          <button type="button" className="new-lane" onClick={() => setDialog({ kind: 'column' })}>
            ＋ Добавить колонку
          </button>
        </div>
        <DragOverlay dropAnimation={null}>
          {active && (
            <div className="task-card drag-preview">
              <span className="task-open">
                <CardContent
                  card={active}
                  assignee={board.members.find((member) => member.id === active.assignee_id)}
                />
              </span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {dialog?.kind === 'board' && <BoardForm board={board} onClose={close} />}
      {dialog?.kind === 'invite' && <InviteForm board={board} onClose={close} />}
      {dialog?.kind === 'column' && (
        <ColumnForm boardId={boardId} column={dialog.column} onClose={close} />
      )}
      {dialog?.kind === 'card' && (!dialog.cardId || selected) && (
        <CardForm board={board} card={selected} columnId={dialog.columnId} onClose={close} />
      )}
    </div>
  );
}
