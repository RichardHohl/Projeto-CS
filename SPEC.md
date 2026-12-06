# SPEC — CS2 Demo Analyzer

Última atualização: fase 4A (parser otimizado, novas stats, progresso do job).

## Visão geral

Plataforma web de análise de demos de CS2. O usuário envia uma demo pela web,
a API grava num arquivo temporário local (nunca no Supabase Storage — plano
grátis limita a 50 MB), um worker Node parseia e salva só as estatísticas
compactas no PostgreSQL, e o frontend exibe. A demo original é **apagada**
pelo worker ao final (sucesso ou falha).

Concorrentes de referência: Skybox, Scope.gg, Leetify.

## Stack (decidido — não trocar sem discutir)

| Camada    | Tecnologia                          |
|-----------|-------------------------------------|
| Linguagem | TypeScript em tudo                  |
| Parser    | `@laihoe/demoparser2` (npm, Rust)   |
| Backend   | Node.js                             |
| Banco     | Supabase PostgreSQL (plano grátis)  |
| Auth      | Supabase Auth (e-mail/senha)       |
| API       | Node + Express (`src/server`)      |
| Worker    | Node (`src/worker`)                |
| Frontend  | React + Vite (`web/`)              |
| Testes    | Vitest                             |

## Arquitetura

```
web (React) ──upload .dem──> API Express ──stream──> uploads/<jobId>.dem
                                 │                        │
                                 v                        v
                            jobs (pending)  <── poll ──  worker Node
                                 │                        │ parseDemo +
                                 v                        v computeMatchStats
                          matches + stats  <── saveMatch ─┘
                                 │
                                 v
                          Supabase Postgres (RLS por usuário)
                          + apaga uploads/<jobId>.dem
```

- `src/parser/demo.ts` — única camada que fala com o demoparser2. Retorna
  `ParsedDemo` com eventos normalizados.
- `src/stats/compute.ts` — `computeMatchStats(demo)` é uma função pura:
  dados brutos → estatísticas. Facilita testes sem re-parsear a demo.
- `src/cli/` — `inspect` (fase 1) e `analyze` (fase 2, com `--save`).
- `src/server/` — API Express: `POST /api/upload` recebe o `.dem` via
  multipart, valida extensão/tamanho/magic bytes, limita jobs simultâneos
  por usuário e cria a row em `jobs`. Autenticação via JWT do Supabase.
- `src/worker/` — `processJob()`: marca `processing`, roda
  `parseDemo` + `computeMatchStats` + `saveMatch`, atualiza o job para
  `done`/`failed` e **sempre apaga o arquivo temporário**.
- `src/db/client.ts` — cliente Supabase service-role (só servidor).
- `web/` — React + Vite: login/cadastro, upload com polling de status,
  lista de partidas, scoreboard, rounds+kills e página do jogador.
- RLS (`20261208000000_phase3_users_jobs_rls.sql`): `matches.user_id` liga
  cada partida ao dono; tabelas filhas (match_players, rounds, kills,
  damage_events) só são acessíveis via o match pai; `jobs` é por usuário;
  `players` é catálogo compartilhado (leitura para todos, escrita só
  service-role).

### Por que demoparser2

Parsear demo CS2 do zero é extremamente complexo (protobuf, compressão,
network state). O `demoparser2` é mantido ativamente, escrito em Rust
(veloz) e expõe bindings Node. A API é "query-style": você pede eventos
(`player_death`, `player_hurt`, `round_start`, `round_end`) e props de
tick (`X`, `Y`, `is_alive`, `team_num`, `mvps`).

### Eventos usados

| Evento / prop        | Para quê                                        |
|----------------------|-------------------------------------------------|
| `parseHeader`        | nome do mapa, servidor                          |
| `parsePlayerInfo`    | steamid, nome, time inicial                      |
| `player_death`       | kills (atacante, vítima, arma, headshot, tick, posição) |
| `player_hurt`        | dano (ADR)                                       |
| `round_start/end`    | limites dos rounds                               |
| `parseTicks`         | `is_alive`/`team_num`/`mvps` no fim de cada round (placar e clutches) |
| `parseGrenades`      | granadas por jogador (deduplicado por entity_id)  |

