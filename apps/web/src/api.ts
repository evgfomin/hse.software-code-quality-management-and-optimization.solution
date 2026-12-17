import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';

export interface User {
  id: string;
  username: string;
}

export interface Account extends User {
  allow_invites: boolean;
}

export interface Passkey {
  id: string;
  created_at: string;
}

export interface Board {
  id: string;
  title: string;
  description: string;
  owner_id: string;
  created_at: string;
}

export interface BoardDetail extends Board {
  members: User[];
  columns: Column[];
}

export interface Column {
  id: string;
  title: string;
  cards: Card[];
}

export interface Attachment {
  id: string;
  filename: string;
  size: number;
  created_at: string;
}

export interface Card {
  id: string;
  column_id: string;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
  author_id: string;
  assignee_id: string | null;
  attachments: Attachment[];
}

export interface Invitation {
  id: string;
  board_id: string;
  board_title: string;
  inviter_username: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}

export interface CardInput {
  title: string;
  description: string;
  assignee_id: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch('/api' + path, {
      method,
      headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined || isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('Не удалось связаться с сервером. Проверьте подключение.');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => undefined);
    const fallback =
      response.status === 413
        ? 'Максимальный размер файла — 10 МБ.'
        : 'Не удалось выполнить запрос. Попробуйте ещё раз.';
    throw new ApiError(response.status, typeof data?.detail === 'string' ? data.detail : fallback);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export async function getAccount() {
  try {
    return await api<Account>('/account');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export type RegistrationOptions = {
  challenge_id: string;
  options: PublicKeyCredentialCreationOptionsJSON;
};

export type AuthenticationOptions = {
  challenge_id: string;
  options: PublicKeyCredentialRequestOptionsJSON;
};

export const boardKey = (boardId: string) => ['board', boardId] as const;
export const boardsKey = ['boards'] as const;
export const invitationsKey = ['invitations'] as const;
export const accountKey = ['account'] as const;
export const passkeysKey = ['passkeys'] as const;
export const boardPath = (boardId: string) => '/boards/' + boardId;
export const cardPath = (boardId: string, cardId: string) =>
  boardPath(boardId) + '/cards/' + cardId;
