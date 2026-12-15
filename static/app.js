'use strict';
const R = window.DamasRules;
const I = window.DamasImport;
const $ = (id) => document.getElementById(id);

const STRENGTHS = {
  aprendiz: { depth: 4, movetimeMs: 200, multipv: 1 },
  casual: { depth: 0, movetimeMs: 300, multipv: 1 },
  forte: { depth: 0, movetimeMs: 1000, multipv: 1 },
  mestre: { depth: 0, movetimeMs: 3000, multipv: 1 },
  analise: { depth: 0, movetimeMs: 5000, multipv: 3 },
};

const state = {
  positions: [R.startPosition()],
  moves: [],
  ply: 0,
  initialFen: R.toFen(R.startPosition()),
  tags: {},
  result: null,
  orientation: 'w',
  selected: null,
  legal: [],
  thinking: false,
  animating: false,
  bestMove: null,
  analysis: null,
  importedGames: [],
  edit: { on: false, piece: 1, board: null },
  engineTimer: null,
  evalSeq: 0,
};

const pos = () => state.positions[state.ply];
const atEnd = () => state.ply === state.moves.length;
const mode = () => $('mode').value;
const engineSide = () => ({ 'engine-white': 'w', 'engine-black': 'b' })[mode()] || null;

function repetitionCount() {
  const k = R.key(pos());
  return state.positions.slice(0, state.ply + 1).filter((p) => R.key(p) === k).length;
}
function gameStatus() {
  const legal = R.legalMoves(pos());
  if (!legal.length) return { over: true, text: pos().side === 'w' ? 'Pretas vencem — brancas sem lance.' : 'Brancas vencem — pretas sem lance.' };
  if (repetitionCount() >= 3) return { over: true, text: 'Empate por repetição de posição.' };
  // Relógio simplificado: 50 meios-lances só com damas, sem captura.
  let kingOnly = 0;
  for (let i = state.ply; i > 0; i--) {
    const mv = state.moves[i - 1];
    const before = state.positions[i - 1];
    if (mv.capture || Math.abs(before.board[mv.from]) !== 2) break;
    kingOnly++;
  }
  if (kingOnly >= 50) return { over: true, text: 'Empate pelo relógio de damas (25 lances de cada lado).' };
  return { over: false, legal };
}

function material() {
  let w = 0, b = 0, wm = 0, bm = 0;
  for (const p of pos().board) {
    if (p === 1) { w += 1; wm++; } else if (p === 2) { w += 3; wm++; }
    else if (p === -1) { b += 1; bm++; } else if (p === -2) { b += 3; bm++; }
  }
  return { diff: w - b, wm, bm };
}

