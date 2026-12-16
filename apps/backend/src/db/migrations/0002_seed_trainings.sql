-- Seed: ~15 trainings (roadmap: MVP scope) + "Recovery" special action.
-- intensity: 10 light / 25 medium / 45 heavy (docs/balance.md 4.2).
-- effects: per-stat weights, main 1.0, side 0.3-0.5. id 16 = recovery (special).

INSERT INTO trainings (id, name_i18n, intensity, effects) VALUES
  (1,  '{"ru": "Работа на мешке", "en": "Heavy bag work"}',            25, '{"punch_power": 1.0, "endurance": 0.3}'),
  (2,  '{"ru": "Лапы и точность", "en": "Pads and accuracy"}',          25, '{"punch_acc": 1.0, "punch_power": 0.4}'),
  (3,  '{"ru": "Работа ног", "en": "Footwork"}',                        25, '{"speed": 1.0, "endurance": 0.4}'),
  (4,  '{"ru": "Лоу-кики и колени", "en": "Low kicks and knees"}',       25, '{"kicks": 1.0, "clinch": 0.4}'),
  (5,  '{"ru": "Работа в клинче", "en": "Clinch work"}',                25, '{"clinch": 1.0, "wrestling": 0.4}'),
  (6,  '{"ru": "Переводы", "en": "Takedowns"}',                         25, '{"td": 1.0, "wrestling": 0.5}'),
  (7,  '{"ru": "Защита переводов", "en": "Takedown defense"}',          25, '{"td_def": 1.0, "speed": 0.3}'),
  (8,  '{"ru": "Сабмишны", "en": "Submissions"}',                       25, '{"sub": 1.0, "sub_def": 0.4}'),
  (9,  '{"ru": "Защита от сабмишнов", "en": "Submission defense"}',     25, '{"sub_def": 1.0, "clinch": 0.3}'),
  (10, '{"ru": "Партер и грэн-энд-паунд", "en": "Ground and pound"}',   25, '{"gnp": 1.0, "wrestling": 0.4}'),
  (11, '{"ru": "Кардио", "en": "Cardio"}',                              25, '{"endurance": 1.0}'),
  (12, '{"ru": "Шея и челюсть", "en": "Neck and jaw"}',                 25, '{"chin": 1.0, "endurance": 0.3}'),
  (13, '{"ru": "Взрывная работа", "en": "Explosive work"}',             45, '{"speed": 1.0, "punch_power": 0.5}'),
  (14, '{"ru": "Лёгкая техника", "en": "Light technique"}',             10, '{"punch_acc": 0.5, "kicks": 0.5, "sub_def": 0.5}'),
  (15, '{"ru": "Лёгкое кардио", "en": "Light cardio"}',                 10, '{"endurance": 0.7, "speed": 0.3}'),
  (16, '{"ru": "Восстановление", "en": "Recovery"}',                     0, '{}');
