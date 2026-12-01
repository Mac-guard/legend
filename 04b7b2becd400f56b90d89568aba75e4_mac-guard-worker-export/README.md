# MAC GUARD WORKER — Worker Externo 24/7

Worker Node.js que executa o motor de paper trading MAC GUARD ALPHA V2 fora do navegador, 24/7, sem depender de aba aberta.

## Estado: PRONTO PARA REVISÃO (não implementar ainda)

Este projeto foi gerado para revisão. **Não faça deploy até validar em SHADOW MODE.**

---

## Modos de Operação

### SHADOW MODE (padrão)
O Worker executa todos os ciclos (scan, positions, confluence) mas **NÃO escreve em Base44**. Apenas loga localmente que executou. Use para validar que o Worker produz os mesmos resultados que o scheduler do app.

```bash
WORKER_MODE=shadow npm start
```

### WRITE MODE (produção)
O Worker executa e escreve em Base44 (cria propostas, signal logs, posições, etc.). Use apenas após validar 7 dias em SHADOW MODE com matching 100%.

```bash
WORKER_MODE=write npm start
```

---

## Quick Start

```bash
# 1. Instalar dependências
npm install

# 2. Configurar ambiente
cp .env.example .env
# Edite .env com seu BASE44_APP_ID e BASE44_PAT

# 3. Rodar em SHADOW MODE (validação)
npm run start:shadow

# 4. Após 7 dias de validação, mudar para WRITE MODE
# Edite .env: WORKER_MODE=write
npm run start:write
```

---

## Estrutura

```
mac-guard-worker/
├── package.json
├── .env.example
├── Dockerfile
├── docker-compose.yml
├── README.md
├── docs/
│   ├── deploy-ubuntu.md
│   ├── deploy-contabo.md
│   ├── deploy-hostinger.md
│   └── deploy-oracle.md
└── src/
    ├── index.js              # Entry point
    ├── scheduler.js          # Orquestra ciclos (1m / 5m / 30m)
    ├── logs.js               # Sistema de logs (console + arquivo)
    ├── heartbeat.js          # Heartbeat em arquivo + SystemState
    ├── api/
    │   └── base44.js         # Cliente Base44 (SDK + PAT)
    ├── exchanges/
    │   ├── okx.js            # OKX REST (primária)
    │   ├── gate.js           # Gate.io REST (fallback)
    │   └── failover.js       # fetchTickerMap + fetchCandlesWithFailover
    ├── engine/
    │   ├── indicators.js     # ATR, RSI, ADX, EMA, Supertrend, ZigZag
    │   ├── analysis.js       # analyzeAsset (regime, estrutura, VWAP)
    │   ├── strategy.js       # evaluateSetup (scoring, levels)
    │   ├── risk.js           # hardStop, reconcile1m, latencyCost
    │   ├── feed-health.js    # Feed Health Score 0-100
    │   ├── scan.js           # runScan (varredura completa)
    │   ├── positions.js      # evaluatePositions (auto-close)
    │   ├── proposals.js      # expireProposals, autoApprovePending
    │   ├── confluence.js     # evaluateConfluence (5 famílias, shadow)
    │   └── replay.js         # replayClosedPositions (validação)
    ├── config/
    │   ├── universe.js       # 20 ativos, perfis, timeframes, pesos
    │   └── settings.js       # defaults
    └── utils/
        ├── time.js           # nextScanClose, scanDue, BRL sessions
        └── format.js         # round, classifySession, BRL hour/weekday
```

---

## Ciclos do Scheduler

| Ciclo | Frequência | Funções |
|-------|-----------|---------|
| Monitor | 1 min | evaluatePositions, expireProposals, heartbeat |
| Tickers | 5 min | refreshTickers (bid/ask/mark) |
| Scanner | 30 min (+90s) | runScan + runConfluenceShadow |
| AUTO_TEST | 1 min (após scan) | autoApprovePending |

Em EDGE_DISCOVERY: scanner também roda a cada 5 min (TFs 5m/10m/15m).

---

## Deploy

Veja `docs/deploy-*.md` para guias específicos:
- [Ubuntu 24.04](docs/deploy-ubuntu.md)
- [Contabo VPS](docs/deploy-contabo.md)
- [Hostinger VPS](docs/deploy-hostinger.md)
- [Oracle Cloud Free Tier](docs/deploy-oracle.md)

---

## Segurança

- **Paper trading only**: nenhuma ordem real é enviada.
- **PAT**: o Personal Access Token tem acesso total às entidades. Proteja o `.env`.
- **Sem chaves de exchange**: OKX e Gate.io são APIs públicas (sem auth).
- **Binance geo-block**: Binance retorna 451 no BR. OKX é primária, Gate é fallback.

---

## Validação antes de WRITE MODE

1. Rodar 7 dias em SHADOW MODE.
2. Comparar 50+ scans: mesmos ativos, scores, propostas, auto-closes.
3. Matching deve ser 100%.
4. Só então mudar `WORKER_MODE=write`.
5. Desligar `useScheduler()` no app (remover do AppShell ou feature flag).