function render() {
  const p = pos();
  const status = gameStatus();
  state.legal = status.over ? [] : status.legal;
  const boardEl = $('board');
  boardEl.innerHTML = '';
  const lastMove = state.ply > 0 ? state.moves[state.ply - 1] : null;
  const movable = new Set(state.legal.map((m) => m.from));
  const targets = state.selected !== null
    ? state.legal.filter((m) => m.from === state.selected)
    : [];
  const targetSet = new Map(targets.map((m) => [m.to, m]));
  const bestSquares = state.bestMove && atEnd()
    ? new Set([R.parseSquare(state.bestMove.slice(0, 2)), R.parseSquare(state.bestMove.slice(-2))])
    : new Set();

  const ranks = state.orientation === 'w' ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const files = state.orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const displayBoard = state.edit.on ? state.edit.board : p.board;

  for (const y of ranks) {
    for (const x of files) {
      const i = R.idx(x, y);
      const sq = document.createElement('div');
      sq.className = 'sq ' + ((x + y) % 2 === 0 ? 'dark' : 'light');
      sq.dataset.square = i;
      if (lastMove && (i === lastMove.from || i === lastMove.to)) sq.classList.add('last');
      if (i === state.selected) sq.classList.add('selected');
      if (bestSquares.has(i)) sq.classList.add('best');
      if (!state.edit.on && movable.has(i) && humanTurn()) sq.classList.add('movable');
      if ($('showCoords').checked) {
        if (x === files[0]) sq.innerHTML += `<span class="coord rank">${y + 1}</span>`;
        if (y === ranks[7]) sq.innerHTML += `<span class="coord file">${'abcdefgh'[x]}</span>`;
      }
      const piece = displayBoard[i];
      if (piece) {
        const el = document.createElement('div');
        el.className = 'piece ' + (piece > 0 ? 'w' : 'b');
        el.textContent = Math.abs(piece) === 2 ? '♛' : '';
        sq.appendChild(el);
      } else if ($('showHints').checked && targetSet.has(i)) {
        const hint = document.createElement('div');
        hint.className = 'hint' + (targetSet.get(i).capture ? ' capture' : '');
        sq.appendChild(hint);
      }
      sq.addEventListener('click', () => onSquareClick(i));
      boardEl.appendChild(sq);
    }
  }

  renderPlayers(status);
  renderMoves();
  $('fenOut').value = R.toFen(p);
  $('plyLabel').textContent = `lance ${state.ply} de ${state.moves.length}`;
  $('btnUndo').disabled = state.ply === 0 || state.thinking;
  $('btnRedo').disabled = atEnd() || state.thinking;
  $('btnEngineNow').disabled = state.thinking || status.over;
  $('btnAnalyze').disabled = state.thinking || status.over;

  const statusEl = $('status');
  if (state.edit.on) statusEl.innerHTML = 'Modo edição: clique nas casas para colocar/remover peças.';
  else if (status.over) statusEl.innerHTML = `<strong>Fim de jogo.</strong> ${status.text}`;
  else if (state.thinking) statusEl.textContent = 'Engine pensando…';
  else {
    const sideName = p.side === 'w' ? 'Brancas' : 'Pretas';
    const capture = state.legal.length && state.legal[0].capture;
    const who = mode() === 'manual' ? 'você joga dos dois lados'
      : mode() === 'analysis' ? 'engine só sugere'
      : engineSide() === p.side || mode() === 'engine-both' ? 'vez da engine' : 'sua vez';
    statusEl.innerHTML = `<strong>${sideName} jogam</strong> — ${who}${capture ? ' · captura obrigatória (lei da maioria)' : ''}${atEnd() ? '' : ' · navegando no histórico'}`;
  }
  saveLocal();
}

function renderPlayers(status) {
  const mat = material();
  const capturedByWhite = '●'.repeat(Math.max(0, 12 - mat.bm));
  const capturedByBlack = '●'.repeat(Math.max(0, 12 - mat.wm));
  const names = {
    w: state.tags.White || 'Brancas',
    b: state.tags.Black || 'Pretas',
  };
  const label = (side) => {
    if (mode() === 'engine-both') return `${names[side]} · engine`;
    if (engineSide() === side) return `${names[side]} · engine`;
    if (mode() === 'manual') return `${names[side]} · você`;
    return names[side];
  };
  const row = (side) => `
    <span class="who"><span class="turn-dot"></span>${label(side)}</span>
    <span class="captured"><span class="${side === 'w' ? 'cb' : 'cw'}">${side === 'w' ? capturedByWhite : capturedByBlack}</span>
    <span class="material">${side === 'w' && mat.diff > 0 ? '+' + mat.diff : side === 'b' && mat.diff < 0 ? '+' + (-mat.diff) : ''}</span></span>`;
  const top = state.orientation === 'w' ? 'b' : 'w';
  const bottom = state.orientation;
  $('topPlayer').innerHTML = row(top);
  $('bottomPlayer').innerHTML = row(bottom);
  $('topPlayer').classList.toggle('active', !status.over && pos().side === top);
  $('bottomPlayer').classList.toggle('active', !status.over && pos().side === bottom);
}

