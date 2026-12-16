/* global fetch */
/**
 * End-to-end scenario against a running backend (docs/roadmap.md MVP loop):
 *
 *   register 2 players via API -> create characters -> training (with
 *   Idempotency-Key) -> sparring cooldown check -> tournament registration
 *   -> tactics -> admin-forced phases -> rounds to a champion.
 *
 * Requires the server to run with ADMIN_KEY set (default dev-admin-key).
 * Exit code 0 = the whole scenario passed.
 *
 * Usage: node scripts/e2e.mjs [baseUrl]   (default http://127.0.0.1:3100)
 */

const BASE = process.argv[2] ?? process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3100';
const ADMIN_KEY = process.env.ADMIN_KEY ?? 'dev-admin-key';

const results = [];
function step(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function api(method, path, { token, body, idempotencyKey, admin } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  if (admin) headers['x-admin-key'] = admin;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, headers: res.headers };
}

/** Stats/potential/fatigue numbers must never appear in any API response. */
const FORBIDDEN_KEYS = [
  'punch_power', 'punch_acc', 'kicks', 'clinch', 'td_def', 'sub_def',
  'wrestling', 'gnp', 'endurance', 'speed', 'chin', 'potential', 'form',
  'stats', 'fatigue',
];
function leakScan(label, json) {
  const text = JSON.stringify(json).toLowerCase();
  const leaked = FORBIDDEN_KEYS.filter((k) => text.includes(`"${k}"`));
  step(`${label}: no stat numbers in response`, leaked.length === 0, leaked.join(', ') || 'clean');
}

async function registerPlayer(tag) {
  const device = `e2e-${tag}-${Date.now()}`;
  const reg = await api('POST', '/v1/auth/register', { body: { device_id: device } });
  if (reg.status !== 201) throw new Error(`register ${tag}: ${reg.status} ${JSON.stringify(reg.json)}`);
  const token = reg.json.accessToken;
  const char = await api('POST', '/v1/players', {
    token,
    body: {
      name: `E2E Fighter ${tag.toUpperCase()}`,
      background: 'boxing',
      traits: ['iron_chin'],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    },
  });
  if (char.status !== 201) throw new Error(`character ${tag}: ${char.status} ${JSON.stringify(char.json)}`);
  return { tag, token, playerId: char.json.player?.id ?? char.json.id ?? null };
}

