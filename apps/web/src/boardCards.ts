import type { DragEndEvent } from '@dnd-kit/core';
import type { BoardDetail, Card } from './api';

export type DropData = {
  columnId: string;
  title: string;
  cardId?: string;
};

export type Move = { cardId: string; column_id: string; before_card_id: string | null };

export function findCard(board: BoardDetail, cardId: string | null | undefined) {
  if (cardId == null) return;
  for (const column of board.columns) {
    const card = column.cards.find(({ id }) => id === cardId);
    if (card) return card;
  }
}

function belowTarget({ active, over }: DragEndEvent) {
  const dragged = active.rect.current.translated;
  const target = over?.rect;
  if (!dragged || !target) return false;
  return dragged.top + dragged.height / 2 > target.top + target.height / 2;
}

function beforeCardId(
  cards: Card[],
  sourceId: string,
  targetId: string | undefined,
  event: DragEndEvent,
) {
  if (!targetId) return targetId ?? null;
  const targetIndex = cards.findIndex((card) => card.id === targetId);
  const sourceIndex = cards.findIndex((card) => card.id === sourceId);
  // Внутри колонки важен порядок карточек, при смене колонки сравниваем их центры.
  const afterTarget = sourceIndex >= 0 ? sourceIndex < targetIndex : belowTarget(event);
  return afterTarget ? (cards[targetIndex + 1]?.id ?? null) : targetId;
}

export function moveFromDrop(board: BoardDetail, event: DragEndEvent): Move | null {
  const source = event.active.data.current as DropData | undefined;
  const target = event.over?.data.current as DropData | undefined;
  if (!source?.cardId || !target || source.cardId === target.cardId) return null;
  const destination = board.columns.find((column) => column.id === target.columnId);
  if (!destination) return null;
  return {
    cardId: source.cardId,
    column_id: target.columnId,
    before_card_id: beforeCardId(destination.cards, source.cardId, target.cardId, event),
  };
}

export function applyMove(board: BoardDetail, move: Move): BoardDetail {
  const card = findCard(board, move.cardId);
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