function renderMoves() {
  const el = $('moves');
  el.innerHTML = '';
  if (!state.moves.length) {
    el.innerHTML = '<div class="empty">Nenhum lance ainda. Clique numa peça para começar.</div>';
    return;
  }
  const startSide = state.positions[0].side;
  let moveNo = 1;
  for (let i = 0; i < state.moves.length; i++) {
    const plySide = state.positions[i].side;
    if (plySide === 'w' || i === 0) {
      const num = document.createElement('div');
      num.className = 'num';
      num.textContent = moveNo + '.';
      el.appendChild(num);
      if (plySide === 'b') el.appendChild(document.createElement('div'));
      moveNo++;
    }
    const btn = document.createElement('button');
    btn.textContent = R.moveNotation(state.moves[i]);
    if (state.ply === i + 1) btn.classList.add('current');
    btn.addEventListener('click', () => goToPly(i + 1));
    el.appendChild(btn);
  }
  const current = el.querySelector('.current');
  if (current) {
    // Rola só dentro da caixa de lances, sem arrastar a página (mobile).
    el.scrollTop = current.offsetTop - el.clientHeight / 2 + current.clientHeight / 2;
  }
}

function humanTurn() {
  if (state.edit.on || state.thinking || state.animating) return false;
  if (mode() === 'manual' || mode() === 'analysis') return true;
  if (mode() === 'engine-both') return false;
  return engineSide() !== pos().side;
}

function onSquareClick(i) {
  if (state.edit.on) {
    const [x, y] = R.xy(i);
    if ((x + y) % 2 !== 0) return;
    state.edit.board[i] = state.edit.board[i] === state.edit.piece ? 0 : state.edit.piece;
    render();
    return;
  }
  if (!humanTurn()) return;
  if (state.selected !== null) {
    const candidates = state.legal.filter((m) => m.from === state.selected && m.to === i);
    if (candidates.length === 1) return playMove(candidates[0]);
    if (candidates.length > 1) {
      // Mesmo destino, caminhos diferentes: escolhe o que captura mais
      // (a lei da maioria já igualou a quantidade; qualquer um é legal).
      return playMove(candidates[0]);
    }
  }
  if (state.legal.some((m) => m.from === i)) {
    state.selected = state.selected === i ? null : i;
  } else {
    state.selected = null;
  }
  render();
}

async function playMove(move) {
  if (!atEnd()) {
    state.moves = state.moves.slice(0, state.ply);
    state.positions = state.positions.slice(0, state.ply + 1);
    state.result = null;
  }
  state.selected = null;
  state.bestMove = null;
  state.analysis = null;
  renderAnalysis();
  await animateMove(move);
  state.moves.push(move);
  state.positions.push(R.applyMove(pos(), move));
  state.ply++;
  render();
  maybeEngine();
}

function animateMove(move) {
  return new Promise((resolve) => {
    if (move.path.length < 2) return resolve();
    state.animating = true;
    const boardEl = $('board');
    const squareEl = (i) => boardEl.querySelector(`[data-square="${i}"]`);
    const fromEl = squareEl(move.from);
    const pieceEl = fromEl && fromEl.querySelector('.piece');
    if (!pieceEl) { state.animating = false; return resolve(); }
    const boardRect = boardEl.getBoundingClientRect();
    const size = boardRect.width / 8;
    const fly = pieceEl.cloneNode(true);
    fly.classList.add('flying');
    fly.style.width = size * 0.82 + 'px';
    fly.style.height = size * 0.82 + 'px';
    boardEl.appendChild(fly);
    pieceEl.style.visibility = 'hidden';
    const place = (i) => {
      const r = squareEl(i).getBoundingClientRect();
      fly.style.left = (r.left - boardRect.left + size * 0.09) + 'px';
      fly.style.top = (r.top - boardRect.top + size * 0.09) + 'px';
    };
    let step = 0;
    place(move.path[0]);
    const tick = () => {
      step++;
      if (step >= move.path.length) {
        fly.remove();
        state.animating = false;
        return resolve();
      }
      fly.style.transition = 'left .16s ease, top .16s ease';
      place(move.path[step]);
      setTimeout(tick, 170);
    };
    requestAnimationFrame(() => setTimeout(tick, 30));
  });
}

function goToPly(ply) {
  if (state.thinking) return;
  state.ply = Math.max(0, Math.min(ply, state.moves.length));
  state.selected = null;
  state.bestMove = null;
  state.analysis = null;
  renderAnalysis();
  render();
  maybeEngine();
}

