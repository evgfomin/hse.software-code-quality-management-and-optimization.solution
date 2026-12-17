import { useEffect, useId, useRef, type ReactNode } from 'react';

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export const formatDate = (date: string) => dateFormat.format(new Date(date));

export function Notice({ error, children }: { error?: Error | null; children?: ReactNode }) {
  const message = error?.message ?? children;
  return message ? (
    <p className="notice" role="alert">
      {message}
    </p>
  ) : null;
}

export function Pending() {
  return (
    <p className="muted" role="status">
      Загрузка…
    </p>
  );
}

export function Avatar({ username }: { username: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {Array.from(username)[0]?.toUpperCase()}
    </span>
  );
}

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true" />
      Доски
    </span>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="dialog-content">
        <header className="dialog-header">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Закрыть" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
