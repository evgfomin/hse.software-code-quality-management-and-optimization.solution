import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { SignIn, Settings } from './Account';
import { accountKey, api, getAccount, invitationsKey, type Account, type Invitation } from './api';
import { BoardView } from './BoardView';
import { Home, Inbox } from './Home';
import { Avatar, Brand, Notice, Pending } from './ui';

function subscribeToLocation(callback: () => void) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

function getLocation() {
  return window.location.hash;
}

function Workspace({ account }: { account: Account }) {
  const client = useQueryClient();
  const hash = useSyncExternalStore(subscribeToLocation, getLocation);
  const page = hash === '#invitations' || hash === '#settings' ? hash : '#boards';
  const invitations = useQuery({
    queryKey: invitationsKey,
    queryFn: () => api<Invitation[]>('/invitations'),
    refetchInterval: 15_000,
  });
  const count =
    invitations.data?.filter((invitation) => invitation.status === 'pending').length ?? 0;
  const logout = useMutation({
    mutationFn: () => api<void>('/auth/logout', 'POST'),
    onSuccess: async () => {
      await client.cancelQueries();
      client.setQueryData(accountKey, null);
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== accountKey[0] });
      window.location.hash = '#boards';
    },
  });

  function renderPage() {
    if (page === '#settings') return <Settings account={account} />;
    if (page === '#invitations') {
      return (
        <Inbox
          invitations={invitations.data ?? []}
          loading={invitations.isPending}
          error={invitations.error}
        />
      );
    }

    const boardId = /^#board\/([a-f0-9-]{36})$/i.exec(hash)?.[1];
    if (boardId) return <BoardView key={boardId} boardId={boardId} userId={account.id} />;
    return <Home userId={account.id} />;
  }

  return (
    <div className="workspace">
      <a
        className="skip-link"
        href="#workspace-main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('workspace-main')?.focus();
        }}
      >
        Перейти к содержимому
      </a>
      <aside className="sidebar">
        <a className="brand-link" href="#boards" aria-label="Доски, главная">
          <Brand />
        </a>
        <nav className="nav" aria-label="Основная навигация">
          <a href="#boards" aria-current={page === '#boards' ? 'page' : undefined}>
            <span className="nav-symbol" aria-hidden="true">
              ▥
            </span>
            <span>Мои доски</span>
          </a>
          <a href="#invitations" aria-current={page === '#invitations' ? 'page' : undefined}>
            <span className="nav-symbol" aria-hidden="true">
              ✉
            </span>
            <span>Приглашения</span>
            {count > 0 && (
              <span className="nav-count" aria-label={'Новых: ' + count}>
                {count}
              </span>
            )}
          </a>
          <a href="#settings" aria-current={page === '#settings' ? 'page' : undefined}>
            <span className="nav-symbol" aria-hidden="true">
              ⚙
            </span>
            <span>Настройки</span>
          </a>
        </nav>
        <footer className="profile">
          <div className="profile-name">
            <Avatar username={account.username} />
            <span>{account.username}</span>
          </div>
          <button
            type="button"
            className="logout"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Выйти
          </button>
          <Notice error={logout.error} />
        </footer>
      </aside>
      <main className="main-content" id="workspace-main" tabIndex={-1}>
        {renderPage()}
      </main>
    </div>
  );
}

export function App() {
  const client = useQueryClient();
  const account = useQuery({ queryKey: accountKey, queryFn: getAccount });
  if (account.isPending)
    return (
      <main className="centered">
        <Pending />
      </main>
    );
  if (account.isError && !account.data) {
    return (
      <main className="centered stack">
        <Notice error={account.error} />
        <button className="button primary" onClick={() => void account.refetch()}>
          Повторить
        </button>
      </main>
    );
  }
  if (!account.data) {
    return (
      <SignIn
        onSuccess={(user) => {
          client.removeQueries({ predicate: (query) => query.queryKey[0] !== accountKey[0] });
          client.setQueryData(accountKey, user);
        }}
      />
    );
  }
  return <Workspace account={account.data} />;
}