async function callEngine(multipvOverride, movetimeCap) {
  const s = STRENGTHS[$('strength').value];
  const body = {
    fen: R.toFen(state.positions[0]),
    moves: state.moves.slice(0, state.ply).map((m) => R.moveNotation(m)),
    movetimeMs: movetimeCap ? Math.min(s.movetimeMs, movetimeCap) : s.movetimeMs,
    depth: s.depth,
    multipv: multipvOverride || s.multipv,
  };
  const token = new URLSearchParams(location.search).get('token');
  let resp;
  try {
    resp = await fetch('/api/engine' + (token ? `?token=${encodeURIComponent(token)}` : ''), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return localEngine(multipvOverride || s.multipv);
  }
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || 'Erro na engine');
  return data;
}

function scoreText(line, sideToMove) {
  if (!line) return '';
  if (line.scoreType === 'mate') {
    const mateForWhite = (line.score > 0) === (sideToMove === 'w');
    return (mateForWhite ? '#' : '-#') + Math.abs(line.score);
  }
  const cpWhite = sideToMove === 'w' ? line.score : -line.score;
  return (cpWhite > 0 ? '+' : '') + (cpWhite / 100).toFixed(2).replace('.', ',');
}

function renderAnalysis() {
  const el = $('analysis');
  if (!state.analysis || !state.analysis.lines.length) {
    el.innerHTML = '';
    // Mantém a última avaliação na barra até a próxima chegar
    // (só esmaece para indicar que está desatualizada).
    $('evalBar').classList.add('stale');
    return;
  }
  $('evalBar').classList.remove('stale');
  const side = pos().side;
  el.innerHTML = state.analysis.lines.map((line) => `
    <div class="line">
      <span class="score">${scoreText(line, side)}</span>
      <span class="pv">${line.pv.join(' ')}</span>
    </div>`).join('') +
    `<div class="meta">profundidade ${state.analysis.lines[0].depth} · ${state.analysis.lines[0].nodes?.toLocaleString('pt-BR') || '—'} nós · ${state.analysis.lines[0].nps?.toLocaleString('pt-BR') || '—'} nós/s · ${state.analysis.engine}</div>`;
  const first = state.analysis.lines[0];
  let whiteShare = 0.5;
  if (first.scoreType === 'mate') whiteShare = (first.score > 0) === (side === 'w') ? 0.98 : 0.02;
  else {
    const cpWhite = side === 'w' ? first.score : -first.score;
    whiteShare = 1 / (1 + Math.exp(-cpWhite / 350));
  }
  $('evalFill').style.height = Math.round(whiteShare * 100) + '%';
  $('evalLabel').textContent = scoreText(first, side);
}

async function analyze(applyBest) {
  if (state.thinking || gameStatus().over) return;
  state.thinking = true;
  render();
  try {
    const multipv = mode() === 'analysis' || applyBest === false ? 3 : undefined;
    const data = await callEngine(multipv);
    state.analysis = data;
    state.bestMove = data.bestmove;
    state.thinking = false;
    renderAnalysis();
    render();
    if (applyBest && data.bestmove) {
      const mv = R.resolveMove(pos(), data.bestmove, 'international');
      if (mv) await playMove(mv);
    }
  } catch (e) {
    state.thinking = false;
    $('status').innerHTML = `<strong>Engine indisponível:</strong> ${e.message}`;
    render();
  }
}

// Barra de avaliação sempre atualizada (padrão ligado, dá para desligar):
// analisa em segundo plano, sem travar o jogo, a cada posição nova.
async function autoEval() {
  if (!$('showEval').checked || state.edit.on || state.thinking || gameStatus().over) return;
  const seq = ++state.evalSeq;
  const plyAtCall = state.ply;
  try {
    const data = await callEngine(mode() === 'analysis' ? 3 : 1, 1000);
    if (seq !== state.evalSeq || plyAtCall !== state.ply || state.thinking) return;
    state.analysis = data;
    if (mode() === 'analysis') state.bestMove = data.bestmove;
    renderAnalysis();
    render();
  } catch { /* barra mantém o último valor */ }
}

function maybeEngine() {
  clearTimeout(state.engineTimer);
  if (state.edit.on || gameStatus().over) return;
  const shouldPlay = atEnd() && (mode() === 'engine-both' || engineSide() === pos().side);
  if (shouldPlay) {
    state.engineTimer = setTimeout(() => analyze(true), mode() === 'engine-both' ? 450 : 200);
  } else {
    state.engineTimer = setTimeout(autoEval, 150);
  }
}

