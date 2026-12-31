// The leaderboard window, and saving a finished run to the server.
export const secs = (t, digits = 1) => {
  const u = 10 ** digits, n = Math.floor(t * u + 1e-6);
  return `${Math.floor(n / u / 60)}:${((n / u) % 60).toFixed(digits).padStart(digits + 3, '0')}`;
};

const PROBLEMS = {
  version: 'The game has been updated since you opened this page, so this time cannot be saved. Reload to get the new version.',
  busy: 'Too many times were sent in a short while. Wait a minute, then save again.',
  long: 'Only runs shorter than 10 minutes can be saved.',
  name: 'Enter a name with at least one visible character.',
};

export function createScores(dialog, { rules, store }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const tabs = [...dialog.querySelectorAll('[data-board]')], form = $('save'), name = $('name'), status = $('scores-status');
  let shown = 'normal', dusty = false, scores = null, mine = null; // mine: the entry just saved, to point it out
  let run = null;                                   // finished run that has not been saved yet
  name.value = store.get('labyrinth.name', { name: '' }).name;
  // A steering key still held down when the window opens must not end up in the name.
  name.addEventListener('keydown', (e) => { if (e.repeat && e.key.length === 1) e.preventDefault(); });

  async function call(options) {
    const r = await fetch('api/scores', { signal: AbortSignal.timeout(20000), ...options });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { code: data.error });
    return data;
  }

  const select = (board) => { [shown] = board.split('-'); dusty = board.endsWith('-dust'); };

  function show() {
    const board = shown + (dusty ? '-dust' : '');
    for (const t of tabs) t.setAttribute('aria-pressed', t.dataset.board === shown);
    $('dusty').checked = dusty;
    form.hidden = !run;
    if (run) $('result').textContent = `You made it in ${secs(run.time, 2)}${{ v: ' in VR', i: ' in insane mode' }[run.board[0]] ?? ''}${run.board.endsWith('-dust') ? ' with dust' : ''}.`;
    const list = scores?.[board] ?? [];
    $('scores').replaceChildren(...list.map((s, i) => {
      const row = document.createElement('tr');
      if (mine && mine.board === board && mine.rank === i + 1) row.className = 'mine';
      for (const text of [i + 1, s.name, secs(s.time, 2)]) row.appendChild(document.createElement('td')).textContent = text;
      return row;
    }));
    $('scores-empty').hidden = !scores || list.length > 0;
  }

  async function open(board) {
    select(run?.board ?? board); status.textContent = '';
    show();
    if (!dialog.open) dialog.showModal();
    if (run && !name.value) name.focus(); else (run ? $('save-button') : $('scores-close')).focus();
    try { scores = await call(); } catch { if (!scores) status.textContent = 'The leaderboard could not be loaded. Check your connection, then open it again.'; }
    show();
  }

  for (const t of tabs) t.addEventListener('click', () => { shown = t.dataset.board; show(); });
  $('dusty').addEventListener('change', (e) => { dusty = e.target.checked; show(); });
  $('scores-close').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sent = run, button = $('save-button');
    button.disabled = true; status.textContent = 'Saving…';
    try {
      const r = await call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ board: sent.board, name: name.value, rules, log: sent.log }) });
      store.set('labyrinth.name', { name: name.value });
      ({ scores } = r); mine = { board: sent.board, rank: r.rank };
      if (run === sent) run = null;
      select(sent.board);
      status.textContent = r.best < r.time ? `Your best is still ${secs(r.best, 2)}, number ${r.rank}.`
        : r.rank ? `Saved. You are number ${r.rank}.` : 'Your time did not make the top 100.';
      show(); $('scores-close').focus();
    } catch (err) { status.textContent = PROBLEMS[err.code] ?? 'Your time was not saved. Check your connection, then save again.'; }
    button.disabled = false;
  });

  return {
    open,
    // Remember a finished run until it is saved; a slower one on the same board does not replace it.
    finished(board, { time, log }) { if (!run || run.board !== board || time < run.time) run = { board, time, log }; mine = null; },
    get waiting() { return !!run; },
  };
}
