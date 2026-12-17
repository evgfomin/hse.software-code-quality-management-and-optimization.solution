import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Avatar, Brand, Modal, Notice, Pending, formatDate } from '../src/ui';
import { now } from './fixtures';

it('gives precedence to an error and hides an empty notice', () => {
  const { rerender } = render(<Notice />);
  expect(screen.queryByRole('alert')).toBeNull();
  rerender(<Notice>Сообщение</Notice>);
  expect(screen.getByRole('alert')).toHaveTextContent('Сообщение');
  rerender(<Notice error={new Error('Ошибка')}>Сообщение</Notice>);
  expect(screen.getByRole('alert')).toHaveTextContent('Ошибка');
  expect(screen.queryByText('Сообщение')).toBeNull();
});

it('opens an accessible dialog and handles its two dismissal controls', () => {
  const close = vi.fn();
  render(
    <Modal title="Новая карточка" onClose={close}>
      <p>Содержимое</p>
    </Modal>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Новая карточка' });
  expect(dialog).toHaveAttribute('open');
  fireEvent.click(within(dialog).getByText('Содержимое'));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  fireEvent.click(dialog);
  expect(close).toHaveBeenCalledTimes(3);
});

it('renders initials, branding, loading feedback and a Russian date', () => {
  render(
    <>
      <Avatar username="яна" />
      <Brand />
      <Pending />
    </>,
  );
  expect(screen.getByText('Я')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.getByText('Доски')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Загрузка…');
  expect(formatDate(now)).toMatch(/(?:дек|Дек)/);
});