function loadGame(game, message) {
  state.positions = game.positions;
  state.moves = game.moves;
  state.ply = game.moves.length;
  state.initialFen = game.initialFen;
  state.tags = game.tags || {};
  state.result = game.result || null;
  state.selected = null;
  state.bestMove = null;
  state.analysis = null;
  renderAnalysis();
  render();
  if (message) setImportMsg(message, true);
  maybeEngine();
}

function setImportMsg(text, ok) {
  const el = $('importMsg');
  el.textContent = text;
  el.className = 'import-msg ' + (ok ? 'ok' : 'err');
}

async function doImport(text) {
  text = (text || '').trim();
  if (!text) return setImportMsg('Cole uma partida, FEN ou URL primeiro.', false);
  try {
    if (/^https?:\/\/\S+$/.test(text)) {
      setImportMsg('Buscando a partida na URL…', true);
      const token = new URLSearchParams(location.search).get('token');
      const resp = await fetch('/api/fetch' + (token ? `?token=${encodeURIComponent(token)}` : ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: text }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Não consegui buscar a URL');
      text = data.text;
    }
    const { games, errors } = I.parseImport(text, { numericSystem: $('numericSystem').value });
    state.importedGames = games;
    const picker = $('gamePicker');
    picker.innerHTML = '';
    games.forEach((g, i) => {
      const opt = document.createElement('option');
      const w = g.tags.White || 'Brancas', b = g.tags.Black || 'Pretas';
      opt.value = i;
      opt.textContent = `${i + 1}. ${w} × ${b} — ${g.moves.length} lances (${g.format})`;
      picker.appendChild(opt);
    });
    $('gamePickerRow').hidden = games.length < 2;
    const g = games[0];
    loadGame(g, `Importado: ${g.format}, ${g.moves.length} lances${g.numericSystem ? `, numeração ${g.numericSystem === 'pydraughts' ? '1=a1' : '1=b8'}` : ''}.${errors.length ? ' Avisos: ' + errors.join('; ') : ''}`);
  } catch (e) {
    setImportMsg('Não consegui importar: ' + e.message, false);
  }
}

const EXAMPLES = {
  pdn: `[Event "BRAZILIAN DRAUGHTS Arena"]
[Site "https://lidraughts.org"]
[White "joaodoarroz"]
[Black "jfernando48"]
[Result "1-1"]
[GameType "26"]

1. g3-h4 f6-g5 2. h4xf6 g7xe5 3. e3-f4 e5xg3 4. f2xh4 b6-c5 5. c3-d4 c5xe3 6. d2xf4 h8-g7 7. e1-d2 g7-f6 8. h2-g3 a7-b6 9. g1-h2 f6-e5 10. b2-c3 b6-c5 1-1`,
  numeric: '1. 22-18 10-14 2. 25-22 6-10 3. 22-17 9-13 4. 18x9 13x6',
  fen: 'W:WKc7,e3:Bh8,a5,d6',
  json: JSON.stringify({ white: 'Fred', black: 'Soberana', fen: 'W:Wc3,e3,g3:Bd6,f6,h6', moves: ['c3-d4', 'd6-c5'] }, null, 2),
};

function currentGame() {
  return {
    positions: state.positions,
    moves: state.moves,
    initialFen: state.initialFen,
    tags: state.tags,
    result: state.result,
  };
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    setImportMsg(label + ' copiado.', true);
  } catch {
    $('importText').value = text;
    setImportMsg(label + ' colocado na caixa de importação (copie de lá).', true);
  }
}

function saveLocal() {
  try {
    localStorage.setItem('damas-brasileiras', JSON.stringify({
      pdn: I.toPdn(currentGame()),
      ply: state.ply,
      mode: mode(),
      strength: $('strength').value,
      orientation: state.orientation,
      showEval: $('showEval').checked,
    }));
  } catch { /* sem persistência, tudo bem */ }
}

