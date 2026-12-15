// Importação de partidas/posições em vários formatos.
// Formatos: PDN/PGN (tags + movetext, algébrico ou numérico, vários jogos,
// comentários e variantes), FEN (algébrica, numérica nos dois sistemas, com
// barras, forma curta, Hub), texto puro de lances, JSON, CSV/TSV, XML/HTML
// com PDN/FEN embutidos e URL (tratada no app, que busca o conteúdo).
(function (root, factory) {
  const rules = typeof module !== 'undefined' && module.exports
    ? require('./rules.js')
    : root.DamasRules;
  const api = factory(rules);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DamasImport = api;
})(typeof self !== 'undefined' ? self : this, function (R) {
  'use strict';

  const RESULT_RE = /^(2-0|0-2|1-0|0-1|1-1|1\/2-1\/2|\*)$/;

  function stripCommentsAndVariations(text) {
    let out = '';
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '{') {
        const end = text.indexOf('}', i);
        i = end < 0 ? text.length : end;
        out += ' ';
      } else if (ch === ';') {
        const end = text.indexOf('\n', i);
        i = end < 0 ? text.length : end;
        out += ' ';
      } else if (ch === '(') { depth++; out += ' '; }
      else if (ch === ')') { depth = Math.max(0, depth - 1); out += ' '; }
      else if (depth === 0) out += ch;
    }
    return out.replace(/\$\d+/g, ' ').replace(/\[%[^\]]*\]/g, ' ');
  }

  function tokenizeMovetext(text) {
    const clean = stripCommentsAndVariations(text);
    const tokens = clean.split(/\s+/).filter(Boolean);
    const moves = [];
    let result = null;
    for (let tok of tokens) {
      tok = tok.replace(/^\d+\.(\.\.)?/, ''); // 1. ou 1...
      if (!tok) continue;
      if (/^\d+\.$/.test(tok)) continue;
      if (RESULT_RE.test(tok)) { result = tok; break; }
      // Lances grudados no número: "1.c3-d4" já tratado; "c3-d4," limpa vírgula
      tok = tok.replace(/,$/, '');
      if (tok) moves.push(tok);
    }
    return { moves, result };
  }

  // Divide um texto PDN em jogos {tags, movetext}. Sem tags = um jogo só.
  function splitPdnGames(text) {
    const games = [];
    const tagRe = /\[(\w[\w-]*)\s+"((?:[^"\\]|\\.)*)"\]/g;
    let current = null;
    let lastIndex = 0;
    let match;
    const pushMovetext = (chunk) => {
      if (!current) current = { tags: {}, movetext: '' };
      current.movetext += chunk;
    };
    while ((match = tagRe.exec(text)) !== null) {
      const between = text.slice(lastIndex, match.index);
      // Um segundo [Event ...] (ou tag nova depois de movetext) => jogo novo.
      if (current && Object.keys(current.tags).length &&
          (match[1] === 'Event' && current.tags.Event && (current.movetext.trim() || /\S/.test(between)) ||
           /\S/.test(between) && current.movetext.trim())) {
        pushMovetext(between);
        games.push(current);
        current = null;
      } else if (between.trim()) {
        pushMovetext(between);
      }
      if (!current) current = { tags: {}, movetext: '' };
      current.tags[match[1]] = match[2].replace(/\\"/g, '"');
      lastIndex = tagRe.lastIndex;
    }
    pushMovetext(text.slice(lastIndex));
    if (current && (Object.keys(current.tags).length || current.movetext.trim())) games.push(current);
    return games.filter((g) => g.movetext.trim() || g.tags.FEN);
  }

  function looksLikeFen(s) {
    s = s.trim();
    return /^[wb]\s*:/i.test(s) || s.includes('/') && /[wWbB1-8]/.test(s) && s.split('/').length === 8
      || /^[wb][eEwWbB.0-]{32}$/.test(s.replace(/\s+/g, ''));
  }

  // Tenta montar o jogo a partir de posição inicial + tokens, num sistema
  // numérico. Retorna {positions, moves} ou lança erro com o lance que falhou.
  function buildGame(initialFen, tokens, numericSystem) {
    let pos = initialFen ? R.parseFen(initialFen, numericSystem) : R.startPosition();
    const err = R.validatePosition(pos);
    if (err) throw new Error('Posição inicial inválida: ' + err);
    const positions = [pos];
    const moves = [];
    for (let i = 0; i < tokens.length; i++) {
      const mv = R.resolveMove(pos, tokens[i], numericSystem);
      if (!mv) {
        const e = new Error(`Lance ${i + 1} não reconhecido ou ilegal: "${tokens[i]}"`);
        e.moveIndex = i;
        throw e;
      }
      moves.push(mv);
      pos = R.applyMove(pos, mv);
      positions.push(pos);
    }
    return { positions, moves };
  }

  // Tenta os dois sistemas numéricos; prefere o que fecha o jogo inteiro.
  function buildGameAuto(initialFen, tokens, preferred) {
    const systems = preferred && preferred !== 'auto'
      ? [preferred]
      : ['international', 'pydraughts'];
    let bestError = null;
    for (const sys of systems) {
      try {
        const built = buildGame(initialFen, tokens, sys);
        return { ...built, numericSystem: sys };
      } catch (e) {
        if (!bestError || (e.moveIndex ?? -1) > (bestError.moveIndex ?? -1)) bestError = e;
      }
    }
    throw bestError;
  }

  function gameFromPdn(g, numericSystem) {
    const { moves: tokens, result } = tokenizeMovetext(g.movetext);
    const initialFen = g.tags.FEN || null;
    const built = buildGameAuto(initialFen, tokens, numericSystem);
    return {
      ...built,
      initialFen: initialFen || R.toFen(R.startPosition()),
      tags: g.tags,
      result: result || g.tags.Result || null,
      format: 'PDN',
    };
  }

  function extractFromJson(data) {
    // Retorna lista de candidatos {fen, tokens, tags} encontrados no JSON.
    const out = [];
    const moveToken = (m) => {
      if (typeof m === 'string') return m;
      if (m && typeof m === 'object') {
        if (Array.isArray(m.path)) return m.path.map((s) => (typeof s === 'number' && s > 7 ? R.squareName(s) : s)).join('x');
        return m.notation || m.san || m.uci || m.move || (m.from && m.to ? `${m.from}-${m.to}` : null);
      }
      return null;
    };
    const visit = (node, depth) => {
      if (!node || depth > 6) return;
      if (Array.isArray(node)) {
        const tokens = node.map(moveToken).filter(Boolean);
        if (tokens.length && tokens.length === node.length) out.push({ fen: null, tokens, tags: {} });
        node.forEach((n) => visit(n, depth + 1));
        return;
      }
      if (typeof node === 'object') {
        const fen = node.fen || node.FEN || node.initialFen || node.initial_fen || node.position || null;
        const rawMoves = node.moves || node.movetext || node.history || node.plies || null;
        if (typeof node.pdn === 'string') out.push({ pdn: node.pdn });
        if (typeof node.pgn === 'string') out.push({ pdn: node.pgn });
        if (fen || rawMoves) {
          let tokens = [];
          if (Array.isArray(rawMoves)) tokens = rawMoves.map(moveToken).filter(Boolean);
          else if (typeof rawMoves === 'string') tokens = tokenizeMovetext(rawMoves).moves;
          out.push({
            fen: typeof fen === 'string' ? fen : null,
            tokens,
            tags: {
              White: node.white || node.White, Black: node.black || node.Black,
              Event: node.event || node.Event, Result: node.result || node.Result,
            },
          });
        }
        Object.values(node).forEach((v) => visit(v, depth + 1));
      }
    };
    visit(data, 0);
    return out;
  }

  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return null;
    const delim = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
    const rows = lines.map((l) => {
      const cells = []; let cell = '', quoted = false;
      for (let i = 0; i < l.length; i++) {
        const ch = l[i];
        if (quoted) {
          if (ch === '"' && l[i + 1] === '"') { cell += '"'; i++; }
          else if (ch === '"') quoted = false;
          else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === delim) { cells.push(cell.trim()); cell = ''; }
        else cell += ch;
      }
      cells.push(cell.trim());
      return cells;
    });
    const header = rows[0].map((h) => h.toLowerCase());
    const fenCol = header.findIndex((h) => h.includes('fen'));
    const moveCol = header.findIndex((h) => /move|movetext|lance|jogada|pdn|pgn/.test(h));
    const games = [];
    const dataRows = (fenCol >= 0 || moveCol >= 0) ? rows.slice(1) : rows;
    for (const row of dataRows) {
      const fen = fenCol >= 0 ? row[fenCol] : row.find((c) => looksLikeFen(c));
      let tokens = [];
      if (moveCol >= 0 && row[moveCol]) tokens = tokenizeMovetext(row[moveCol]).moves;
      else tokens = row.filter((c) => c && c !== fen && R.resolveMove(R.startPosition(), c, 'international') !== undefined && /[-x:][a-h1-8]/.test(c));
      if (fen || tokens.length) games.push({ fen: fen || null, tokens, tags: {} });
    }
    return games.length ? games : null;
  }

  function extractEmbedded(text) {
    // HTML/XML: procura PDN com tags ou uma FEN solta no meio do texto.
    const pdnMatch = text.match(/\[Event\s+"[\s\S]*?(?:2-0|0-2|1-1|1\/2-1\/2|\*)\s*(?=\[Event|$)/);
    if (pdnMatch) return pdnMatch[0];
    const fenMatch = text.match(/[WB]\s*:\s*W[^<\s"]*(?::B[^<\s"]*)?/);
    if (fenMatch) return fenMatch[0];
    const stripped = text.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    if (stripped !== text && /\[Event\s+"/.test(stripped)) return stripped;
    return null;
  }

  // Ponto de entrada: texto qualquer -> lista de jogos importáveis.
  // options.numericSystem: 'auto' | 'international' | 'pydraughts'
  function parseImport(text, options = {}) {
    if (!text || !String(text).trim()) throw new Error('Nada para importar');
    let s = String(text).trim();
    const numericSystem = options.numericSystem || 'auto';
    const errors = [];

    // JSON
    if (/^\{/.test(s) || /^\[\s*[{\"]/.test(s)) {
      try {
        const candidates = extractFromJson(JSON.parse(s));
        const games = [];
        for (const c of candidates) {
          try {
            if (c.pdn) games.push(...splitPdnGames(c.pdn).map((g) => gameFromPdn(g, numericSystem)));
            else {
              const built = buildGameAuto(c.fen, c.tokens, numericSystem);
              games.push({ ...built, initialFen: c.fen || R.toFen(R.startPosition()), tags: c.tags || {}, result: (c.tags || {}).Result || null, format: 'JSON' });
            }
          } catch (e) { errors.push(e.message); }
        }
        const seen = new Set();
        const unique = games.filter((g) => {
          const k = R.toFen(g.positions[0]) + '|' + g.moves.map((m) => R.moveNotation(m)).join(' ');
          return seen.has(k) ? false : (seen.add(k), true);
        });
        if (unique.length) return { games: unique, errors };
      } catch (e) {
        if (e instanceof SyntaxError) errors.push('JSON inválido, tentando outros formatos');
        else errors.push(e.message);
      }
    }

    // HTML/XML com conteúdo embutido
    if (/<\w+/.test(s)) {
      const embedded = extractEmbedded(s);
      if (embedded) s = embedded;
    }

    // PDN com tags (um ou vários jogos)
    if (/\[(\w[\w-]*)\s+"/.test(s)) {
      const pdnGames = splitPdnGames(s);
      const games = [];
      for (const g of pdnGames) {
        try { games.push(gameFromPdn(g, numericSystem)); }
        catch (e) { errors.push(e.message); }
      }
      if (games.length) return { games, errors };
      throw new Error(errors[0] || 'PDN não reconhecido');
    }

    // FEN sozinha (posição, sem lances) ou FEN + lances na mesma colagem
    const firstLine = s.split(/\r?\n/)[0].trim();
    if (looksLikeFen(firstLine)) {
      const rest = s.slice(s.indexOf(firstLine) + firstLine.length).trim();
      const tokens = rest ? tokenizeMovetext(rest).moves : [];
      const built = buildGameAuto(firstLine, tokens, numericSystem);
      return {
        games: [{ ...built, initialFen: firstLine, tags: {}, result: null, format: tokens.length ? 'FEN + lances' : 'FEN' }],
        errors,
      };
    }

    // CSV/TSV
    if (s.includes('\n') && /[,;\t]/.test(s) && !/^\d+\./m.test(s)) {
      const csvGames = parseCsv(s);
      if (csvGames) {
        const games = [];
        for (const c of csvGames) {
          try {
            const built = buildGameAuto(c.fen, c.tokens, numericSystem);
            games.push({ ...built, initialFen: c.fen || R.toFen(R.startPosition()), tags: {}, result: null, format: 'CSV' });
          } catch (e) { errors.push(e.message); }
        }
        if (games.length) return { games, errors };
      }
    }

    // Texto puro de lances (algébrico ou numérico, com ou sem números)
    const { moves: tokens, result } = tokenizeMovetext(s);
    if (tokens.length) {
      const built = buildGameAuto(null, tokens, numericSystem);
      return {
        games: [{ ...built, initialFen: R.toFen(R.startPosition()), tags: {}, result, format: 'Lances' }],
        errors,
      };
    }
    throw new Error('Formato não reconhecido. Cole um PDN, uma FEN, lances (ex.: 1. c3-d4 d6-c5), JSON ou uma URL.');
  }

  function toPdn(game) {
    const tags = game.tags || {};
    const lines = [
      `[Event "${tags.Event || 'Partida importada'}"]`,
      `[Site "${tags.Site || 'Damas Brasileiras'}"]`,
      `[Date "${tags.Date || new Date().toISOString().slice(0, 10).replace(/-/g, '.')}"]`,
      `[White "${tags.White || 'Brancas'}"]`,
      `[Black "${tags.Black || 'Pretas'}"]`,
      `[Result "${game.result || '*'}"]`,
      '[GameType "26"]',
    ];
    const startFen = R.toFen(R.startPosition());
    if (game.initialFen && R.toFen(game.positions[0]) !== startFen) {
      lines.push('[SetUp "1"]', `[FEN "${R.toFen(game.positions[0])}"]`);
    }
    const parts = [];
    game.moves.forEach((mv, i) => {
      const ply = i + (game.positions[0].side === 'b' ? 1 : 0);
      if (ply % 2 === 0) parts.push(`${ply / 2 + 1}.`);
      parts.push(R.moveNotation(mv));
    });
    parts.push(game.result || '*');
    return lines.join('\n') + '\n\n' + parts.join(' ') + '\n';
  }

  return { parseImport, toPdn, tokenizeMovetext, splitPdnGames, looksLikeFen };
});
