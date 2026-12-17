import { useMutation } from '@tanstack/react-query';
import { api, ATTACHMENT_SIZE_ERROR, cardPath, MAX_ATTACHMENT_SIZE_MB, type Card } from './api';
import { Notice } from './ui';

function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' Б';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(bytes / 1024) + ' КБ';
}

export function useCardAttachments(boardId: string, refresh: () => Promise<void>) {
  const path = (cardId: string) => cardPath(boardId, cardId) + '/attachments';
  const upload = useMutation({
    mutationFn: ({ file, cardId }: { file: File; cardId: string }) => {
      if (file.size > MAX_ATTACHMENT_SIZE_MB * 1024 * 1024) throw new Error(ATTACHMENT_SIZE_ERROR);
      const body = new FormData();
      body.append('file', file);
      return api(path(cardId), 'POST', body);
    },
    onSuccess: refresh,
  });
  const removeFile = useMutation({
    mutationFn: ({ cardId, id }: { cardId: string; id: string }) =>
      api<void>(path(cardId) + '/' + id, 'DELETE'),
    onSuccess: refresh,
  });
  return { path, upload, removeFile, isPending: upload.isPending || removeFile.isPending };
}

export function CardAttachments({
  card,
  actions,
  busy,
}: {
  card: Card;
  actions: ReturnType<typeof useCardAttachments>;
  busy: boolean;
}) {
  const { path, upload, removeFile } = actions;
  return (
    <section className="attachment-section">
      <h3>Вложения</h3>
      {card.attachments.length > 0 ? (
        <ul className="plain-list rows">
          {card.attachments.map((file) => (
            <li key={file.id}>
              <div className="file-name">
                <a href={'/api' + path(card.id) + '/' + file.id}>{file.filename}</a>
                <span className="field-note">{formatSize(file.size)}</span>
              </div>
              <button
                type="button"
                className="icon-button"
                disabled={busy}
                aria-label={'Удалить файл ' + file.filename}
                onClick={() => removeFile.mutate({ cardId: card.id, id: file.id })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Файлов пока нет.</p>
      )}
      <label>
        <span>{upload.isPending ? 'Загрузка файла…' : 'Прикрепить файл'}</span>
        <input
          type="file"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) upload.mutate({ file, cardId: card.id });
            event.currentTarget.value = '';
          }}
        />
        <span className="field-note">До {MAX_ATTACHMENT_SIZE_MB} МБ на файл</span>
      </label>
      <Notice error={upload.error ?? removeFile.error} />
    </section>
  );
}
