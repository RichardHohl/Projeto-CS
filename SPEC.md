# SPEC — CS2 Demo Analyzer

Última atualização: fase 1+2 (CLI + estatísticas básicas).

## Visão geral

Plataforma web de análise de demos de CS2. O usuário envia uma demo, um worker
Node extrai só o necessário (estatísticas compactas), o resultado vai para o
PostgreSQL e o frontend exibe. A demo original **nunca** é armazenada
definitivamente — o plano grátis do Supabase limita uploads a 50 MB.

Concorrentes de referência: Skybox, Scope.gg, Leetify.

## Stack (decidido — não trocar sem discutir)

| Camada    | Tecnologia                          |
|-----------|-------------------------------------|
| Linguagem | TypeScript em tudo                  |
| Parser    | `@laihoe/demoparser2` (npm, Rust)   |
| Backend   | Node.js                             |
| Banco     | Supabase PostgreSQL (plano grátis)  |
| Auth      | Supabase Auth (futuro)              |
| Frontend  | React + Vite (pasta `web/`, futuro) |
| Testes    | Vitest                              |

## Arquitetura

```
.d dem ──> parser (demoparser2) ──> ParsedDemo (dados brutos em memória)
                                      │
                                      v
                              computeMatchStats()  <- funções puras, testáveis
                                      │
                                      v
                            MatchAnalysis (estatísticas)
                                      │
                                      v
                            Supabase (matches, players,
                            match_players, rounds, kills,
                            damage_events)
```

- `src/parser/demo.ts` — única camada que fala com o demoparser2. Retorna
  `ParsedDemo` com eventos normalizados.
- `src/stats/compute.ts` — `computeMatchStats(demo)` é uma função pura:
  dados brutos → estatísticas. Facilita testes sem re-parsear a demo.
- `src/cli/` — `inspect` (fase 1) e `analyze` (fase 2, com `--save`).
- `src/db/save.ts` — upsert no Supabase via service role key (só servidor).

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

10. **Performance**: cada chamada `parseEvent`/`parseGrenades`/`parseTicks`
    relê o arquivo (~6 scans por demo). Para o MVP aceitável; um worker
    futuro pode combinar chamadas com `parseEvents`.

## Schema do banco (supabase/migrations/20261206000000_init.sql)

- **matches** — 1 linha por demo processada: mapa, servidor, placar, nº rounds.
- **players** — jogadores conhecidos por `steamid64` (chave). Futuro: ligar
  a `auth.users` quando login existir.
- **match_players** — estatísticas por jogador naquela partida (K/D, ADR,
  HS%, opening duels, K/R, clutches, granadas, MVPs, side inicial).
- **rounds** — 1 linha por round: vencedor (T/CT), tick final, placar parcial.
- **kills** — 1 linha por morte: atacante/vítima (steamid+nome), arma,
  headshot, teamkill/worldkill, posições XYZ dos dois, flags
  (noscope, thrusmoke, penetração, revenge, dominated).
- **damage_events** — 1 linha por `player_hurt`: dano, hitgroup, arma.
  Base para ADR e futuros gráficos de dano.

## Validação contra HLTV ( demos reais )

### NiP x Vitality — Dust2 (PGL Major, 05/dez/2026) — 19 rounds, Vitality 13-6

| Stat | Resultado |
|---|---|
| Placar | ✅ Vitality 13 - 6 NiP (exato) |
| K/D (10 jogadores) | ✅ EXATO em todos (Krimbo 19/17, ZywOo 17/9, etc.) |
| ADR | ✅ ~1% de diferença (Krimbo 111.4 vs 110.8 HLTV) |
| HS% | ✅ Exato (derivado de K hs / K) |
| Opening duels | ✅ EXATO com HLTV Op.K-D nos 10 jogadores |
| Clutches | ~ proxy simples (1vsX do HLTV é mais preciso) |

### FURIA x NAVI — Ancient (IEM Beijing, 03/nov/2026) — 28 rounds com OT

- Placar por time confirmado: FURIA 12 - 16 NAVI (incl. OT 0-4).
- b1t 23 kills = HLTV/subtick.

Observação: a primeira comparação usou stats do PGL (outro jogo) —
sempre confirmar que a página do HLTV é da MESMA partida (placar/data).

## O que falta (próximos passos)

1. **Validação adicional** — rodar analyze na demo m2-nuke e em mais
   partidas; refinar clutch (1vX real) e adicionar KAST, assists,
   first kills, rating, nades por tipo.
2. **Upload web** — endpoint que recebe `.dem`, salva temporariamente,
   enfileira job. Demo apagada após processamento.
3. **Worker** — fila (Supabase Edge Functions ou processo Node separado)
   que roda `parseDemo` + `saveMatch`.
4. **Login** — Supabase Auth; `players.steamid64` passa a se ligar ao usuário.
5. **Frontend** — página de partida: scoreboard, rounds, kills, gráficos.
6. **Replay 2D** — ticks de posição (`parseTicks` com X/Y/Z) + render no mapa
   (radar-style, igual Scope).
7. **FACEIT** — integração para baixar demos automaticamente.
8. **Mais stats** — utility, trades, damage por zona do mapa, first kills,
   clutch attempts (1vX), nade utility (dano/smoke plant).

## Como testar

```bash
npm test            # unitários (sempre) + integração (se houver .dem em fixtures/)
npm run typecheck   # TypeScript strict
```
