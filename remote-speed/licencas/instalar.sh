#!/bin/bash
# Instala (ou atualiza) o servico de licencas do Remote Speed no servidor.
set -e
DOM=remoto.rninfocell.com.br
ORIG="$(cd "$(dirname "$0")" && pwd)"
BASE=/opt/remote-speed/licencas

echo "[1/4] Copiando o servico..."
sudo mkdir -p $BASE/app $BASE/dados
sudo rm -rf $BASE/app && sudo mkdir -p $BASE/app/painel
for F in servidor.js regras.js painel-api.js agenda-api.js totp.js qr.js smtp.js admin.js chave-publica.pem; do sudo cp "$ORIG/servidor/$F" $BASE/app/; done
sudo cp "$ORIG"/servidor/painel/* $BASE/app/painel/
sudo chown -R root:root $BASE/app && sudo chmod -R a+rX,go-w $BASE/app
sudo chown -R 1000:1000 $BASE/dados && sudo chmod 700 $BASE/dados
sudo chmod 711 $BASE
# o painel do cliente le (somente leitura) quem esta online no banco do painel principal
sudo sh -c 'chgrp 1000 /opt/remote-speed/api /opt/remote-speed/api/*.db && chmod 750 /opt/remote-speed/api && chmod 640 /opt/remote-speed/api/*.db'

echo "[2/4] Iniciando o container (so escuta em 127.0.0.1:21120)..."
sudo docker pull -q node:24-alpine >/dev/null
sudo docker rm -f licencas-remote-speed >/dev/null 2>&1 || true
sudo docker run -d --name licencas-remote-speed --restart unless-stopped --network host \
  --user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges \
  -v $BASE/app:/app:ro -v $BASE/dados:/dados -v /opt/remote-speed/api:/api:ro \
  -e DADOS=/dados -e API_DB=/api/rustdeskapi.db -e PORTA=21120 -e ESCUTA=127.0.0.1 -e TZ=America/Sao_Paulo \
  -e URL_COMPRA=https://rn.rninfocell.com.br/ \
  node:24-alpine node --disable-warning=ExperimentalWarning /app/servidor.js >/dev/null
sleep 3

echo "[3/4] Ligando o endereco https://$DOM/licenca/ no Caddy..."
if ! sudo grep -q 'handle /licenca/\*' /opt/remote-speed/caddy/Caddyfile; then
  sudo python3 - <<'EOF'
p = '/opt/remote-speed/caddy/Caddyfile'
s = open(p).read()
bloco = '\thandle /licenca/* {\n\t\treverse_proxy 127.0.0.1:21120\n\t}\n\thandle {\n\t\treverse_proxy 127.0.0.1:21114'
s = s.replace('\thandle {\n\t\treverse_proxy 127.0.0.1:21114', bloco, 1)
open(p, 'w').write(s)
EOF
fi
# o painel de licencas abre dentro do /_admin/ (mesmo site): permite moldura so do proprio site
sudo python3 -c "p='/opt/remote-speed/caddy/Caddyfile'; s=open(p).read(); open(p,'w').write(s.replace('X-Frame-Options \\\"DENY\\\"','X-Frame-Options \\\"SAMEORIGIN\\\"'))"
sudo docker exec caddy-remote-speed caddy reload --config /etc/caddy/Caddyfile 2>&1 | grep -iv '"level":"info"' || true

echo "[4/4] Incluindo as licencas no backup diario..."
B=/usr/local/bin/backup-remote-speed.sh
if [ -f $B ] && ! sudo grep -q 'licencas/dados' $B; then
  sudo sed -i 's# data api caddy/Caddyfile# data api licencas/dados caddy/Caddyfile#' $B
fi
sudo grep -c 'licencas/dados' $B >/dev/null && echo "   backup: ok" || echo "   AVISO: confira o backup (licencas nao incluidas)"

sleep 2
echo "   teste: $(curl -s -m 10 https://$DOM/licenca/saude)"
echo "   painel: $(curl -s -m 10 -o /dev/null -w '%{http_code}' https://$DOM/licenca/painel)"
echo "   teste: $(curl -s -m 10 -X POST https://$DOM/licenca/status -d '{"id":"000000000"}')"
curl -s -m 10 https://$DOM/licenca/saude | grep -q licencas-remote-speed && echo LICENCAS_OK
