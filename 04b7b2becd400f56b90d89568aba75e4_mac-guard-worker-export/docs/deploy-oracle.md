# Deploy — Oracle Cloud Free Tier

Guia para rodar o MAC GUARD Worker no Oracle Cloud **gratuitamente** (Always Free).

## 1. Criar conta Oracle Cloud

1. Acessar [cloud.oracle.com](https://cloud.oracle.com)
2. Criar conta (cartão necessário para verificação, não cobrado)
3. Região recomendada: **São Paulo** (sa-saopaulo-1) ou **Singapura**

## 2. Criar VM Always Free

1. **Compute → Instances → Create Instance**
2. Shape: **VM.Standard.A1.Flex** (ARM Ampere)
   - 4 OCPU, 24GB RAM — **gratuito para sempre**
   - Alternativa x86: **VM.Standard.E2.1.Micro** (1 OCPU, 1GB RAM) — também grátis
3. OS: **Ubuntu 24.04** (Canonical Ubuntu 24.04)
4. SSH keys: gerar novo par ou usar existente
5. Aguardar provisionamento (2-5 min)

## 3. Acesso

```bash
# Oracle usa usuário 'ubuntu' por padrão
ssh -i <sua-chave.pem> ubuntu@<IP_DA_VM>
```

## 4. Preparar (ARM Ampere)

```bash
sudo apt update && sudo apt upgrade -y

# Node.js 20 (ARM64)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs git

# Timezone
sudo timedatectl set-timezone America/Sao_Paulo

node --version  # v20.x — confirma arquitetura arm64
uname -m  # aarch64
```

## 5. Deploy

```bash
git clone <seu-repo> mac-guard-worker
cd mac-guard-worker
npm install

cp .env.example .env
nano .env
#   WORKER_MODE=shadow
#   BASE44_APP_ID=...
#   BASE44_PAT=...
```

## 6. Serviço systemd

```bash
sudo tee /etc/systemd/system/mac-guard-worker.service > /dev/null << 'EOF'
[Unit]
Description=MAC GUARD Worker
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

sudo systemctl daemon-reload
sudo systemctl enable mac-guard-worker
sudo systemctl start mac-guard-worker
sudo systemctl status mac-guard-worker
sudo journalctl -u mac-guard-worker -f
```

## 7. Regras de firewall (Oracle Cloud)

**Importante**: Oracle Cloud tem DOIS firewalls:
1. **Security List** (VCN → Security Lists) — liberar saída (egress) para internet
2. **OS firewall (iptables)** — geralmente permite tudo por padrão

O Worker só faz **chamadas de saída** (OKX, Gate, Base44) — nenhuma regra de entrada é necessária.

Verificar egress:
```bash
# VCN → Security Lists → Default Security List
# Egress Rules: deve ter 0.0.0.0/0 ALL — geralmente já vem configurado
```

## 8. Verificação

```bash
# Logs
sudo journalctl -u mac-guard-worker -f --since "1 min ago"

# Heartbeat
cat /home/ubuntu/mac-guard-worker/logs/heartbeat.json
```

## 9. Migração WRITE MODE

```bash
nano /home/ubuntu/mac-guard-worker/.env
# WORKER_MODE=write
sudo systemctl restart mac-guard-worker
```

## Limites Always Free

- **VM A1 Flex**: 4 OCPU + 24GB RAM (total, pode dividir em até 4 VMs)
- **Armazenamento**: 200GB block volume total
- **Tráfego**: 10TB/mês saída (suficiente — Worker usa <1GB/dia)
- **Sem custo**: gratuito para sempre, sem cobrança após período
- **Se hibernar**: Oracle pode hibernar VMs Always Free ociosas. O Worker roda 24/7, então não hiberna.

## Docker no Oracle (alternativa)

```bash
# Instalar Docker no ARM
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

# Rodar
docker compose up -d --build
docker compose logs -f
```
