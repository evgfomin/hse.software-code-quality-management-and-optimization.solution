import type { Account, BoardDetail, Card, Invitation } from '../src/api';

export const now = '2026-12-08T10:00:00Z';
export const owner: Account = { id: 'owner-id', username: 'Надежда', allow_invites: true };
export const member = { id: 'member-id', username: 'Даниил' };
export const boardId = 'c1493bb2-797a-48a5-b79a-818818e70b2c';
export const boardUrl = '/api/boards/' + boardId;
export const card: Card = {
  id: 'card-1',
  column_id: 'todo-id',
  title: 'Проверить сборку',
  description: 'Сверить результаты',
  author_id: owner.id,
  assignee_id: member.id,
  created_at: now,
  updated_at: now,
  attachments: [{ id: 'file-1', filename: 'отчёт.txt', size: 15, created_at: now }],
};
export const board: BoardDetail = {
  id: boardId,
  title: 'План команды',
  description: 'Задачи спринта',
  owner_id: owner.id,
  created_at: now,
  members: [owner, member],
  columns: [
    { id: card.column_id, title: 'К выполнению', cards: [card] },
    { id: 'doing-id', title: 'В работе', cards: [] },
    { id: 'done-id', title: 'Готово', cards: [] },
  ],
};
export const invitation: Invitation = {
  id: 'invitation-id',
  board_id: boardId,
  board_title: board.title,
  inviter_username: owner.username,
  status: 'pending',
  created_at: now,
};
