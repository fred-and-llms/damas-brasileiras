# Damas Brasileiras — site + engine

Tabuleiro web de damas brasileiras (8×8, regras internacionais) com a engine
**Soberana 2.0** (NNUE + busca estilo Stockfish, CPU) rodando como processo
separado via UCI.

## O que dá para fazer

- Jogar **manual dos dois lados** e ativar a engine quando quiser
  (contra brancas/pretas, engine × engine, ou só análise com sugestões).
- Importar partida/posição em: **PDN/PGN** (vários jogos, comentários,
  variantes), **FEN** algébrica/numérica (sistemas 1=b8 e 1=a1, com
  detecção automática), FEN com barras, forma curta, string Hub, lances em
  texto algébrico ou numérico, **JSON**, **CSV/TSV**, HTML/XML com PDN/FEN
  embutidos, arquivo (arrastar e soltar) e **URL** — inclusive link de
  partida do Lidraughts.
- Exportar PDN/FEN/JSON, link compartilhável, montar posição no editor,
  navegar no histórico, avaliação e linhas da engine (MultiPV).

## Rodar local

Requer Python 3.10+ e o binário da Soberana compilado:

```bash
git clone https://github.com/JefteHub/soberana.git ../soberana
make -C ../soberana/src -j4
python3 server.py            # http://localhost:8765
```

Variáveis: `PORT`, `HOST`, `ENGINE_PATH`, `ENGINE_THREADS`,
`MAX_MOVETIME_MS`, `ENGINE_CONCURRENCY` e `ACCESS_TOKEN` (se definido,
exige `?token=...` — útil para deixar uma instância pública só para você).

## Deploy

### Google Cloud Run

```bash
gcloud run deploy damas-brasileiras \
  --source . \
  --region southamerica-east1 \
  --allow-unauthenticated \
  --cpu 2 --memory 1Gi --concurrency 10 --timeout 60
```

O `Dockerfile` compila a engine de um commit fixo e o servidor lê a porta
da variável `PORT` que o Cloud Run injeta.

### Modal

```bash
pip install modal
modal setup
modal deploy modal_app.py
```

## Licenças

- O código deste site é MIT (ver `LICENSE`).
- A engine **Soberana** é GPL-3.0 e roda como processo separado, conversando
  por UCI via pipe. O código-fonte dela acompanha a imagem Docker em
  `/usr/src/soberana` e está em https://github.com/JefteHub/soberana.
  Se você modificar a engine e distribuir o resultado, as obrigações da
  GPL-3.0 valem para a engine modificada.

## Testes

```bash
node tests/test_imports.mjs
```
