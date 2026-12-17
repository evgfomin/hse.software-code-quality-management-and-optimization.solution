# Анализ кода MVP

## Метрики

| Метрика | API | Интерфейс |
| --- | --- | --- |
| Максимальная цикломатическая сложность | 8 у [place_card](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L184-L205) | 20 у [CardForm](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L11-L144) |
| Функции со сложностью выше 10 | 0 | 7 |
| Недостаток связности (LCOM) | 0 у всех 32 классов | 0 у единственного класса [ApiError](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/api.ts#L73-L78) |
| Плотность дефектов на 1000 строк кода | 2 / 792 × 1000 ≈ 2,53 | 3 / 1037 × 1000 ≈ 2,89 |
| Покрытие строк | 565 из 566 (99,8 %) | 547 из 566 (96,6 %) |
| Покрытие переходов | 74 из 76 (97,4 %) | 865 из 1049 (82,5 %) |

**Цикломатическая сложность.** Для Python использован `radon cc -s` (Radon 6.0.1), для TypeScript — правило `complexity` в режиме `classic` (ESLint 9.39.5). Ориентир для разбора — 10.

**Связность.** LCOM = max(0, P − Q), где P — число пар методов без общих полей, Q — с общими полями. Ни в одном классе нет двух собственных методов, поэтому P = Q = 0. При отсутствии пар методов метрика не позволяет оценить связность класса.

**Плотность дефектов.** В [ревью](REVIEW.md) выявлено пять ошибок в поведении приложения на 1829 строк кода без пустых строк и комментариев. Это **2,73 дефекта на 1000 строк**.

**Покрытие тестами.** Тесты API не проверяют [сохранение карточки без смены колонки](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L218-L220). В `finishDrag` тесты не проходят [ветвь выбора позиции по координатам](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/BoardView.tsx#L245-L252).

## Проблемные участки и приоритеты

Сначала стоит устранить потерю сохранённых данных, затем исправить остальные ошибки поведения. Упрощение кода можно провести отдельно, сохранив поведение приложения.

| Приоритет | Участок | Проблема и её последствия |
| --- | --- | --- |
| Высокий | [Форма карточки](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L47-L55) и [update_card](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L209-L221) | При изменении описания форма отправляет прежнюю колонку. Сервер возвращает карточку назад, отменяя перенос другого участника. |
| Высокий | [BoardInput](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/schemas.py#L63-L65) и [update_board](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L125-L133) | При переименовании доски пропущенное описание заменяется пустой строкой. [Тест](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/tests/test_boards.py#L25-L34) передаёт оба поля, поэтому потеря текста остаётся незамеченной. |
| Средний | [Сохранение карточки](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L16-L24) и [закрытие формы](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/BoardView.tsx#L232-L235) | **Скрытая временная привязка (G31).** Если до ответа сервера открыть другую карточку, ответ закроет новую форму и пользователь потеряет черновик. |
| Средний | [Подготовка описания](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L47-L55) | Даже при смене исполнителя форма удаляет отступы и переносы строк по краям описания. [Тест модели](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/tests/test_schema.py#L32-L34) проверяет сохранение отступов только на стороне API. |
| Средний | [place_card](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L184-L189) и [move_card](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L224-L230) | При переносе карточки перед самой собой порядок сохраняется, но дата изменения обновляется. По ней уже нельзя определить время последней правки. |
| Низкий | [CardForm](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/web/src/CardForm.tsx#L11-L144) | **Длинная функция (Long Method).** В 134 строках объединены редактирование карточки, работа с файлами и отрисовка формы. Чтобы изменить удаление вложений, приходится учитывать общее состояние четырёх операций. |
| Низкий | [get_board](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L85-L122) | **Смешение уровней абстракции (G6).** Запросы к БД и сборка ответа выполняются в одной функции. Даже для проверки состава пустой колонки приходится готовить данные в БД. |
| Низкий | [Скачивание](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L267-L271) и [удаление вложения](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/blob/a3d838496bb71081ce0c5334e6d08a335e0c40f3/apps/api/app/boards.py#L284-L288) | **Дублирование (G5).** Поиск файла и проверка на отсутствие повторяются. Если изменить условие поиска только в одном месте, операции начнут по-разному определять доступность файла. |
