# Portaria Ágil · Aplicação web

Portal de acesso ao campus da FACAMP: visitantes criam conta, agendam a visita e recebem um QR code; a portaria confere, libera e registra entradas e saídas. Identidade visual em `#033857`, com animações que respeitam a preferência de movimento reduzido.

## Recursos

**Visitante**
- Cadastro e login com usuário e senha (hash PBKDF2 com salt, sessão em cookie HttpOnly e limite de tentativas).
- Agendamento em duas etapas, com máscara de CPF e telefone.
- Passe com QR code, que pode ser baixado, impresso ou copiado, e cancelamento da visita.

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

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Crie o arquivo `.dev.vars` (ele é ignorado pelo Git) com a senha da conta da portaria:

   ```
   PORTARIA_PASSWORD=sua-senha-aqui
   ```

3. Crie as tabelas no banco local:

   ```bash
   npm run build
   npm run db:migrate
   ```

4. Inicie o servidor de desenvolvimento e abra `http://127.0.0.1:5173`:

   ```bash
   npm run dev
   ```

O login `portaria` é reservado: a conta é criada no primeiro login com a senha configurada e, se essa senha mudar, o próximo login com a senha nova atualiza a conta. O cadastro público sempre cria visitantes.

## Estrutura

```
app/page.tsx        telas do visitante e da portaria
app/styles.css      estilos e animações
app/api/[...path]/  API (login, visitas, QR, cadastro na hora)
db/schema.ts        tabelas para o Drizzle ORM e conexão com o D1
db/schema.sql       SQL que cria as tabelas (npm run db:migrate)
worker/index.ts     entrada do Cloudflare Worker
scripts/smoke.mjs   teste da API (npm test)
```

Ao mudar as tabelas, atualize juntos o `db/schema.ts` e o `db/schema.sql`.

## Verificação

- `npx tsc --noEmit` confere os tipos.
- Com o servidor rodando, `npm test` testa a API ponta a ponta. Ele cria dados fictícios apenas no banco local e lê a senha da portaria do `.dev.vars` (ou da variável `PORTARIA_PASSWORD`). Nunca rode esse teste contra produção.

## Funcionamento

- Cada agendamento começa pendente e recebe um token aleatório. O QR não contém CPF nem telefone.
- A portaria precisa aprovar o acesso. A conferência valida data, horário e status, e um QR já usado não serve para uma segunda entrada.
- Todos os horários seguem o fuso America/Sao_Paulo.
- A câmera só funciona em HTTPS ou em `localhost`. Digitar o código do passe funciona como alternativa.
- Ainda não há integração com a catraca física nem envio automático de e-mail. A recuperação de senha e o cadastro de mais operadores da portaria ficam para as próximas versões.

## Publicação

O app roda como um Cloudflare Worker. Para publicar, crie um banco D1 na sua conta Cloudflare, use o id dele no lugar do id local em `vite.config.ts` e defina `PORTARIA_PASSWORD` como segredo do Worker.

As fontes DM Sans e Manrope vêm do Google Fonts, com fontes do sistema como alternativa.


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

| Nome | GitHub | Role principal |
|---|---| --- |
| Henrique Radi (Eng de Comp.)   | [@Genbaico](https://github.com/Genbaico) | Construção do Hardware e logica do embarcado | 
| Rafael Rodrigues (Eng de Comp.) | [@RafaelRodrigues1003](https://github.com/RafaelRodrigues1003) | - |
| Pedro Rovere (Eng de Comp.)    | [@RoverTape](https://github.com/RoverTape) | - |
| Gionanni Waldeck (Eng de Comp.) | [@giovanniwf](https://github.com/Giovanniwf) | - |
| Guilherme Prado (Eng de Prod.) | - | Construção da caixa fisica do prototipo |



