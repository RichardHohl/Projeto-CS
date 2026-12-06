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

1. **Vencedor do round**: o evento `round_end` expõe `winner` ('T'/'CT'),
   `reason` (ex: `bomb_defused`, `t_killed`) e `total_rounds_played` —
   confirmado na demo real FURIA x NAVI (de_ancient). Usamos esse campo
   quando presente; como fallback, inferimos por `is_alive` no tick de fim
   do round (quem tem jogadores vivos vence).

2. **Placar**: conta vitórias inferidas por round (não usa `team_rounds_total`,
   que tem formato ambíguo no parser).

3. **Opening duel**: primeiro kill inimigo do round (TK/timekills ignorados
   quando os times são conhecidos). Mais simples que a definição do Leetify
   (que considera quem estava vivo no freeze), mas é um MVP.

4. **Clutch**: vitória de round em que exatamente 1 jogador do time vencedor
   está vivo no fim do round. Subconta clutches ganhos "no meio" do round em
   que o jogadorclutch morreu antes do round acabar? Não — se o time venceu e
   só 1 estava vivo no fim, conta. Não conta clutches perdidos (1vX que falhou).

5. **ADR**: soma de `dmg_health` de `player_hurt` / total de rounds jogados.
   `roundsPlayed` = total de rounds da partida para todos (simplificação;
   não trata substitutes que entraram no meio).

6. **K/D**: mortes incluem world kills e suicídios; kills exigem atacante
   válido e diferente da vítima. Teamkills contam como kill do atacante
   (flag `is_teamkill` na tabela `kills`).

7. **Granadas**: `parseGrenades` retorna 1 linha por tick por entidade —
   milhões de linhas numa demo grande. Cada granada jogada gera DOIS
   tipos de entidade no parser (projétil `*Projectile` + efeito como
   nuvem de smoke/fogo), com entity ids diferentes. Contamos apenas
   entidades `*Projectile` (mais `CDecoyGrenade`, que não tem variante
   projétil) deduplicadas por `steamid + grenade_entity_id` (o id só é
   único por jogador, e o campo real é `grenade_entity_id`, não
   `entity_id` como na doc antiga). Contagem aproximada — matching
   projétil↔efeito por tick+posição pode refinar depois. Posições das
   trajetórias ficam disponíveis para uso futuro (replay).

8. **Demo original**: processada localmente/worker e descartada. Nada de
   `.dem` no Supabase Storage (limite de 50 MB do plano grátis).

9. **Performance**: cada chamada `parseEvent`/`parseGrenades`/`parseTicks`
   relê o arquivo. Para o MVP (1 demo por vez) é aceitável; um worker futuro
   pode combinar chamadas com `parseEvents`.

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

## O que falta (próximos passos)

1. **Validação com demo real** — rodar `npm run inspect`/`analyze` na demo de
   `fixtures/`, comparar K/D, ADR, HS% com HLTV/Leetify e listar diferenças.
   Possíveis ajustes: definição de opening duel, vencedores de round,
   granadas (he/grenade por tipo), side por round (halftime).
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
