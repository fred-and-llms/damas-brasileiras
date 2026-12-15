// Regras das damas brasileiras (8x8, regras internacionais).
// Representação: board[64], índice = y*8+x, y=0 é a fileira 1 (brancas embaixo).
// Peças: 1 = pedra branca, 2 = dama branca, -1 = pedra preta, -2 = dama preta.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DamasRules = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DIRS = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
  const inside = (x, y) => x >= 0 && x < 8 && y >= 0 && y < 8;
  const idx = (x, y) => y * 8 + x;
  const xy = (i) => [i % 8, Math.floor(i / 8)];
  const colorOf = (p) => (p > 0 ? 'w' : p < 0 ? 'b' : null);
  const isKing = (p) => Math.abs(p) === 2;
  const squareName = (i) => 'abcdefgh'[i % 8] + String(Math.floor(i / 8) + 1);
  function parseSquare(s) {
    if (!s) return -1;
    s = String(s).trim().toLowerCase();
    if (!/^[a-h][1-8]$/.test(s)) return -1;
    return idx(s.charCodeAt(0) - 97, Number(s[1]) - 1);
  }

  // Numeração internacional/FMJD: 1=b8 ... 32=g1 (pretas 1-12, brancas 21-32).
  const INTL = [];
  for (let y = 7; y >= 0; y--) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) INTL.push(idx(x, y));
  // Numeração pydraughts/Russian: 1=a1 ... 32=h8 (é o reverso da internacional).
  const numericToSquare = (n, system) => {
    n = Number(n);
    if (!(n >= 1 && n <= 32)) return -1;
    return system === 'pydraughts' ? INTL[32 - n] : INTL[n - 1];
  };
  const squareToNumeric = (i, system) => {
    const n = INTL.indexOf(i) + 1;
    return system === 'pydraughts' ? 33 - n : n;
  };

  function startPosition() {
    const board = new Array(64).fill(0);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) board[idx(x, y)] = 1;
    for (let y = 5; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) board[idx(x, y)] = -1;
    return { board, side: 'w' };
  }
  const clone = (pos) => ({ board: pos.board.slice(), side: pos.side });
  const key = (pos) => pos.side + ':' + pos.board.join(',');

  function captureSequences(pos, from) {
    const piece = pos.board[from];
    const side = colorOf(piece);
    const results = [];
    const occ = pos.board.slice();
    occ[from] = 0; // a casa de origem fica livre; capturadas continuam bloqueando
    function dfs(current, captured, path) {
      const [cx, cy] = xy(current);
      let extended = false;
      for (const [dx, dy] of DIRS) {
        if (!isKing(piece)) {
          const vx = cx + dx, vy = cy + dy, lx = cx + 2 * dx, ly = cy + 2 * dy;
          if (!inside(vx, vy) || !inside(lx, ly)) continue;
          const victim = idx(vx, vy), landing = idx(lx, ly);
          if (!occ[victim] || colorOf(occ[victim]) === side || captured.includes(victim)) continue;
          if (occ[landing]) continue;
          extended = true;
          dfs(landing, captured.concat(victim), path.concat(landing));
        } else {
          let x = cx + dx, y = cy + dy, victim = -1;
          while (inside(x, y)) {
            const s = idx(x, y);
            if (occ[s]) { victim = s; break; }
            x += dx; y += dy;
          }
          if (victim < 0 || colorOf(occ[victim]) === side || captured.includes(victim)) continue;
          const [vx, vy] = xy(victim);
          x = vx + dx; y = vy + dy;
          while (inside(x, y) && !occ[idx(x, y)]) {
            const landing = idx(x, y);
            extended = true;
            dfs(landing, captured.concat(victim), path.concat(landing));
            x += dx; y += dy;
          }
        }
      }
      if (!extended && captured.length) {
        results.push({ from, to: current, path: path.slice(), captured: captured.slice(), capture: true });
      }
    }
    dfs(from, [], [from]);
    return results;
  }

  function legalMoves(pos) {
    const captures = [];
    const quiet = [];
    for (let i = 0; i < 64; i++) {
      const p = pos.board[i];
      if (!p || colorOf(p) !== pos.side) continue;
      captures.push(...captureSequences(pos, i));
      const [x, y] = xy(i);
      if (!isKing(p)) {
        const dy = pos.side === 'w' ? 1 : -1;
        for (const dx of [-1, 1]) {
          const nx = x + dx, ny = y + dy;
          if (inside(nx, ny) && !pos.board[idx(nx, ny)]) {
            quiet.push({ from: i, to: idx(nx, ny), path: [i, idx(nx, ny)], captured: [], capture: false });
          }
        }
      } else {
        for (const [dx, dy] of DIRS) {
          let nx = x + dx, ny = y + dy;
          while (inside(nx, ny) && !pos.board[idx(nx, ny)]) {
            quiet.push({ from: i, to: idx(nx, ny), path: [i, idx(nx, ny)], captured: [], capture: false });
            nx += dx; ny += dy;
          }
        }
      }
    }
    if (captures.length) {
      const max = Math.max(...captures.map((m) => m.captured.length));
      return captures.filter((m) => m.captured.length === max); // lei da maioria
    }
    return quiet;
  }

  function applyMove(pos, move) {
    const next = clone(pos);
    let piece = next.board[move.from];
    next.board[move.from] = 0;
    for (const c of move.captured) next.board[c] = 0;
    const [, ty] = xy(move.to);
    if (Math.abs(piece) === 1 && ((piece > 0 && ty === 7) || (piece < 0 && ty === 0))) piece *= 2;
    next.board[move.to] = piece;
    next.side = pos.side === 'w' ? 'b' : 'w';
    return next;
  }

  function moveNotation(move, system) {
    const sep = move.capture ? 'x' : '-';
    if (system === 'numeric' || system === 'pydraughts' || system === 'international') {
      const sys = system === 'pydraughts' ? 'pydraughts' : 'international';
      return move.path.map((s) => squareToNumeric(s, sys)).join(sep);
    }
    return move.path.map(squareName).join(sep);
  }

  function toFen(pos) {
    const part = (side) => {
      const men = [], kings = [];
      for (let i = 0; i < 64; i++) {
        if (colorOf(pos.board[i]) !== side) continue;
        (isKing(pos.board[i]) ? kings : men).push(squareName(i));
      }
      return side.toUpperCase() + kings.map((s) => 'K' + s).concat(men).join(',');
    };
    return `${pos.side.toUpperCase()}:${part('w')}:${part('b')}`;
  }

  // Aceita FEN de damas (algébrica ou numérica, dois sistemas), FEN com barras
  // (w/W/b/B + dígitos), forma curta w:a1,c1:b6 e string de posição tipo Hub.
  function parseFen(text, numericSystem) {
    if (!text) throw new Error('FEN vazia');
    let s = String(text).trim().replace(/^\[FEN\s+"?/i, '').replace(/"\]?$/, '').trim();
    const pos = { board: new Array(64).fill(0), side: 'w' };

    // Hub/DXP: lado + 32 caracteres (e/vazio, w/W/b/B), casas na ordem internacional.
    if (/^[wb][eEwWbB.0-]{32}$/.test(s.replace(/\s+/g, ''))) {
      const t = s.replace(/\s+/g, '');
      pos.side = t[0].toLowerCase();
      for (let n = 0; n < 32; n++) {
        const ch = t[n + 1];
        const sq = INTL[n];
        if (ch === 'w') pos.board[sq] = 1;
        else if (ch === 'W') pos.board[sq] = 2;
        else if (ch === 'b') pos.board[sq] = -1;
        else if (ch === 'B') pos.board[sq] = -2;
      }
      return pos;
    }

    // FEN com barras: 8 fileiras de cima (8) para baixo (1).
    if (s.includes('/')) {
      const [boardPart, sidePart] = s.split(/\s+/);
      const rows = boardPart.split('/');
      if (rows.length !== 8) throw new Error('FEN com barras precisa de 8 fileiras');
      rows.forEach((row, r) => {
        const y = 7 - r;
        let x = 0;
        for (const ch of row) {
          if (/[1-8]/.test(ch)) x += Number(ch);
          else {
            if (x > 7) throw new Error('FEN com barras inválida');
            const map = { w: 1, W: 2, b: -1, B: -2, p: -1, P: -2 };
            if (!(ch in map)) throw new Error(`Caractere inválido na FEN: ${ch}`);
            pos.board[idx(x, y)] = map[ch];
            x++;
          }
        }
        if (x !== 8) throw new Error('FEN com barras: fileira não soma 8 casas');
      });
      if (sidePart) pos.side = sidePart.toLowerCase().startsWith('b') ? 'b' : 'w';
      return pos;
    }

    const parts = s.split(':').map((p) => p.trim()).filter((p) => p.length || true);
    let sections = parts;
    if (/^[wb]$/i.test(parts[0])) {
      pos.side = parts[0].toLowerCase();
      sections = parts.slice(1);
    }
    // Campos extras estilo Lidraughts (:H0:F1) são ignorados.
    sections = sections.filter((p) => !/^[HF]\d+$/i.test(p));
    if (sections.length < 2) throw new Error('FEN de damas precisa das seções de brancas e pretas');

    const parseSection = (section, fallbackSide) => {
      let side = fallbackSide;
      let body = section;
      if (/^[wb]/i.test(body)) { side = body[0].toLowerCase(); body = body.slice(1); }
      if (!body) return;
      for (let token of body.split(',')) {
        token = token.trim();
        if (!token) continue;
        let king = false;
        if (/^k/i.test(token)) { king = true; token = token.slice(1); }
        // Intervalo numérico, ex.: 21-32 ou K1-4
        const range = token.match(/^(\d{1,2})-(\d{1,2})$/);
        const squares = [];
        if (range) {
          const a = Number(range[1]), b = Number(range[2]);
          const step = a <= b ? 1 : -1;
          for (let n = a; ; n += step) { squares.push(numericToSquare(n, numericSystem)); if (n === b) break; }
        } else if (/^\d{1,2}$/.test(token)) {
          squares.push(numericToSquare(Number(token), numericSystem));
        } else {
          const sq = parseSquare(token);
          if (sq < 0) throw new Error(`Casa inválida na FEN: ${token}`);
          squares.push(sq);
        }
        for (const sq of squares) {
          if (sq < 0) throw new Error(`Casa numérica fora de 1-32: ${token}`);
          if (pos.board[sq]) throw new Error(`Casa repetida na FEN: ${squareName(sq)}`);
          pos.board[sq] = (side === 'w' ? 1 : -1) * (king ? 2 : 1);
        }
      }
    };
    parseSection(sections[0], 'w');
    parseSection(sections[1], 'b');
    return pos;
  }

  function validatePosition(pos) {
    let w = 0, b = 0;
    for (let i = 0; i < 64; i++) {
      const p = pos.board[i];
      if (!p) continue;
      const [x, y] = xy(i);
      if ((x + y) % 2 !== 0) return `peça em casa clara (${squareName(i)})`;
      if (p > 0) w++; else b++;
      if (p === 1 && y === 7) return 'pedra branca na última fileira deveria ser dama';
      if (p === -1 && y === 0) return 'pedra preta na última fileira deveria ser dama';
    }
    if (w > 12 || b > 12) return 'mais de 12 peças de um lado';
    return null;
  }

  // Resolve um lance escrito (algébrico ou numérico, completo ou abreviado)
  // contra os lances legais da posição. Retorna null se não casar / ambíguo.
  function resolveMove(pos, token, numericSystem) {
    if (!token) return null;
    let t = String(token).trim().toLowerCase()
      .replace(/[!?+#]+$/g, '')
      .replace(/×/g, 'x')
      .replace(/\s+/g, '');
    const legal = legalMoves(pos);
    const unique = (list) => (list.length === 1 ? list[0] : null);

    // Algébrico: c3-d4, c3xe5xg7, c3:e5, c3d4, c3xg7 (abreviado)
    if (/[a-h]/.test(t)) {
      const squares = (t.match(/[a-h][1-8]/g) || []).map(parseSquare);
      const rest = t.replace(/[a-h][1-8]/g, '').replace(/[-x:]/g, '');
      if (squares.length >= 2 && !rest) {
        let m = unique(legal.filter((mv) => mv.path.length === squares.length && mv.path.every((s, i) => s === squares[i])));
        if (m) return m;
        m = unique(legal.filter((mv) => mv.from === squares[0] && mv.to === squares[squares.length - 1]));
        if (m) return m;
        // caminho parcial: casas informadas são uma subsequência do caminho
        m = unique(legal.filter((mv) => {
          let j = 0;
          for (const s of mv.path) if (s === squares[j]) j++;
          return j === squares.length;
        }));
        if (m) return m;
      }
      if (squares.length === 1 && !rest) {
        return unique(legal.filter((mv) => mv.to === squares[0]));
      }
      return null;
    }

    // Numérico: 22-18, 22x15x6, 22:15, 2218 (compacto origem-destino)
    if (/^\d+(?:[-x:]\d+)*$/.test(t)) {
      let nums = t.split(/[-x:]/).map(Number);
      if (nums.length === 1 && t.length === 4) nums = [Number(t.slice(0, 2)), Number(t.slice(2))];
      if (nums.some((n) => n < 1 || n > 32)) return null;
      const squares = nums.map((n) => numericToSquare(n, numericSystem));
      let m = unique(legal.filter((mv) => mv.path.length === squares.length && mv.path.every((s, i) => s === squares[i])));
      if (m) return m;
      if (squares.length >= 2) {
        m = unique(legal.filter((mv) => mv.from === squares[0] && mv.to === squares[squares.length - 1]));
        if (m) return m;
      }
      if (squares.length === 1) return unique(legal.filter((mv) => mv.to === squares[0]));
      return null;
    }
    return null;
  }

  function perft(pos, depth) {
    if (depth === 0) return 1;
    const moves = legalMoves(pos);
    if (depth === 1) return moves.length;
    return moves.reduce((sum, m) => sum + perft(applyMove(pos, m), depth - 1), 0);
  }

  return {
    DIRS, idx, xy, colorOf, isKing, squareName, parseSquare,
    numericToSquare, squareToNumeric, startPosition, clone, key,
    legalMoves, applyMove, moveNotation, toFen, parseFen, validatePosition,
    resolveMove, perft,
  };
});
