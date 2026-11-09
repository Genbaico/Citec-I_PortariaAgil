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



