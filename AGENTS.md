# Инструкции для агентов

## Conventional Commits

Оформляйте сообщения коммитов по спецификации [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

Используйте формат `<type>(<scope>): <description>`. Область изменений `scope` необязательна. Указывайте тип `feat` для новой функциональности и `fix` для исправлений. Выбирайте другие типы по смыслу, например `docs`, `refactor` или `test`.

Помечайте обратно несовместимые изменения символом `!` перед двоеточием или строкой `BREAKING CHANGE: <описание>` в нижней части сообщения.

```text
feat(boards): add board invitations
fix(auth): validate the passkey challenge
docs: update Docker Compose instructions
```