function restoreLocal() {
  try {
    const raw = localStorage.getItem('damas-brasileiras');
    if (!raw) return false;
    const data = JSON.parse(raw);
    const { games } = I.parseImport(data.pdn);
    if (!games.length) return false;
    if (data.mode) $('mode').value = data.mode;
    if (data.strength) $('strength').value = data.strength;
    if (data.orientation) state.orientation = data.orientation;
    if (data.showEval === false) $('showEval').checked = false;
    $('evalBar').classList.toggle('hidden', !$('showEval').checked);
    loadGame(games[0]);
    state.ply = Math.min(data.ply ?? state.moves.length, state.moves.length);
    render();
    return true;
  } catch { return false; }
}

function loadFromHash() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const pdn = hash.get('pdn');
  const fen = hash.get('fen');
  const moves = hash.get('moves');
  try {
    if (pdn) {
      const { games } = I.parseImport(pdn);
      loadGame(games[0], 'Partida carregada do link.');
      return true;
    }
    if (fen) {
      const text = moves ? `${fen}\n${moves}` : fen;
      const { games } = I.parseImport(text);
      loadGame(games[0], 'Posição carregada do link.');
      return true;
    }
  } catch (e) {
    setImportMsg('Link inválido: ' + e.message, false);
  }
  return false;
}

// ---- eventos ----
$('btnNew').addEventListener('click', () => {
  loadGame({
    positions: [R.startPosition()], moves: [],
    initialFen: R.toFen(R.startPosition()), tags: {}, result: null,
  });
});
$('btnFlip').addEventListener('click', () => {
  state.orientation = state.orientation === 'w' ? 'b' : 'w';
  render();
});
$('btnUndo').addEventListener('click', () => goToPly(state.ply - 1));
$('btnRedo').addEventListener('click', () => goToPly(state.ply + 1));
$('navFirst').addEventListener('click', () => goToPly(0));
$('navPrev').addEventListener('click', () => goToPly(state.ply - 1));
$('navNext').addEventListener('click', () => goToPly(state.ply + 1));
$('navLast').addEventListener('click', () => goToPly(state.moves.length));
$('btnEngineNow').addEventListener('click', () => analyze(true));
$('btnAnalyze').addEventListener('click', () => analyze(false));
$('mode').addEventListener('change', () => { render(); maybeEngine(); });
$('strength').addEventListener('change', () => { saveLocal(); maybeEngine(); });
$('showEval').addEventListener('change', (e) => {
  $('evalBar').classList.toggle('hidden', !e.target.checked);
  if (!e.target.checked) state.evalSeq++;
  saveLocal();
  if (e.target.checked) maybeEngine();
});
$('showHints').addEventListener('change', render);
$('showCoords').addEventListener('change', render);
document.addEventListener('keydown', (e) => {
  if (/TEXTAREA|INPUT|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowLeft') goToPly(state.ply - 1);
  if (e.key === 'ArrowRight') goToPly(state.ply + 1);
  if (e.key === 'f') $('btnFlip').click();
});

$('btnImport').addEventListener('click', () => doImport($('importText').value));
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('importText').value = await file.text();
  doImport($('importText').value);
});
$('gamePicker').addEventListener('change', (e) => {
  const g = state.importedGames[Number(e.target.value)];
  if (g) loadGame(g, `Partida ${Number(e.target.value) + 1} carregada.`);
});
document.querySelectorAll('[data-example]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('importText').value = EXAMPLES[btn.dataset.example];
    doImport($('importText').value);
  });
});
document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const file = e.dataTransfer.files[0];
  if (file) {
    $('importText').value = await file.text();
    doImport($('importText').value);
  }
});

