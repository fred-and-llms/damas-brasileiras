import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../static/rules.js');
const I = require('../static/importers.js');

// Perft confere com a Soberana (187302 em profundidade 7).
assert.equal(R.perft(R.startPosition(), 7), 187302);

// Lei da maioria: só a captura de 2 peças é legal.
{
  const pos = R.parseFen('W:Wc3:Bd4,f4,b6');
  const moves = R.legalMoves(pos);
  assert.ok(moves.length >= 1 && moves.every((m) => m.captured.length === 2));
}
// Dama voadora + pedra captura para trás.
{
  const pos = R.parseFen('W:WKa1:Bc3,e5');
  assert.ok(R.legalMoves(pos).some((m) => m.captured.length === 2));
  const back = R.parseFen('W:We3:Bd2');
  assert.ok(R.legalMoves(back).some((m) => R.moveNotation(m) === 'e3xc1'));
}

const cases = {
  algebraic: '1. c3-d4 d6-c5 2. b2-c3 c7-d6',
  numericIntl: '1. 22-18 10-14 2. 25-22 6-10',
  numericPy: '1. 11-15 23-19 2. 8-11 27-23',
  pdn: '[Event "T"]\n[GameType "26"]\n[White "A"]\n[Black "B"]\n\n1. g3-h4 f6-g5 2. h4xf6 g7xe5 {ok} (2... e7xg5) 3. e3-f4 *',
  fen: 'W:WKc7:Bh8,a5',
  fenNumeric: 'W:W21-32:B1-12',
  fenNumericPy: 'W:W1-12:B21-32',
  fenSlash: '1b1b1b1b/b1b1b1b1/1b1b1b1b/8/8/w1w1w1w1/1w1w1w1w/w1w1w1w1 w',
  fenLidraughts: 'W:W18,21,23,24,25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,11,12,13:H0:F1',
  hub: 'w' + 'b'.repeat(12) + 'e'.repeat(8) + 'w'.repeat(12),
  json: JSON.stringify({ fen: 'W:Wc3,e3:Bd6,c5', moves: ['c3-b4'] }),
  jsonArray: JSON.stringify(['c3-d4', 'd6-c5']),
  csv: 'fen,moves\n"W:Wc3,e3:Bd6,c5","c3-b4"',
  multiPdn: '[Event "1"]\n\n1. c3-d4 d6-c5 *\n\n[Event "2"]\n\n1. g3-h4 f6-g5 *',
};
for (const [name, text] of Object.entries(cases)) {
  const { games } = I.parseImport(text);
  assert.ok(games.length >= 1, name);
  console.log(name, 'ok', games.length, 'jogo(s),', games[0].moves.length, 'lances');
}
assert.equal(I.parseImport(cases.multiPdn).games.length, 2);
assert.equal(
  R.toFen(I.parseImport(cases.fenNumeric).games[0].positions[0]),
  R.toFen(R.startPosition()),
);
assert.equal(
  R.toFen(I.parseImport(cases.fenNumericPy).games[0].positions[0]),
  R.toFen(R.startPosition()),
);

// PDN exportado pode ser reimportado.
{
  const g = I.parseImport(cases.pdn).games[0];
  const again = I.parseImport(I.toPdn(g)).games[0];
  assert.deepEqual(
    again.moves.map((m) => R.moveNotation(m)),
    g.moves.map((m) => R.moveNotation(m)),
  );
}
console.log('todos os testes passaram');