## Decisões e aproximações (importante!)

1. **Numeração de rounds por tick, não por campos do evento** — VALIDADO
   EM 2 DEMOS REAIS. Os campos `round` e `total_rounds_played` dos eventos
   `round_start`/`round_end`/`player_death`/`player_hurt` têm significados
   inconsistentes entre versões do jogo (0-indexed vs 1-indexed, às vezes
   divergem entre si). Solução: eventos `round_end` com `winner != null`
   são ordenados por tick e numerados 1..N; kills/danos recebem o round
   pela posição do tick entre os `round_start`. Robusto.

2. **Vencedor do round**: `round_end.winner` ('T'/'CT') + `reason`
   (`bomb_defused`, `t_killed`...) — confirmado correto em demos reais.
   Fallback: `is_alive` amostrado no tick de fim do round.

3. **Placar por TIME, não por lado** — os times trocam de lado no halftime
   E no overtime (confirmado via `team_num` nos ticks). `scoreT`/`scoreCT`
   = vitórias do time que começou em T / em CT. `rounds.winner` guarda o
   lado; `rounds.winner_team` ('A'/'B') identifica o time.

4. **Opening duel**: primeiro kill inimigo do round (TK ignorados quando os
   times são conhecidos). **Validado**: bateu EXATO com HLTV Op.K-D nos
   10 jogadores da demo NiP x Vitality (Dust2).

5. **Clutch**: vitória de round com exatamente 1 jogador do lado vencedor
   vivo no fim do round. Proxy simples — não distingue 1vX de 1v1.

6. **K/D**: mortes incluem world kills e suicídios; kills exigem atacante
   válido e diferente da vítima. Teamkills contam como kill do atacante
   (flag `is_teamkill`). **Validado**: K/D EXATO com HLTV nos 10 jogadores
   de 2 demos diferentes.

7. **ADR com dano efetivo (anti-overkill)** — CRÍTICO, validado. O campo
   `dmg_health` do `player_hurt` inclui overkill (AWP headshot reporta
   ~400+ mesmo com a vítima tendo 100 HP). O HLTV conta só o dano que
   removeu HP de verdade. Implementação: rastreamos o HP da vítima por
   round (começa em 100, só diminui — sem heal em CS2) e limitamos cada
   evento a `min(dmg_health, hp_antes)`. Resultado: ADR dentro de ~1% do
   HLTV em todos os jogadores. Friendly fire é excluído via
   `attacker_team_num`/`user_team_num`.

8. **Granadas**: `parseGrenades` retorna 1 linha por tick por entidade —
   milhões de linhas numa demo grande. Cada granada jogada gera DOIS
   tipos de entidade no parser (projétil `*Projectile` + efeito como
   nuvem de smoke/fogo), com entity ids diferentes. Contamos apenas
   entidades `*Projectile` (mais `CDecoyGrenade`, que não tem variante
   projétil) deduplicadas por `steamid + grenade_entity_id` (o id só é
   único por jogador, e o campo real é `grenade_entity_id`, não
   `entity_id` como na doc antiga). Contagem aproximada — matching
   projétil↔efeito por tick+posição pode refinar depois. Posições das
   trajetórias ficam disponíveis para uso futuro (replay).

9. **Demo original**: processada localmente/worker e descartada. Nada de
   `.dem` no Supabase Storage (limite de 50 MB do plano grátis).

