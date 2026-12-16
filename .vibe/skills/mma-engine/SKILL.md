---
name: mma-engine
description: Load this skill when working on the Fight Engine (packages/engine) — battle simulation, seeded RNG, injury/fatigue math, traits, decision weights, or the event log format for this MMA league game.
---

# Fight Engine — правила работы

Справочник формул — `docs/balance.md`. Философия — скилл `mma-philosophy`.

## Архитектурные инварианты

- Движок — **чистая функция**: `simulate(fighterA, fighterB, tacticsA, tacticsB, seed, config) → {result, events}`.
  Никаких обращений к БД, сети, времени. Один seed + одинаковые входы = одинаковый
  результат всегда — это контракт, проверяемый тестом.
- RNG только seeded (mulberry32 или аналогичный), один экземпляр на бой,
  фиксированная последовательность вызовов. Нельзя добавлять `Math.random()`,
  `Date.now()` или изменять число вызовов RNG без смены `engine_version`.
- Все калибровочные константы (KO_CALIBRATION, INJURY_BASE, LOAD_STEP и т.д.) —
  из конфига (JSONB `engine_versions`), не из кода. Новая константа = запись в
  `docs/balance.md` (таблица калибровки) + дефолт в конфиге.
- `fights.stats_snapshot + engine_version + engine_seed` — бой воспроизводим
  десятилетия спустя. Старые бои никогда не пересчитываются новой версией.

## Структура боя

- 3 раунда × 60 тиков (титульные — 5), позиции STANDUP/CLINCH/GROUND,
  выбор действия — плоские веса (не Behavior Tree), формулы вероятностей —
  ratio-вид `A/(A+k·B)` с насыщением.
- Лог событий: `[{tick, actor, action, result, damage, position}]` — контракт
  для клиента (реплей, трансляция). Менять формат = ломать клиентов; новая
  версия формата = новая `engine_version`.
- Травмы: `P_injury = INJURY_BASE × monotony × inexperience × intensity × load ×
  (sparring ? SPARRING_INJURY_MULT × back_to_back : 1)`; обычная травма 2–4 дня,
  перегруз (≥BREAKDOWN_ACTIONS действий за день или fatigue > 90) — 5–10 дней.

## Тесты (обязательны)

- Детерминизм: один seed дважды — бит в бит одинаковый result и events.
- Контроль баланса: батч 3000 симуляций — равные бойцы 48–52%, фаворит/андердог
  и striker/wrestler ×3 тактики в коридорах из `docs/balance.md` §4.6.
- Травмы: при «осмысленном» поведении — раз в 3–5 недель; 10 действий в день —
  почти гарантированный перегруз.
