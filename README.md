# CS2 Demo Analyzer

MVP de uma plataforma de análise de demos de CS2 (concorrente de Skybox/Scope.gg/Leetify).
Fase atual: **CLI** — parse de uma demo `.dem` e estatísticas por jogador, com salvamento opcional no Supabase.

## Stack

- **TypeScript** em tudo (Node.js no backend/worker)
- **`@laihoe/demoparser2`** — parser de demos (Rust por baixo, bindings Node)
- **Supabase** — PostgreSQL + Auth (plano grátis)
- **React + Vite** — frontend (estrutura em `web/`, ainda não implementado)
- **Vitest** — testes

## Pré-requisitos

- Node.js 20+ (confira com `node --version`)
- npm (já vem com o Node)
- Uma conta no [Supabase](https://supabase.com) (plano grátis)
- Um arquivo de demo `.dem` de CS2 para testes

## Instalação do zero

```bash
git clone <url-do-repo>
cd "Projeto CS"
npm install
cp .env.example .env
```

Edite o `.env` e preencha:

```
SUPABASE_URL=https://SEU-PROJETO.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua-service-role-key
DEMO_PATH=fixtures/demo.dem
```

Onde achar as chaves: no painel do Supabase → seu projeto → **Project Settings → API**.
- `SUPABASE_URL`: "Project URL"
- `SUPABASE_SERVICE_ROLE_KEY`: "service_role" (NUNCA exponha essa chave no frontend nem commite o `.env`)

## Criar as tabelas no Supabase

1. No painel do Supabase → **SQL Editor** → **New query**
2. Cole o conteúdo de `supabase/migrations/20261206000000_init.sql`
3. Clique em **Run**

Pronto — as tabelas `matches`, `players`, `match_players`, `rounds`, `kills` e `damage_events` serão criadas.
(O schema completo está documentado em `SPEC.md`.)

## Adicionar uma demo de teste

Coloque um arquivo `.dem` dentro da pasta `fixtures/` (ex: `fixtures/minha-demo.dem`).
Demos são ignoradas pelo git (`.gitignore`) — não serão commitadas.

## Uso

```bash
# Fase 1 — inspecionar a demo (mapa, placar, rounds, kills)
npm run inspect -- fixtures/minha-demo.dem

# Fase 2 — estatísticas por jogador
npm run analyze -- fixtures/minha-demo.dem

# Fase 2 + salvar no Supabase
npm run analyze -- fixtures/minha-demo.dem --save

# Testes (os testes de integração ativam quando há .dem em fixtures/)
npm test

# Verificação de tipos
npm run typecheck
```

## Estrutura de pastas

```
src/
  parser/demo.ts    — wrapper do demoparser2 (lê demo -> dados brutos)
  stats/            — cálculo das estatísticas (funções puras, testáveis)
  cli/              — scripts de linha de comando (inspect, analyze)
  db/save.ts        — grava o resultado no Supabase
supabase/migrations/— SQL das tabelas
fixtures/           — demos de teste (não commitadas)
tests/              — testes unitários + integração com a demo
web/                — futuro frontend React+Vite
SPEC.md             — arquitetura, decisões e próximos passos
```

## Status

- [x] Fase 1: CLI de inspeção (mapa, placar, rounds, kills)
- [x] Fase 2: estatísticas por jogador + schema Supabase
- [ ] Upload web de demos
- [ ] Login (Supabase Auth)
- [ ] Worker assíncrono de processamento
- [ ] Replay 2D / mapa tático
- [ ] Integração FACEIT
