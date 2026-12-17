# Кодревью MVP

Самопроверка кода ветки `mvp`.

## Критические замечания

### 1. Сохранение описания отменяет перенос карточки

[CardForm.tsx:47–55](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L47-L55) · [boards.py:208–221](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L208-L221)

Два участника открыли карточку в колонке "К выполнению". Первый перенёс её в колонку "В работе", второй изменил только описание. Карточка вернулась в исходную колонку, потому что форма отправила и прежний статус.

Предлагаю сравнивать поля с их значениями при открытии формы и обновлять на сервере только изменённые поля. В тесте с двумя участниками проверить, что сохраняются и новый статус, и новое описание.

### 2. Переименование доски через API стирает описание

[schemas.py:63–65](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/schemas.py#L63-L65) · [boards.py:125–133](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L125-L133)

После `PATCH` с телом `{"title":"Что-то"}` описание стало пустым. Для пропущенного поля `BoardInput` подставляет пустую строку, которую обработчик записывает в базу.

Менять описание следует только при передаче этого поля. В [тесте обновления доски](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/tests/test_boards.py#L25-L34) стоит проверить, что пропуск поля сохраняет текст, а пустая строка очищает его.

## Важные

### 3. Ответ на сохранение одной карточки закрывает другую

[CardForm.tsx:16–24](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L16-L24) · [BoardView.tsx:232–235](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/BoardView.tsx#L232-L235)

Пользователь нажал "Сохранить" в карточке А, закрыл окно и начал редактировать Б. Когда пришёл ответ по А, общий обработчик `onClose()` закрыл окно Б. Введённый текст пропал.

Закрывать только ту форму, из которой отправлен запрос. В тесте проверять этот кейс.

### 4. Смена исполнителя меняет текст описания

[CardForm.tsx:47–55](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L47-L55) · [test_schema.py:28–35](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/tests/test_schema.py#L28-L35)

Тест модели карточки проверяет сохранение отступов. В форме `trim()` удаляет их даже при смене исполнителя. Так описание `"  что-то\n  "` превращается в `"что-то"`.

Оставить `trim()` только для названия.

### 5. Дата изменения обновляется без перемещения карточки

[boards.py:184–189](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L184-L189) · [boards.py:224–230](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L224-L230)

При попытке поставить карточку перед самой собой `place_card` сразу завершает работу. Порядок прежний, но `move_card` всё равно меняет `updated_at`.

`place_card` должен возвращать признак изменения позиции или колонки. По нему `move_card` решает обновлять ли дату. В [тесте переноса](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/tests/test_boards.py#L117-L119) стоит проверить и сохранение даты при прежней позиции.

### 6. Проверка типов пропускает ошибки в тестах

[tsconfig.json:12](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/tsconfig.json#L12) · [board.test.tsx:54](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/tests/board.test.tsx#L54)

В `include` нет каталога `tests`. При его проверке TypeScript нашёл семь ошибок в тестах, например `findByRole` получает параметр `exact`, которого нет в типе `ByRoleOptions`.

Включить тесты в проверку типов.

## Рекомендательные замечания

### 7. В одной функции смешаны чтение данных и сборка ответа

[boards.py:85–122](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L85-L122)

Функция `get_board` выполняет запросы к базе, группирует вложения по карточкам и собирает колонки. Чтобы проверить, как в ответе выглядит пустая колонка, приходится готовить данные в БД.

Выделить функцию сборки колонок. Её можно проверить на списках колонок, карточек и вложений без обращения к базе.

### 8. Поиск вложения дублируется

[boards.py:267–271](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L267-L271) · [boards.py:284–288](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L284-L288)

Оба обработчика ищут файл по идентификаторам карточки и вложения, затем проверяют результат. Если изменится правило поиска или текст ошибки, правку придётся вносить и в скачивание, и в удаление.

Поиск и возврат `404` для отсутствующего файла стоит вынести в общую функцию.

### 9. Лимит размера файла задан в нескольких местах

`suggestion (non-blocking)` [CardForm.tsx:31](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L31) · [CardForm.tsx:115](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L115) · [api.ts:94–96](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/api.ts#L94-L96)

В интерфейсе число `10` повторяется в проверке размера, подсказке и сообщениях об ошибке. Если изменить только проверку, пользователь увидит старый лимит.

Вынести лимит в именованную константу.

### 10. Удаление вложения без подтверждения

[CardForm.tsx:95–101](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L95-L101)

При нажатии на крестик вложение сразу удаляется с сервера. Даже если пользователь нажмёт «Отмена» в форме редактирования карточки, файл уже будет потерян.

Добавить подтверждение удаления вложения, как это уже реализовано для удаления самой карточки.

## Итог

**Request changes** — до слияния нужно устранить потерю данных в замечаниях 1 и 2. [Бэклог технического долга](TODO.md).