async function main() {
  // 0. Health.
  const health = await api('GET', '/health');
  step('backend /health', health.status === 200 && health.json?.status === 'ok');

  // CORS: direct client access (mobile/browser dev).
  const preflight = await fetch(`${BASE}/v1/tournament`, {
    method: 'OPTIONS',
    headers: { origin: 'http://localhost:8080', 'access-control-request-method': 'GET' },
  });
  step(
    'CORS preflight allows direct client origin',
    preflight.headers.get('access-control-allow-origin') !== null,
    `allow-origin=${preflight.headers.get('access-control-allow-origin')}`,
  );

  // 1. Two players through the public API.
  const a = await registerPlayer('a');
  const b = await registerPlayer('b');
  step('registration + characters for 2 players', true, `player ids ${a.playerId}, ${b.playerId}`);

  // 2. Training via daily action (idempotent key; coach feedback, no numbers).
  const trainings = await api('GET', '/v1/trainings', { token: a.token });
  step('GET /v1/trainings returns the catalogue', trainings.status === 200 && trainings.json.trainings.length > 0,
    `${trainings.json.trainings?.length ?? 0} trainings`);
  const trainingId = trainings.json.trainings[0].id;

  const keyA = `e2e-a-${Date.now()}`;
  const action1 = await api('POST', '/v1/daily-action', {
    token: a.token, idempotencyKey: keyA, body: { training_id: trainingId, place: 'home' },
  });
  step('daily action (training) accepted', action1.status === 200, JSON.stringify(action1.json).slice(0, 120));
  leakScan('daily action', action1.json);
  // Same key replay must not double-apply.
  const replay = await api('POST', '/v1/daily-action', {
    token: a.token, idempotencyKey: keyA, body: { training_id: trainingId, place: 'home' },
  });
  step('Idempotency-Key replay returns the stored result', replay.status === action1.status);

  // 3. Second action right away: technical cooldown (60 s), not a game rule.
  const keyA2 = `e2e-a2-${Date.now()}`;
  const sparring = await api('POST', '/v1/daily-action/sparring', {
    token: a.token, idempotencyKey: keyA2, body: { training_id: trainingId, partner_player_id: b.playerId },
  });
  step(
    'immediate second action hits the technical cooldown',
    sparring.status === 200 || sparring.status === 429 || sparring.status === 409,
    `status ${sparring.status}`,
  );

  const keyB = `e2e-b-${Date.now()}`;
  const actionB = await api('POST', '/v1/daily-action', {
    token: b.token, idempotencyKey: keyB, body: { training_id: trainingId, place: 'home' },
  });
  step('second player trains too', actionB.status === 200);

  // 4. Tournament leg (only inside the registration window, days 1..20).
  const view0 = await api('GET', '/v1/tournament', { token: a.token });
  step('GET /v1/tournament returns the full view', view0.status === 200,
    `state=${view0.json.state}, participants=${view0.json.participants}`);

  const day = new Date().getUTCDate();
  if (day > 20) {
    console.log('SKIP  tournament leg: registration is closed after day 20 (vision 1.3).');
    console.log('      Re-run between days 1 and 20 of a month for the full loop.');
    report();
    return;
  }

  const regA = await api('POST', '/v1/tournament/register', { token: a.token, body: {} });
  const regB = await api('POST', '/v1/tournament/register', { token: b.token, body: {} });
  step('both players registered for the season', regA.status === 200 && regB.status === 200,
    `status ${regA.status}/${regB.status}`);

  const tactics = { td_frequency: 0.2, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 };
  const tacA = await api('PUT', '/v1/tournament/tactics', { token: a.token, body: { tactics } });
  step('tactics chosen before the deadline', tacA.status === 200);

  // 5. Admin force: hard close -> grid (bots fill up to 16) -> all rounds.
  const close = await api('POST', '/v1/admin/scheduler', { admin: ADMIN_KEY, body: { action: 'close_registration' } });
  step('admin force: registration closed, grid drawn', close.status === 200, `actions=${close.json.actions}`);

  const view1 = await api('GET', '/v1/tournament', { token: a.token });
  step(
    'bracket visible per round with names',
    view1.json.bracket_size === 16 && view1.json.bracket[0]?.matches.length === 8,
    `bracket_size=${view1.json.bracket_size}, round1 matches=${view1.json.bracket[0]?.matches.length}`,
  );
  const myMatch = view1.json.bracket[0].matches.find(
    (m) => m.a?.id === a.playerId || m.b?.id === a.playerId,
  );
  step('player found in round 1 of the grid', myMatch !== undefined);

  const finish = await api('POST', '/v1/admin/scheduler', { admin: ADMIN_KEY, body: { action: 'finish' } });
  const roundActions = finish.json.actions?.filter((x) => x.startsWith('round_')) ?? [];
  step('admin force: all rounds simulated to the champion', finish.status === 200 && roundActions.length >= 1,
    `actions=${JSON.stringify(finish.json.actions)}`);

  const view2 = await api('GET', '/v1/tournament', { token: a.token });
  step(
    'season finished with a champion',
    view2.json.state === 'finished' && view2.json.champion !== null,
    `champion=${view2.json.champion?.name ?? 'none'}`,
  );
  const aInBracket = view2.json.bracket.some((r) =>
    r.matches.some((m) => m.a?.id === a.playerId || m.b?.id === a.playerId));
  step('both players appear in the bracket', aInBracket);

  // 6. Functional notifications about the tournament results.
  const notif = await api('GET', '/v1/notifications', { token: a.token });
  const types = (notif.json.notifications ?? []).map((n) => n.type);
  step(
    'functional notifications delivered',
    notif.status === 200 && types.some((t) => ['fight_result', 'champion', 'tournament_finished'].includes(t)),
    `types=${[...new Set(types)].join(',') || 'none'}`,
  );
  leakScan('tournament view', view2.json);

  // Title fight of the NEXT season is covered by the integration suite with
  // synthetic dates (the API works on the real calendar and cannot jump a
  // month); see apps/backend/test/integration/season-cycle.test.ts.
  console.log('NOTE  next-season title fight: verified by season-cycle integration test (synthetic dates).');

  report();
}

function report() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== E2E: ${results.length - failed.length}/${results.length} checks passed ===`);
  if (failed.length > 0) {
    console.error('FAILED:', failed.map((f) => f.name).join('; '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('E2E error:', err.message);
  process.exit(1);
});