$('btnCopyPdn').addEventListener('click', () => copyText(I.toPdn(currentGame()), 'PDN'));
$('btnDownloadPdn').addEventListener('click', () => {
  const blob = new Blob([I.toPdn(currentGame())], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'partida-damas.pdn';
  a.click();
  URL.revokeObjectURL(a.href);
});
$('btnCopyFen').addEventListener('click', () => copyText(R.toFen(pos()), 'FEN'));
$('btnCopyJson').addEventListener('click', () => copyText(JSON.stringify({
  fen: R.toFen(state.positions[0]),
  moves: state.moves.map((m) => R.moveNotation(m)),
  white: state.tags.White, black: state.tags.Black, result: state.result,
}, null, 2), 'JSON'));
$('btnShare').addEventListener('click', () => {
  const url = location.origin + location.pathname + '#pdn=' + encodeURIComponent(I.toPdn(currentGame()));
  copyText(url, 'Link');
});

// editor de posição
$('editMode').addEventListener('change', (e) => {
  state.edit.on = e.target.checked;
  $('palette').hidden = !state.edit.on;
  $('editActions').hidden = !state.edit.on;
  if (state.edit.on) {
    state.edit.board = pos().board.slice();
    $('editSide').value = pos().side;
  }
  render();
});
document.querySelectorAll('#palette .pal').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.edit.piece = Number(btn.dataset.piece);
    document.querySelectorAll('#palette .pal').forEach((b) => b.classList.toggle('active', b === btn));
  });
});
document.querySelector('#palette .pal').classList.add('active');
$('btnEditClear').addEventListener('click', () => { state.edit.board = new Array(64).fill(0); render(); });
$('btnEditStart').addEventListener('click', () => { state.edit.board = R.startPosition().board; render(); });
$('btnEditApply').addEventListener('click', () => {
  const p = { board: state.edit.board.slice(), side: $('editSide').value };
  const err = R.validatePosition(p);
  if (err) return setImportMsg('Posição inválida: ' + err, false);
  $('editMode').checked = false;
  state.edit.on = false;
  $('palette').hidden = true;
  $('editActions').hidden = true;
  loadGame({ positions: [p], moves: [], initialFen: R.toFen(p), tags: {}, result: null },
    'Posição montada carregada.');
});

// ---- início ----
(async () => {
  try {
    const resp = await fetch('/api/health');
    const data = await resp.json();
    const badge = $('engineBadge');
    badge.textContent = data.engine ? 'engine Soberana pronta' : 'engine não encontrada no servidor';
    badge.className = 'engine-badge ' + (data.engine ? 'ok' : 'bad');
  } catch {
    $('engineBadge').textContent = 'servidor da engine inacessível';
    $('engineBadge').className = 'engine-badge bad';
  }
  if (!loadFromHash() && !restoreLocal()) render();
  maybeEngine();
})();

// ---- engine local de reserva (só se o backend/Soberana estiver inacessível,
// ex.: abrindo o HTML solto). Busca alfa-beta simples em JS. ----
function localEvaluate(p) {
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const piece = p.board[i];
    if (!piece) continue;
    const [, y] = R.xy(i);
    const value = Math.abs(piece) === 2 ? 300 : 100 + (piece > 0 ? y : 7 - y) * 4;
    score += piece > 0 ? value : -value;
  }
  return p.side === 'w' ? score : -score;
}
function localSearch(p, depth, alpha, beta) {
  const moves = R.legalMoves(p);
  if (!moves.length) return -100000 - depth;
  if (depth === 0) {
    if (!moves[0].capture) return localEvaluate(p);
    let best = -Infinity;
    for (const m of moves) best = Math.max(best, -localSearch(R.applyMove(p, m), 0, -beta, -alpha));
    return best;
  }
  moves.sort((a, b) => b.captured.length - a.captured.length);
  let best = -Infinity;
  for (const m of moves) {
    best = Math.max(best, -localSearch(R.applyMove(p, m), depth - 1, -beta, -alpha));
    alpha = Math.max(alpha, best);
    if (alpha >= beta) break;
  }
  return best;
}
function localEngine(multipv) {
  const depths = { aprendiz: 3, casual: 5, forte: 7, mestre: 8, analise: 8 };
  const depth = depths[$('strength').value] || 6;
  const p = pos();
  const scored = R.legalMoves(p).map((m) => ({
    move: m,
    score: -localSearch(R.applyMove(p, m), depth - 1, -Infinity, Infinity),
  })).sort((a, b) => b.score - a.score);
  const lines = scored.slice(0, multipv || 1).map((s, i) => ({
    depth, seldepth: depth, multipv: i + 1, scoreType: 'cp', score: s.score,
    nodes: null, nps: null, timeMs: null, pv: [R.moveNotation(s.move)],
  }));
  return { bestmove: scored.length ? R.moveNotation(scored[0].move) : null, lines, engine: 'engine local (reserva, sem Soberana)' };
}
