# Deploy — Hostinger VPS

Guia para rodar o MAC GUARD Worker em um VPS Hostinger.

## 1. Criar VPS

1. Acessar [hostinger.com](https://hostinger.com)
2. Escolher **KVM 1** (mínimo) ou **KVM 2** (recomendado):
   - **KVM 1**: 1 vCPU, 4GB RAM, 50GB NVMe, 4TB tráfego — ~$4.50/mês
   - **KVM 2**: 2 vCPU, 8GB RAM, 100GB NVMe, 8TB tráfego — ~$6/mês
3. Região: **Singapura** ou **Holanda** — OKX é pública em todas
4. OS: **Ubuntu 24.04** (template)
5. Aguardar provisionamento (5-10 min)

## 2. Acesso

```bash
# Hostinger envia credenciais por email
# Acessar via painel ou SSH:
ssh root@<IP_DO_VPS>
```

## 3. Preparar

```bash
apt update && apt upgrade -y

# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs git

# Timezone
timedatectl set-timezone America/Sao_Paulo

node --version  # v20.x
```

## 4. Deploy

```bash
cd /opt
git clone <seu-repo> mac-guard-worker
cd mac-guard-worker
npm install

cp .env.example .env
nano .env
#   WORKER_MODE=shadow
#   BASE44_APP_ID=...
#   BASE44_PAT=...
```

## 5. Serviço systemd

```bash
tee /etc/systemd/system/mac-guard-worker.service > /dev/null << 'EOF'
[Unit]
Description=MAC GUARD Worker
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/mac-guard-worker
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=10
Environment=NODE_ENV=production
Environment=TZ=America/Sao_Paulo
EnvironmentFile=/opt/mac-guard-worker/.env

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable mac-guard-worker
systemctl start mac-guard-worker
systemctl status mac-guard-worker
journalctl -u mac-guard-worker -f
```

## 6. Verificação

```bash
# Logs
journalctl -u mac-guard-worker -f --since "1 min ago"

# Heartbeat (deve atualizar a cada 1 min)
cat /opt/mac-guard-worker/logs/heartbeat.json
```

## 7. Backup automático (recomendado)

```bash
# Cron para backup do .env e logs
crontab -e
# Adicionar:
0 */6 * * * tar czf /root/backup-worker-$(date +\%Y\%m\%d).tar.gz /opt/mac-guard-worker/.env /opt/mac-guard-worker/logs/
0 3 * * 0 find /root -name "backup-worker-*.tar.gz" -mtime +14 -delete
```

## 8. Migração WRITE MODE

```bash
nano /opt/mac-guard-worker/.env
# WORKER_MODE=write
systemctl restart mac-guard-worker
```

## Vantagens Hostinger

- **Painel web**: reiniciar VPS, ver console, acessar VNC
- **Template Ubuntu 24.04**: Node.js pode ser pré-instalado
- **Backup semanal automático**: disponível em planos KVM 2+
- **Suporte 24/7** em português
