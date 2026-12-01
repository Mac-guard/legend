# Deploy — Contabo VPS

Guia para rodar o MAC GUARD Worker em um VPS Contabo.

## 1. Criar VPS

1. Acessar [contabo.com](https://contabo.com)
2. Escolher **VPS S** (mínimo) ou **VPS M** (recomendado):
   - **VPS S**: 4 vCPU, 6GB RAM, 400GB SSD, 32TB tráfego — ~€6/mês
   - **VPS M**: 6 vCPU, 16GB RAM, 400GB SSD, 32TB tráfego — ~€11/mês
3. Região: **Singapura** ou **UE (Frankfurt)** — OKX é pública em todas as regiões
4. OS: **Ubuntu 24.04**
5. Aguardar email com IP e senha root

## 2. Acesso inicial

```bash
# Conectar via SSH
ssh root@<IP_DO_VPS>
# Senha: fornecida por email

# Alterar senha
passwd

# Criar usuário não-root (recomendado)
adduser macguard
usermod -aG sudo macguard
su - macguard
```

## 3. Preparar ambiente

```bash
# Atualizar
sudo apt update && sudo apt upgrade -y

# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs git

# Timezone
sudo timedatectl set-timezone America/Sao_Paulo

# Verificar
node --version
```

## 4. Deploy

```bash
# Clonar
git clone <seu-repo> mac-guard-worker
cd mac-guard-worker
npm install

# Configurar
cp .env.example .env
nano .env
#   WORKER_MODE=shadow
#   BASE44_APP_ID=...
#   BASE44_PAT=...
```

## 5. Serviço systemd

```bash
sudo tee /etc/systemd/system/mac-guard-worker.service > /dev/null << 'EOF'
[Unit]
Description=MAC GUARD Worker
After=network.target

[Service]
Type=simple
User=macguard
WorkingDirectory=/home/macguard/mac-guard-worker
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=10
Environment=NODE_ENV=production
Environment=TZ=America/Sao_Paulo
EnvironmentFile=/home/macguard/mac-guard-worker/.env

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable mac-guard-worker
sudo systemctl start mac-guard-worker
sudo systemctl status mac-guard-worker
```

## 6. Firewall (recomendado)

```bash
# Apenas SSH — o Worker só faz chamadas de saída (OKX, Gate, Base44)
sudo ufw allow ssh
sudo ufw enable
```

## 7. Verificação

```bash
# Logs em tempo real
sudo journalctl -u mac-guard-worker -f

# Heartbeat
cat /home/macguard/mac-guard-worker/logs/heartbeat.json
```

## 8. Migração WRITE MODE

```bash
nano /home/macguard/mac-guard-worker/.env
# WORKER_MODE=write
sudo systemctl restart mac-guard-worker
```

## Custos

- **VPS S**: ~€6/mês (~R$33) — suficiente para o Worker
- **Tráfego**: 32TB incluído — o Worker usa <1GB/dia
- **Sem custos de exchange** (OKX/Gate são APIs públicas)
- **Sem custos de Base44** (PAT é gratuito)
