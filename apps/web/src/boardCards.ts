import type { BoardDetail, Card } from './api';

export type CardDrop = {
  cardId: string;
  columnId: string;
  targetCardId?: string;
  belowTarget: boolean;
};

export type Move = { cardId: string; column_id: string; before_card_id: string | null };

export function findCard(board: BoardDetail, cardId: string | null | undefined) {
  if (cardId == null) return;
  for (const column of board.columns) {
    const card = column.cards.find(({ id }) => id === cardId);
    if (card) return card;
  }
}

function beforeCardId(cards: Card[], { cardId, targetCardId, belowTarget }: CardDrop) {
  if (!targetCardId) return targetCardId ?? null;
  const targetIndex = cards.findIndex((card) => card.id === targetCardId);
  const sourceIndex = cards.findIndex((card) => card.id === cardId);
  // Внутри колонки позицию определяет порядок карточек, между колонками — место отпускания.
  const afterTarget = sourceIndex >= 0 ? sourceIndex < targetIndex : belowTarget;
  return afterTarget ? (cards[targetIndex + 1]?.id ?? null) : targetCardId;
}

export function moveFromDrop(board: BoardDetail, drop: CardDrop): Move | null {
  if (drop.cardId === drop.targetCardId) return null;
  const destination = board.columns.find((column) => column.id === drop.columnId);
  if (!destination) return null;
  return {
    cardId: drop.cardId,
    column_id: drop.columnId,
    before_card_id: beforeCardId(destination.cards, drop),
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
