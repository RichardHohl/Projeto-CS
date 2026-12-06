#!/usr/bin/env bash
# Build the portable Windows package into dist-portable/cs2-analyzer-portable.zip
# Requires: web build deps installed, esbuild (root node_modules), network
# for the Node.js Windows binary (cached in /tmp after first run).
set -euo pipefail
cd "$(dirname "$0")/.."

PKG=dist-portable/cs2-analyzer
APP=$PKG/app
NODE_VER=v20.18.1

echo "== web build =="
npm --prefix web run build

echo "== backend bundle =="
mkdir -p "$APP"
npx esbuild src/portable.ts --bundle --platform=node --target=node20 \
  --format=cjs --external:@laihoe/demoparser2 --outfile="$APP/server.cjs"

echo "== demoparser2 native binaries =="
mkdir -p "$APP/node_modules/@laihoe/demoparser2"
cp node_modules/@laihoe/demoparser2/index.js "$APP/node_modules/@laihoe/demoparser2/"
cp -r node_modules/@laihoe/demoparser2/wasm "$APP/node_modules/@laihoe/demoparser2/" 2>/dev/null || true
cp node_modules/@laihoe/demoparser2-linux-x64-gnu/demoparser2.linux-x64-gnu.node \
   "$APP/node_modules/@laihoe/demoparser2/" 2>/dev/null || true

WINPKG=/tmp/demoparser2-win32.tgz
if [ ! -f "$WINPKG" ]; then
  cd /tmp && npm pack "@laihoe/demoparser2-win32-x64-msvc@0.42.3" >/dev/null && mv *.tgz "$WINPKG" && tar xzf "$WINPKG" -C /tmp
fi
cp /tmp/package/demoparser2.win32-x64-msvc.node \
   "$OLDPWD/$APP/node_modules/@laihoe/demoparser2/"
cd "$OLDPWD"

echo "== frontend =="
rm -rf "$APP/web"
mkdir -p "$APP/web"
cp -r web/dist "$APP/web/dist"

echo "== env + dirs =="
cp .env "$APP/.env"
mkdir -p "$APP/uploads"

echo "== node.exe (windows) =="
if [ ! -f "$PKG/node.exe" ]; then
  curl -sL -o /tmp/node-win.zip "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-win-x64.zip"
  unzip -o -j /tmp/node-win.zip "node-$NODE_VER-win-x64/node.exe" -d /tmp/nodewin >/dev/null
  cp /tmp/nodewin/node.exe "$PKG/node.exe"
fi

cat > "$PKG/start.bat" <<'BAT'
@echo off
cd /d "%~dp0app"
title CS2 Demo Analyzer
echo ============================================
echo   CS2 Demo Analyzer
echo   NAO FECHE ESTA JANELA enquanto usa o app.
echo ============================================
echo.
echo Iniciando servidor...
rem Abre o navegador apos o servidor iniciar
start "" /min cmd /c "timeout /t 3 >nul & start http://localhost:8787"
..\node.exe server.cjs
echo.
echo O servidor foi encerrado.
pause
BAT

if [ ! -f "$PKG/LEIA-ME.txt" ]; then
cat > "$PKG/LEIA-ME.txt" <<'TXT'
CS2 DEMO ANALYZER - Versao portatil (Windows)
=============================================

COMO USAR
---------
1. Extraia esta pasta inteira para um local qualquer
   (ex.: Documentos\CS2Analyzer). Nao precisa instalar nada.
2. De duplo clique em start.bat
3. O navegador abre sozinho em http://localhost:8787
4. Cadastre-se / faca login e envie sua demo .dem

IMPORTANTE
----------
- Mantenha a janela preta (console) ABERTA enquanto usa o app.
  Fechar a janela desliga o servidor.
- O processamento acontece no SEU computador - pode deixar a
  janela minimizada.
- Os dados ficam salvos na nuvem (Supabase): voce pode fechar o app
  e abrir de novo depois, suas partidas continuam la.
- Para desligar: feche a janela do console ou Ctrl+C nela.

PROBLEMAS?
---------
- "Porta ja em uso": outro programa usa a porta 8787. Me avise.
- Demo nao processa: verifique se ha espaco em disco e memoria livre.
- Qualquer erro: anote a mensagem vermelha do console e me mande.
TXT
fi

rm -f dist-portable/cs2-analyzer-portable.zip
cd dist-portable && zip -qr cs2-analyzer-portable.zip cs2-analyzer
cd ..
echo "== pronto: dist-portable/cs2-analyzer-portable.zip =="
ls -lh dist-portable/cs2-analyzer-portable.zip
