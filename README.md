# Portaria Ágil · Aplicação web

Portal de acesso ao campus da FACAMP: visitantes criam conta, agendam a visita e recebem um QR code; a portaria confere, libera e registra entradas e saídas. Identidade visual em `#033857`, com animações que respeitam a preferência de movimento reduzido.

## Recursos

**Visitante**
- Cadastro e login com usuário e senha (hash PBKDF2 com salt, sessão em cookie HttpOnly e limite de tentativas).
- Agendamento em duas etapas, com máscara de CPF e telefone. A partir da segunda visita, CPF/RG e telefone vêm preenchidos com os da última visita, e o agendamento já abre na escolha do destino.
- Escolha do destino, do motivo, do dia e do horário por toques. Restaurante e Auditório aparecem primeiro e não pedem motivo (ficam como “Refeição” e “Evento”).
- Toda visita vale até as 23h, quando o campus fecha; não há campo de saída prevista.
- Passe com QR code, que pode ser salvo como imagem JPEG (no celular abre o compartilhar, para salvar na galeria), impresso ou salvo em PDF, copiado ou baixado só o QR, e cancelamento da visita.

**Portaria**
- Botão grande para ler o QR code pela câmera.
- Busca de visitantes já cadastrados, com sugestões enquanto digita, e liberação em um toque.
- Cadastro na hora, que já libera e registra a entrada.
- Listas de pendentes e de quem está no campus, histórico, busca, filtros e exportação em CSV.

**Geral**
- Banco D1 (SQLite), com autorização feita no servidor e atualização automática a cada 15 segundos.
- Modo demonstração com dados fictícios.

## Tecnologias

