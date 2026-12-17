import { describe, expect, it } from 'vitest';
import { applyMove, moveFromDrop } from '../src/boardCards';
import { board, card } from './fixtures';

function setupCardMove() {
  const original = structuredClone(board);
  const [, doing, done] = original.columns;
  doing.cards = [
    { ...card, id: 'first', column_id: doing.id },
    { ...card, id: 'last', column_id: doing.id },
  ];
  done.cards = [{ ...card, id: 'finished', column_id: done.id }];
  const move = { cardId: card.id, column_id: doing.id, before_card_id: 'last' };
  return { original, move };
}

describe('moveFromDrop', () => {
  it('ignores a drop onto the same card', () => {
    const drop = {
      cardId: card.id,
      columnId: card.column_id,
      targetCardId: card.id,
      belowTarget: false,
    };

    expect(moveFromDrop(board, drop)).toBeNull();
  });

  it('uses the card order even when dropped below an earlier card in the same column', () => {
    const { original } = setupCardMove();
    const doing = original.columns[1];
    const move = moveFromDrop(original, {
      cardId: 'last',
      columnId: doing.id,
      targetCardId: 'first',
      belowTarget: true,
    });

    expect(move).toEqual({ cardId: 'last', column_id: doing.id, before_card_id: 'first' });
  });

  it('appends a card dropped below the last card of another column', () => {
    const { original } = setupCardMove();
    const doing = original.columns[1];
    const move = moveFromDrop(original, {
      cardId: card.id,
      columnId: doing.id,
      targetCardId: 'last',
      belowTarget: true,
    });

    expect(move).toEqual({ cardId: card.id, column_id: doing.id, before_card_id: null });
  });
});

describe('applyMove', () => {
  it('moves a card from its old column to the requested position between two cards', () => {
    const { original, move } = setupCardMove();
    const [todo, doing] = applyMove(original, move).columns;

    expect(todo.cards).toEqual([]);
    expect(doing.cards.map(({ id }) => id)).toEqual(['first', card.id, 'last']);
    expect(doing.cards[1]).toEqual({ ...card, column_id: doing.id });
  });

  it('preserves the original board for rollback if the request fails', () => {
    const { original, move } = setupCardMove();
    const snapshot = structuredClone(original);

    const updated = applyMove(original, move);

    expect(updated).not.toBe(original);
    expect(original).toEqual(snapshot);
  });

  it('keeps the unaffected column and its cards intact', () => {
    const { original, move } = setupCardMove();
    const done = original.columns[2];
    const snapshot = structuredClone(done);

    const updated = applyMove(original, move);

    expect(updated.columns[2]).toBe(done);
    expect(updated.columns[2]).toEqual(snapshot);
  });
});
