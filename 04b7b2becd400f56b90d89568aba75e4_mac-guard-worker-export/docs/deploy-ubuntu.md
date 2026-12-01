# Deploy — Ubuntu 24.04

Guia para rodar o MAC GUARD Worker em um VPS Ubuntu 24.04.

## 1. Preparar o servidor

```bash
# Atualizar pacotes
sudo apt update && sudo apt upgrade -y

# Instalar Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verificar
node --version  # v20.x.x
npm --version
```

## 2. Clonar e configurar

```bash
# Clonar o projeto (ou copiar via scp)
git clone <seu-repo> mac-guard-worker
cd mac-guard-worker

# Instalar dependências
npm install

# Configurar ambiente
cp .env.example .env
nano .env
# Preencher:
#   WORKER_MODE=shadow      (começar em shadow!)
#   BASE44_APP_ID=...       (Dashboard → API)
#   BASE44_PAT=...          (Workspace → Secrets → Personal access tokens)
```

## 3. Rodar manualmente (teste)

```bash
# SHADOW MODE (validação — não escreve em Base44)
npm run start:shadow

# Verificar logs — deve mostrar:
# "Scheduler iniciado"
# "Scan automation: 20/20 ativos"
# "evaluatePositions: 0 avaliadas"
# "Heartbeat tick"
```

## 4. Rodar como serviço (systemd)

```bash
# Criar serviço
sudo tee /etc/systemd/system/mac-guard-worker.service > /dev/null << 'EOF'
[Unit]
Description=MAC GUARD Worker 24/7
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/mac-guard-worker
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=10
Environment=NODE_ENV=production
Environment=TZ=America/Sao_Paulo
EnvironmentFile=/home/ubuntu/mac-guard-worker/.env

[Install]
WantedBy=multi-user.target
EOF

# Ativar
sudo systemctl daemon-reload
sudo systemctl enable mac-guard-worker
sudo systemctl start mac-guard-worker

# Verificar
sudo systemctl status mac-guard-worker
sudo journalctl -u mac-guard-worker -f
```

## 5. Deploy com Docker (alternativa)

```bash
# Instalar Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER

# Reconectar ou: newgrp docker

# Rodar
docker compose up -d --build

# Verificar
docker compose logs -f
docker compose ps
```

## 6. Migração para WRITE MODE

Após 7 dias de SHADOW MODE com matching 100%:

```bash
# Editar .env
nano .env
#   WORKER_MODE=write

# Reiniciar
sudo systemctl restart mac-guard-worker
# ou: docker compose restart
```

## 7. Desligar o scheduler do app

No editor do app Base44, remover `useScheduler()` do `AppShell.jsx`
ou adicionar feature flag `WORKER_MODE` que desativa o hook.

## 8. Monitoramento

```bash
# Heartbeat (deve atualizar a cada 1 min)
cat logs/heartbeat.json

# Logs
tail -f logs/worker.log

# Verificar se está vivo
ls -la logs/heartbeat.json  # modificado nos últimos 3 min?
```
