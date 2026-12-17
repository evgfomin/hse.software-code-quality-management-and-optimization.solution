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
import { useState } from 'react';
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
import { applyMove, findCard, moveFromDrop, type CardDrop, type Move } from './boardCards';
import { BoardDialog, type Dialog } from './BoardDialog';
import { Avatar, Notice, Pending } from './ui';

type DropData = {
  columnId: string;
  title: string;
  cardId?: string;
};

function readCardDrop({ active, over }: DragEndEvent): CardDrop | null {
  const source = active.data.current as DropData | undefined;
  const target = over?.data.current as DropData | undefined;
  if (!source?.cardId || !target) return null;

  const dragged = active.rect.current.translated;
  const rect = over?.rect;
  return {
    cardId: source.cardId,
    columnId: target.columnId,
    targetCardId: target.cardId,
    belowTarget: Boolean(
      dragged && rect && dragged.top + dragged.height / 2 > rect.top + rect.height / 2,
    ),
  };
}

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

function useCardMove(boardId: string) {
  const client = useQueryClient();
  const queryKey = boardKey(boardId);
  return useMutation({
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
}

export function BoardView({ boardId, userId }: { boardId: string; userId: string }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const boardQuery = useQuery({
    queryKey: boardKey(boardId),
    queryFn: () => api<BoardDetail>(boardPath(boardId)),
    refetchInterval: 15_000,
  });
  const move = useCardMove(boardId);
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

  const active = findCard(board, activeCardId);

  const finishDrag = (event: DragEndEvent) => {
    setActiveCardId(null);
    const drop = readCardDrop(event);
    if (!drop) return;
    const target = moveFromDrop(board, drop);
    if (target) move.mutate(target);
  };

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
      {dialog && (
        <BoardDialog
          dialog={dialog}
          boardId={boardId}
          board={board}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