React 19 com [vinext](https://github.com/cloudflare/vinext) (Next.js sobre Vite), Cloudflare Workers e D1, Drizzle ORM, `qrcode` para gerar os passes e `jsqr` para ler o QR pela câmera quando o navegador não tem leitor nativo.

## Como rodar

Requer Node.js 22.13 ou mais recente.

Todos os comandos rodam dentro da pasta `web/`.

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Crie o arquivo `.dev.vars` (ele é ignorado pelo Git) com a senha da conta da portaria:

   ```
   PORTARIA_PASSWORD=sua-senha-aqui
   ```

3. Inicie o servidor de desenvolvimento e abra `http://127.0.0.1:5173`:

   ```bash
   npm run dev
   ```

Não é preciso criar as tabelas à mão: na primeira requisição, a API cria as que faltam (`users`, `sessions`, `visits` e `login_attempts`).

O login `portaria` é reservado: a conta é criada no primeiro login com a senha configurada e, se essa senha mudar, o próximo login com a senha nova atualiza a conta. O cadastro público sempre cria visitantes.

## Estrutura

```
web/
├─ app/page.tsx                 telas do visitante e da portaria
├─ app/styles.css               estilos e animações
├─ app/layout.tsx               título e ícone da página
├─ app/api/[...path]/route.ts   API (login, visitas, QR, cadastro na hora) e tabelas do banco
├─ public/                      logo da FACAMP e ilustração da portaria
└─ vite.config.ts               servidor, Cloudflare Worker e banco D1 local
```

Ao mudar as tabelas, atualize em `app/api/[...path]/route.ts` tanto as definições do Drizzle quanto a lista `ddl` com os `CREATE TABLE`.

## Verificação

- `npx tsc --noEmit` confere os tipos.

## Funcionamento

- Cada agendamento começa pendente e recebe um token aleatório. O QR não contém CPF nem telefone.
- A portaria precisa aprovar o acesso. A conferência valida data, horário e status, e um QR já usado não serve para uma segunda entrada.
- Todos os horários seguem o fuso America/Sao_Paulo.
- A câmera só funciona em HTTPS ou em `localhost`. Digitar o código do passe funciona como alternativa.
- Ainda não há integração com a catraca física nem envio automático de e-mail. A recuperação de senha e o cadastro de mais operadores da portaria ficam para as próximas versões.

## Publicação

O app roda como um Cloudflare Worker. Para publicar, crie um banco D1 na sua conta Cloudflare, use o id dele no lugar do id local em `vite.config.ts` e defina `PORTARIA_PASSWORD` como segredo do Worker.

As fontes DM Sans e Manrope vêm do Google Fonts, com fontes do sistema como alternativa.


# Portaria Ágil · Banco de dados

Banco SQLite do projeto, usado no Cloudflare D1. O arquivo [`bando de dados/schema.sql`](bando%20de%20dados/schema.sql) cria todas as tabelas: as que a aplicação web já usa e duas novas, preparadas para o leitor ESP32-CAM.

> Este arquivo traz só o banco. A API que vai gravar nas tabelas novas (`devices` e `access_logs`) e o ajuste no `portaria_agil_leitor.ino` ainda precisam ser feitos.

## Tabelas

| Tabela | Situação | Para que serve |
|---|---|---|
| `users` | já usada | Contas de visitantes (`visitor`) e da portaria (`staff`), com senha em hash PBKDF2 |
| `sessions` | já usada | Sessões de login, ligadas ao cookie `facamp_session` |
| `visits` | já usada | Agendamentos, status, token do QR, entrada e saída |
| `login_attempts` | já usada | Limite de tentativas de login por IP e usuário |
| `devices` | **nova** | Leitores físicos (ESP32-CAM), cada um com a própria chave |
| `access_logs` | **nova** | Histórico de cada leitura ou ação da portaria, inclusive as recusadas |

```
users ──< sessions
  │
  ├──< visits ──< access_logs >── devices
  │                   │
  └───────────────────┘ (operator_id: quem da portaria registrou)
```

### `visits`: ciclo de status

```
pending ──► approved ──► inside ──► finished
   │            │
   ├──► rejected│
   └────────────┴──► cancelled
```

O cadastro feito na hora pela portaria já começa em `inside`.

### `devices`

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | text | UUID |
| `name` | text | ex.: "Portão principal" |
| `location` | text | opcional |
| `mode` | text | `entry`, `exit` ou `both` (padrão) |
| `key_hash` | text | SHA-256 da chave do leitor, em hex. A chave em texto fica só no `segredos.h` |
| `active` | integer | `1` ativo, `0` desativado |
| `created_by` | text | usuário da portaria que cadastrou |
| `created` | integer | ms desde 1970 |
| `last_seen` | integer | última vez que o leitor falou com o servidor |

### `access_logs`

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | text | UUID |
| `visit_id` | text | visita lida; nulo se o QR não existe |
| `device_id` | text | leitor que leu; só para `source = 'reader'` |
| `operator_id` | text | quem da portaria registrou; para `source = 'portaria'` |
| `source` | text | `reader` (ESP32) ou `portaria` (site) |
| `event` | text | `entry`, `exit` ou `denied` |
| `reason` | text | obrigatório quando `event = 'denied'`: `not_found`, `not_approved`, `outside_window`, `already_used`, `device_inactive`, `invalid_mode` |
| `created` | integer | ms desde 1970 |

O token do QR não é gravado no log.

## Regras garantidas pelo banco

- `role`, `status`, `mode`, `source`, `event` e `reason` só aceitam os valores listados acima.
- A saída prevista da visita precisa ser depois da chegada (`end_time > time`).
- Toda recusa tem motivo, e entradas e saídas não têm motivo.
- `username`, `qr_token` e `key_hash` são únicos.
- Chaves estrangeiras: apagar um usuário apaga as sessões e visitas dele. Apagar um leitor ou uma visita mantém o log, com o campo correspondente vazio.

## Convenções

- `date` em `AAAA-MM-DD` e `time`/`end_time` em `HH:MM`, sempre no fuso America/Sao_Paulo.
- Os outros instantes (`created`, `entered`, `exited`, `expires`, `last_seen`) são inteiros em milissegundos (`Date.now()`).
- CPF e telefone ficam só com letras e números, sem máscara.

## Como aplicar

O script usa `IF NOT EXISTS` e pode rodar mais de uma vez. Num banco que já existe, ele só cria o que falta.

A aplicação web já cria sozinha as quatro tabelas que usa (veja a lista `ddl` em `web/app/api/[...path]/route.ts`). Este script é necessário para as tabelas novas (`devices` e `access_logs`) e para as regras extras (`CHECK`, chaves estrangeiras e índices).

Para aplicar no banco local, rode dentro de `web/` (o `build` gera a configuração que o Wrangler usa):

```bash
npm run build
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file "../bando de dados/schema.sql"
```

Em produção:

```bash
npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --file "../bando de dados/schema.sql"
```

**Atenção:**

- A tabela `visits` deste script ainda não tem a coluna `host` (quem vai receber o visitante), que a aplicação web grava. Antes de usar o script num banco novo, adicione `host text NOT NULL` em `visits`. Sem ela, o agendamento falha.
- Num banco que já existe, o `IF NOT EXISTS` não altera tabelas antigas. As tabelas e os índices novos são criados, mas os `CHECK` e as chaves estrangeiras de `users`, `sessions` e `visits` só valem num banco criado do zero. Para recriar o banco local, apague a pasta `web/.wrangler/state` (isso também apaga os dados de teste).

Ao trocar o SQL, atualize junto as definições do Drizzle em `web/app/api/[...path]/route.ts`. As tabelas novas ficariam assim:

```ts
const devices = sqliteTable('devices', { id: text('id').primaryKey(), name: text('name').notNull(), location: text('location'), mode: text('mode').notNull().default('both'), keyHash: text('key_hash').notNull().unique(), active: integer('active').notNull().default(1), createdBy: text('created_by'), created: integer('created').notNull(), lastSeen: integer('last_seen') });
const accessLogs = sqliteTable('access_logs', { id: text('id').primaryKey(), visitId: text('visit_id'), deviceId: text('device_id'), operatorId: text('operator_id'), source: text('source').notNull(), event: text('event').notNull(), reason: text('reason'), created: integer('created').notNull() });
```

## Consultas úteis

Quem está no campus agora:

```sql
SELECT name, destination, host, entered FROM visits WHERE status = 'inside' ORDER BY entered;
```

Acessos de hoje por leitor:

```sql
SELECT d.name, l.event, COUNT(*) AS total
FROM access_logs l LEFT JOIN devices d ON d.id = l.device_id
WHERE l.created >= unixepoch('now', '-3 hours', 'start of day', '+3 hours') * 1000
GROUP BY d.name, l.event;
```

Recusas mais comuns:

```sql
SELECT reason, COUNT(*) AS total FROM access_logs WHERE event = 'denied' GROUP BY reason ORDER BY total DESC;
```

## Testado

- O script rodou duas vezes seguidas sem erro num banco D1 local novo.
- Com esse banco, o teste automático da API passou nas 23 verificações.
- As restrições novas recusaram o que deviam: `mode` inválido, chave repetida, recusa sem motivo, leitor inexistente e status de visita inválido.

# Portaria Ágil — Leitor de QR Code (Parte Hardware -Embarcada)

Protótipo de leitor para o cadastro de visitantes na portaria: o visitante apresenta um QR Code, o leitor valida e libera ou nega o acesso.

> **Projeto em desenvolvimento.** Esta versão testa o leitor de forma independente, usando QR Codes de teste. Com a implementação do formulário web e do banco de dados, a geração dos QR Codes e parte da validação vão mudar.

## Hardware

**Componentes**
- ESP32-CAM (AI-Thinker) com câmera OV2640
- Conversor USB-TTL CH340 (HW-193), jumper S1 em 3V3
- Display OLED I2C 0,91" (SSD1306, 128x32)
- LED verde e LED vermelho, com resistores de 220–330 Ω

**Ligações**
- Conversor 5V → ESP 5V
- Conversor GND → GND
- Conversor TXD → ESP U0R
- Conversor RXD → ESP U0T
- OLED SDA → GPIO14, SCL → GPIO15, VCC → 3V3
- LED verde → GPIO13 (com resistor)
- LED vermelho → GPIO12 (com resistor)
- Para gravar: IO0 ligado ao GND, depois RST

## Aplicação

**Formato do QR Code (provisório)**
`PA1|<id>|<nome>|<destino>|<validade AAAAMMDDhhmm>|<assinatura>`

A assinatura é um HMAC-SHA256 com um segredo compartilhado, o que permite ao leitor validar o QR sem servidor. Por enquanto, os QR Codes de teste são gerados por um script Python.

**Respostas do leitor**
- QR válido: LED verde e nome do visitante no display
- QR adulterado ou com assinatura errada: "QR falsificado"
- QR já usado: "QR ja utilizado"
- QR de outro sistema: "QR desconhecido"

**Como compilar**
- Arduino IDE com o core esp32 2.0.17, placa "AI Thinker ESP32-CAM"
- Bibliotecas: ESP32QRCodeReader (alvarowolfx), Adafruit SSD1306, Adafruit GFX
- Crie um arquivo `segredos.h` na pasta do sketch (ele não vai para o repositório):
  ```cpp
  #pragma once
  const char* SEGREDO    = "seu-segredo";
  const char* WIFI_SSID  = "sua-rede";
  const char* WIFI_SENHA = "sua-senha";
  ```

**Visualizador**
Com `USAR_VISUALIZADOR true`, abra o IP mostrado no Monitor Serial para ver a imagem que a câmera está analisando.


## Integrantes do Grupo

| Nome | GitHub ou  LinkedIn | Role principal |
|---|---| --- |
| Henrique Radi (Eng de Comp.)   | [@Genbaico](https://github.com/Genbaico) | Construção do Hardware e logica do embarcado | 
| Rafael Rodrigues (Eng de Comp.) | [@RafaelRodrigues1003](https://github.com/RafaelRodrigues1003) | - |
| Pedro Rovere (Eng de Comp.)    | [@RoverTape](https://github.com/RoverTape) | - |
| Gionanni Waldeck (Eng de Comp.) | [@giovanniwf](https://github.com/Giovanniwf) | - |
| Guilherme Prado (Eng de Prod.) | [LI - Guilherme Prado](https://www.linkedin.com/in/guilherme-prado-b3bb5437a?utm_source=share_via&utm_content=profile&utm_medium=member_ios) | Construção da caixa fisica do prototipo |