10. **Performance** — OTIMIZADO NA FASE 4A. Medido na demo de 440 MB
    (FURIA x NAVI, Ancient):

    | Versão | Tempo de parse | Pico de memória |
    |---|---|---|
    | Antes (7 passagens) | ~17.9 s | ~8.8 GB |
    | Depois | **~0.6 s** | **~0.6 GB** |

    Mudanças:
    - Os 4 `parseEvent` + `parseGrenades` viraram UMA chamada `parseEvents`
      com 5 eventos (`player_death`, `player_hurt`, `round_start`,
      `round_end`, `grenade_thrown`).
    - Granadas agora vêm do evento de jogo `grenade_thrown` (1 linha por
      throw, com tipo da arma) em vez de `parseGrenades`, que materializava
      ~3.2 M linhas de trajetória por tick por entidade. Bônus: contagem
      mais exata e tipo de granada real.
    - `parseTicks` continua separado (só ~30 ticks amostrados, barato).
    - Trade-off: perdemos as trajetórias de granadas em memória — se o
      replay 2D precisar delas, será uma passada extra só na hora do replay.

11. **Assists** — crédito NATIVO do jogo: `player_death` traz
    `assister_steamid`/`assister_team_num`/`assistedflash`. Só contamos
    assists de INIMIGO (assister de time diferente da vítima) — mesmo
    filtro do ADR. Flash assists = assists com `assistedflash`.
    INVESTIGADO na validação Dust2: testamos assists por dano causado
    (qualquer dano / ≥40 HP / janelas de 10-35s antes da morte / união
    com crédito nativo) — nenhuma variante chegou perto do HLTV
    (melhor erro L1 = 14). O HLTV não publica a definição exata; o
    crédito nativo foi o mais próximo (erro L1 = 10, total 57 vs 65).
    Detalhe: o HLTV migrou para **Rating 3.0** em 2025 — os valores de
    assist/rating exibidos hoje seguem regras novas (ex.: "40 damage
    for all purposes"), o que explica parte da divergência.

12. **KAST** — % de rounds com Kill (inimigo, sem TK), Assist, Sobrevivência
    (vivo no fim do round) ou Morte Trocada. Trade: um teammate do morto
    mata o assassino dentro de 5s (320 ticks) após a morte.

    EXPERIMENTO (validação Dust2 vs HLTV, erro L1 total em pontos %):

    | Variante | Erro L1 |
    |---|---|
    | 5s trade + survive sempre conta (atual) | **26.3** ← adotada |
    | survive só conta se o time venceu | 36.9 |
    | trade 3s (janela awpy) | 26.3 (empate; adamb fica exato mas ropz/xK pioram) |
    | survive-só-vitória + trade 3s | 36.8 |

    As hipóteses (a) survive-em-round-perdido e (b) janela de 3s NÃO
    melhoraram no Dust2 — mantida a implementação original. Na demo Nuke
    as variantes divergem até ~17pp em alguns jogadores, então a
    definição exata do HLTV segue incerta; documentado como limitação.

13. **Rating** — "Rating 2.0 (aproximação)": a fórmula oficial do HLTV é
    CONFIDENCIAL — e o HLTV migrou para **Rating 3.0** (out/2025), que usa
    sub-ratings incluindo Round Swing (win-probability por kill) —
    impossível de reproduzir sem os modelos de dados deles. Mantemos a
    fórmula reverse-engineered do 2.0 como métrica própria de performance:
    usar para ranquear dentro da partida, não para bater valor-a-valor
    com o site.

        impact  = 2.13*KPR + 0.42*APR - 0.41
        rating  = 0.0073*KAST% + 0.3591*KPR - 0.5329*DPR
                + 0.2372*impact + 0.0032*ADR + 0.1587

    KPR/DPR/APR = kills/deaths/assists por round; KAST em %; resultado
    arredondado, mínimo 0. Esperar diferenças de ~0.05-0.15 vs HLTV por
    diferenças de definição de KAST/trade.

14. **Multikills** — kills por round por jogador: exatamente 2/3/4 ou
    5+ (ace). Teamkills contam (são kills do atacante).

15. **Clutch perdido** — APROXIMAÇÃO: o ÚLTIMO death do time perdedor no
    round, desde que o time perdedor tenha 0 sobreviventes no fim do
    round (logo o morto era o último vivo). Não amostramos vivo/morto no
    meio do round — um jogador pode ter morrido "sozinho" sem ser clutch
    real em casos raros (ex.: morreu depois do round decidido).

16. **Dano de utilidade** — dano efetivo (com cap de HP, igual ADR) feito
    com granadas (he/flash/molotov/incendiary/decoy/smoke), só inimigos.

## Schema do banco

`20261206000000_init.sql` + `20261207000000_add_winner_team.sql` +
`20261208000000_phase3_users_jobs_rls.sql` +
`20261209000000_phase4a_stats_progress.sql`:

- **matches** — 1 linha por demo processada: `user_id` (dono, auth.users),
  mapa, servidor, placar por time, nº rounds.
- **jobs** — fila de processamento: `user_id`, `filename`, `status`
  (pending/processing/done/failed), `error`, `match_id`, `progress` (0-100)
  e `stage` (etapa atual em pt-BR).
- **players** — catálogo compartilhado por `steamid64` (leitura p/ todos).
- **match_players** — estatísticas por jogador naquela partida: K/D, ADR,
  HS%, opening duels, K/R, clutches W/L, granadas, assists, flash assists,
  KAST, rating, multikills (2k/3k/4k/ace), dano de utilidade, MVPs, side.
- **rounds** — 1 linha por round: vencedor (lado T/CT + time A/B), tick
  final, placar parcial.
- **kills** — 1 linha por morte: atacante/vítima (steamid+nome), arma,
  headshot, teamkill/worldkill, posições XYZ, flags (noscope, thrusmoke,
  penetração, revenge, dominated).
- **damage_events** — 1 linha por `player_hurt`: dano, hitgroup, arma.

RLS: cada usuário só lê/escreve as próprias partidas e jobs; tabelas filhas
herdam o isolamento via `EXISTS` no match pai.

## Validação contra HLTV ( demos reais )

### NiP x Vitality — Dust2 (PGL Major, 05/dez/2026) — 19 rounds, Vitality 13-6

| Stat | Resultado |
|---|---|
| Placar | ✅ Vitality 13 - 6 NiP (exato) |
| K/D (10 jogadores) | ✅ EXATO em todos (Krimbo 19/17, ZywOo 17/9, etc.) |
| ADR | ✅ ~1% de diferença (Krimbo 111.4 vs 110.8 HLTV) |
| HS% | ✅ Exato (derivado de K hs / K) |
| Opening duels | ✅ EXATO com HLTV Op.K-D nos 10 jogadores |
| KAST | ✅ 7/10 exatos; 3 com diferença de 1-2 rounds (sjuush -10pp, stavn +10.5pp, adamb +5.3pp) — provável diferença na definição de trade/survive |
| Assists | ~ crédito nativo do jogo; HLTV conta mais (ZywOo 6 vs 11, apEX 8 vs 10) — HLTV parece usar dano causado, definição exata não é pública |
| Flash assists | ~ nativo `assistedflash` (ZywOo 1 vs 6 HLTV) |
| Rating | ~ nossa fórmula é Rating **2.0** approx.; HLTV hoje exibe **Rating 3.0** (fórmula diferente) — comparar tendencias, não valores |
| Multikills/clutch/util | sem referência HLTV ainda |

### FURIA x NAVI — Ancient (IEM Beijing, 03/nov/2026) — 28 rounds com OT

- Placar por time confirmado: FURIA 12 - 16 NAVI (incl. OT 0-4).
- b1t 23 kills = HLTV/subtick.

Observação: a primeira comparação usou stats do PGL (outro jogo) —
sempre confirmar que a página do HLTV é da MESMA partida (placar/data).

## O que falta (próximos passos)

1. **Validação HLTV das novas stats** — comparar KAST, assists, rating e
   multikills com o HLTV nas demos de /fixtures (referência a pedir ao
   usuário). Clutch perdido é aproximação (ver decisão 15).
2. **Stats restantes** — first kills, trades (kill após morte de teammate),
   damage por zona do mapa, nade utility detalhada (smoke no plant etc.).
3. **Reprocessar partidas antigas** — o schema mudou; partidas salvas antes
   da 4A não têm as colunas novas. Como a demo é apagada após o upload, o
   caminho é re-enviar a demo (ou guardar cópia local e usar
   `npm run analyze -- <demo> --save`, que cria uma nova partida).
4. **Deploy** — hoje tudo roda local (`npm run dev`); worker e uploads/
   precisam de hospedagem.
5. **Replay 2D** — ticks de posição (`parseTicks` com X/Y/Z) + render no
   mapa (radar-style, igual Scope). Nota: `kills` já guarda X/Y/Z dos
   dois lados; trajetórias de granada não são mais parseadas (ver
   decisão 10) — o replay pode re-parsear se precisar.
6. **FACEIT** — integração para baixar demos automaticamente.
7. **Google OAuth** — login social (Supabase Auth, configuração no painel).

## Como testar

```bash
npm test            # unitários (sempre) + integração (se houver .dem em fixtures/)
npm run typecheck   # TypeScript strict
```

## Fase 4B — Replay 2D (posição + radar)

### Extração de posições

- `src/parser/positions.ts` amostra posições via `parseTicks` a cada
  ~4 amostras/segundo (1 a cada 16 ticks @64tick/s) por round, guardando
  tick, steamid, X, Y, **Z** (altitude — escolhe o nível do radar em mapas
  com 2 andares), HP, vivo e lado (T/CT).
- `demo.ts` também extrai eventos de bomba (`bomb_planted`, `bomb_defused`,
  `bomb_exploded`, `bomb_dropped`, `bomb_pickup`) num array `bombEvents`
  com tick e site.
- Armazenamento: coluna `rounds.positions` JSONB com amostras **compactas**
  `[tick, steamid, x, y, z, hp, alive, team]` + colunas de ticks de bomba por
  round (`bomb_planted_tick`, `bomb_defused_tick`, `bomb_exploded_tick`).
  Herda o RLS existente (rounds já é isolado por usuário via match).
- **Tamanho medido**: Dust2 (19 rounds) ~5.7 MB JSON; Ancient (28 rounds)
  ~144k amostras. Dentro do esperado para "poucos MB" por partida.
- **Tempo de parse com posições** (demo Ancient 440 MB): ~1.6–1.9 s
  (antes da 4B: ~0.6 s; original pré-4A: ~18 s / 8.8 GB).

### Frontend

- Rota `/matches/:id/replay` — canvas 1024×1024, seletor de round,
  play/pause, velocidades 0.5/1/2/4x, slider com marcadores de kills
  (vermelho) e bomba (amarelo plant / verde defuse), feed de kills,
  jogadores como pontos coloridos (T amarelo, CT azul) com nome; mortos
  viram X e somem após ~4 s. Interpolação linear entre amostras.
- Registro de mapas em `web/src/maps/index.ts`. Transformação
  mundo→pixel idêntica à do awpy/HLTV:
  `px = (x - pos_x)/scale`, `py = (pos_y - y)/scale` em espaço 1024×1024,
  onde `pos_x/pos_y/scale` vêm do `resource/overviews/<mapa>.txt` do jogo
  (valores de `awpy-data/map_data.json`, ClientVersion 2000951).
  Validado: spawns de T/CT caem nos quadrantes corretos do radar de Dust2.
- **Radares**: PNGs 1024×1024 de `github.com/pnxenopoulos/awpy-data`
  (release `images.zip` → `radars/`) — pipeline que extrai os assets do
  CS2 e já aplica rotate/zoom do overview. **Não commitados** (assets da
  Valve); baixar para `web/public/maps/` (gitignored). Alternativa:
  extrair do próprio CS2 com ValveResourceFormat (S2V).
- **Mapas com 2 níveis** (Nuke): `imageLower` + `levelSplitZ`; o nível
  exibido é o majoritário por round (aproximação — jogadores em níveis
  diferentes aparecem no mesmo radar).

- `src/parser/nades.ts` extrai **trajetórias de granadas** via
  `parseGrenades(path, undefined, false)` — o terceiro argumento `false`
  mantém só projéteis (sem nuvens de smoke/molotov que persistem):
  ~220k linhas / <1 s / ~0.7 GB RSS na demo de 290 MB. Com o default
  (`true`) seriam ~2M linhas / ~5 GB. Amostragem a cada 8 ticks por
  entidade, agrupada por round via janelas de `round_start`.
- Armazenamento do replay (Fase 5, Storage): o arquivo
  `{v:1, rounds:{n: CompactSample[]}, nades:{n: [throwTick, steamid, kind,
  [[t,x,y],...]]}}` gzipped (~1.3 MB na Dust2; as trajetórias somam só
  ~30 KB). `kind` ∈ smoke/flash/he/fire/decoy/other com cores próprias
  no canvas; o projétil em voo é desenhado como ponto animado ao longo da
  polilinha.

### Limitações conhecidas

- Partidas salvas antes da 4B/5-nades não têm `positions`/`nades` —
  precisam re-upload (avisado na UI do replay).
- Morte detectada pela amostra `is_alive=false` (~0.25 s de latência na
  animação do X).
- Validação visual fina dos radares pendente (spawns conferem; kills
  ainda não foram conferidos um a um no mapa).

## Fase 5 — Produção/beta fechado (Passo 0: replay no Storage)

### Medição (3 demos de fixtures)

| Demo | JSON positions | gzip -9 | brotli-11 |
|---|---|---|---|
| Dust2 (19r) | 7.49 MB | 1.26 MB | 0.95 MB |
| Ancient (28r) | 11.78 MB | 1.81 MB | 1.30 MB |
| Nuke (18r) | 6.54 MB | 0.95 MB | 0.69 MB |

Escolhido **gzip** (~1-1.8 MB/partida): `DecompressionStream('gzip')` é
nativo no browser; brotli não tem suporte garantido no frontend. Delta/
binary encoding não compensa a complexidade para ~1 MB.

### Arquitetura nova

- `src/replay/store.ts`: `buildReplayPayload` -> `{v:1, rounds:{n:
  CompactSample[]}}` -> gzip -> upload em bucket privado `replays` no
  caminho `<user_id>/<match_id>.json.gz`. Bucket criado lazy pela
  service role; policies RLS dão SELECT/DELETE só ao dono (migration
  `20261211000000_phase5_replay_storage.sql`).
- `saveMatch`: sobe o arquivo, grava `matches.replay_path`, e insere
  `rounds.positions = NULL` (coluna mantida p/ partidas antigas — o
  replay faz fallback para ela quando `replay_path` é nulo).
- Replay.tsx: baixa o arquivo uma vez (signed URL 10min), descomprime
  no browser e fatia por round em memória. Fallback legado mantido.
- Delete de partida remove o objeto do Storage antes do cascade.
- Falha no upload do replay **falha o job** (match sem replay não é o
  esperado; erro fica claro no job).

### Capacidade estimada (plano gratuito)

- **Storage 1 GB** / ~1.3 MB por replay ≈ **~700 partidas** (binding).
- **DB 500 MB** sem positions: stats+metadata ~0.3-1 MB/partida
  ≈ 500-1500 partidas — Storage é o limite primeiro.
- **Egress 5 GB/mês** (org, DB+Storage): ~1.3 MB por replay aberto ≈
  ~3800 visualizações/mês — folga total para beta.
- Limites confirmados na doc oficial (billing org-based): 500 MB DB,
  1 GB Storage, 5 GB egress, 50k MAU, **máx. 2 projetos ativos**,
  pausa após 1 semana sem atividade, sem backups no free.
- **Auth e-mail padrão: 2 e-mails/hora e só para e-mails da equipe do
  projeto** — insuficiente para cadastro de usuários do beta. Opções:
  SMTP externo gratuito (Brevo 300/dia etc.) ou admin criar usuários
  manualmente. Decisão pendente do usuário.
