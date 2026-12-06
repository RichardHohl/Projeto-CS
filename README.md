# CS2 Demo Analyzer

MVP de uma plataforma de análise de demos de CS2 (concorrente de Skybox/Scope.gg/Leetify).
Fase atual: **web app** — login, upload de demo `.dem`, fila de processamento e visualização das estatísticas. O CLI continua disponível para testes locais.

## Stack

- **TypeScript** em tudo
- **`@laihoe/demoparser2`** — parser de demos (Rust por baixo, bindings Node)
- **Node + Express** — API de upload (`src/server`)
- **Worker Node** — fila de jobs (`src/worker`)
- **Supabase** — PostgreSQL + Auth + RLS (plano grátis)
- **React + Vite** — frontend (`web/`)
- **Vitest** — testes

## Pré-requisitos

- Node.js 20+ (`node --version`)
- npm
- Conta no [Supabase](https://supabase.com) (plano grátis)
- Uma demo `.dem` de CS2 para testes (opcional para o app; necessária para o CLI)

## Instalação do zero

```bash
git clone https://github.com/RichardHohl/Projeto-CS.git
cd Projeto-CS
npm install
cd web && npm install && cd ..
cp .env.example .env
cp web/.env.example web/.env
```

Edite o `.env` (raiz) e preencha:

```
SUPABASE_URL=https://SEU-PROJETO.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua-service-role-key
SUPABASE_ANON_KEY=sua-anon-key
```

E o `web/.env`:

```
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=sua-anon-key
```

Onde achar as chaves: painel do Supabase → projeto → **Project Settings → API**.
- `SUPABASE_URL`: "Project URL"
- `SUPABASE_SERVICE_ROLE_KEY`: "service_role" — **só no `.env` da raiz**, nunca no frontend
- `SUPABASE_ANON_KEY`: "anon" — pode ir no `web/.env` (é pública, protegida por RLS)

## Configurar o Supabase (uma vez)

1. **Tabelas + RLS**: SQL Editor → rode, nesta ordem:
   - `supabase/migrations/20261206000000_init.sql`
   - `supabase/migrations/20261207000000_add_winner_team.sql`
   - `supabase/migrations/20261208000000_phase3_users_jobs_rls.sql`
   - `supabase/migrations/20261209000000_phase4a_stats_progress.sql`
   - `supabase/migrations/20261210000000_phase4b_replay.sql`
2. **Login por e-mail**: Authentication → Sign In / Providers → **Email** habilitado.
   - Para não precisar confirmar e-mail em dev: Authentication → Sign In / Up → desligue "Confirm email".

## Rodar tudo (recomendado)

```bash
npm run dev
```

Sobe 3 processos: API (`:8787`), worker e frontend (`:5173`). Abra http://localhost:5173.

Ou separadamente:

```bash
npm run api       # API de upload
npm run worker    # processa a fila de demos
cd web && npm run dev   # frontend
```

## Fluxo do app

1. Cadastro/login por e-mail e senha.
2. Envie um `.dem` (máx. 300 MB, configurável via `MAX_UPLOAD_MB`). O arquivo vai para `uploads/` (pasta temporária local — **não** vai para o Supabase Storage).
3. A API cria um `job` no Postgres; o worker pega, parseia, calcula stats, salva e **apaga o arquivo**.
4. Acompanhe o status na página inicial; ao concluir, o link "Ver partida" abre o scoreboard.

## CLI (testes e depuração)

```bash
npm run inspect -- fixtures/minha-demo.dem   # mapa, placar, rounds, kills
npm run analyze -- fixtures/minha-demo.dem   # estatísticas por jogador
npm run analyze -- fixtures/minha-demo.dem --save  # grava no Supabase
npm test          # unitários + integração (roda em toda .dem de fixtures/)
npm run typecheck
```

## Estrutura de pastas

```
src/
  parser/demo.ts   — wrapper do demoparser2 (demo -> dados brutos)
  stats/           — cálculo das estatísticas (funções puras, testáveis)
  cli/             — inspect, analyze
  server/          — API Express (upload autenticado)
  worker/          — fila de jobs (parse -> save -> limpa arquivo)
  db/              — cliente Supabase service-role + save.ts
supabase/migrations/ — SQL (tabelas, winner_team, user_id + jobs + RLS)
web/               — frontend React+Vite
fixtures/          — demos de teste (não commitadas)
uploads/           — arquivos temporários (gitignored, limpo pelo worker)
tests/             — unitários + integração + RLS/job lifecycle
SPEC.md            — arquitetura, decisões e próximos passos
```

## Replay 2D — imagens de radar (uma vez)

Os PNGs de radar NAO sao commitados (sao assets do jogo). Baixe de
`github.com/pnxenopoulos/awpy-data` (release mais recente -> `images.zip`,
pasta `radars/`) ou extraia do seu CS2 com
[ValveResourceFormat](https://s2v.app/) e coloque em `web/public/maps/`:

```
web/public/maps/de_dust2.png
de_ancient.png
de_nuke.png
de_nuke_lower.png   (mapas com 2 niveis)
```

Mapas suportados hoje: Dust2, Ancient, Nuke (com nivel inferior).
A calibrada mundo->pixel usa os parametros `pos_x/pos_y/scale` do arquivo
`resource/overviews/<mapa>.txt` do jogo — ja configurados em
`web/src/maps/index.ts` para adicionar um mapa novo basta cadastrar la.

## Status

- [x] Fase 1: CLI de inspeção (mapa, placar, rounds, kills)
- [x] Fase 2: estatísticas por jogador + schema Supabase (validadas vs HLTV)
- [x] Fase 3: login, upload, fila de jobs, RLS, telas de partidas/jogador
- [x] Fase 4A: parser 28x mais rapido, KAST/assists/rating/multikills, progresso do job
- [x] Fase 4B: replay 2D (posicoes ~4Hz, bomba, radar por mapa)
- [ ] Integracao FACEIT / stats avancadas restantes (first kills, trades)

## Versão portátil Windows (beta fechado)

Existe um pacote portátil que roda API+worker+frontend num processo só,
sem instalação: `dist-portable/cs2-analyzer-portable.zip` (gerado por
`scripts/package-portable.sh`). O usuário extrai, dá duplo clique em
`start.bat` e abre http://localhost:8787. Supabase segue na nuvem.

Nota de segurança: o `.env` dentro do pacote contém a service_role key
— trate o zip como material sensível (beta fechado entre pessoas de
confiança). Se vazar, rotacione a chave no painel do Supabase.
