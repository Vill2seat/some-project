---
name: mma-backend
description: Load this skill when working on the backend (apps/backend) — API endpoints, database schema/migrations, auth, scheduler, daily actions, tournaments, gyms, or any server-side logic for this MMA league game.
---

# Backend — правила работы

Стек: Node.js 20 + TypeScript (NestJS/Fastify), PostgreSQL 15+, Redis.
Схема БД — `docs/database.md`, API — `docs/tech-stack.md` §2.4, архитектура —
§2.1–2.5. Философия — скилл `mma-philosophy`.

## Жёсткие правила

- **Числовые статы, потенциал, усталость, форма никогда не сериализуются в
  ответы API.** Маппинг в качественные формулировки (слово тренера) — на
  сервере. Публичны: результаты/статистика боёв, рейтинг, рекорды.
- **Идемпотентность**: все мутирующие эндпоинты принимают `Idempotency-Key`;
  повторный запрос не даёт второй эффект.
- **Сервер — единственный источник истины**: клиент отправляет намерения
  (training_id, place: home|gym, tactics), ничего не вычисляет.
- Игровых лимитов на действия нет (vision §1.2). Защита от скриптов —
  технический cooldown (60 сек) + rate limit, отдельный от игровых правил.
- Экономика — ledger-based: `currency_ledger` (append-only) — источник истины,
  `wallets` — кэш. Любая транзакция воспроизводима из ledger.
- `daily_actions` без UNIQUE на (player_id, date); `seq_in_day` нужен движку
  травм (load-фактор).
- Миграции включают таблицы залов (`gyms`, `gym_members`) с первого дня.

## Scheduler

- State-machine турнира: pending → registration_open (окно ~месяц, закрытие
  жёсткое) → locked → bracket_generated → round_X_pending → round_X_simulating
  → round_X_done → … → finished → rewards_distributed.
- Distributed lock (Redis) на переходы фаз; переходы идемпотентны; есть
  admin-force-phase для ручного разбора инцидентов.
- Симуляция раунда батчами по 500 боёв; после — уведомления (только
  функциональные: результат, следующая пара, травма).

## Трансляции

- Бой рассчитывается целиком до эфира; WSS-сервис только раздаёт готовый лог
  с таймстампами в едином темпе. Никакой игровой логики в WSS-слое.
