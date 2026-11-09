#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <time.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <ESP32QRCodeReader.h>   // incluída só para a IDE encontrar o decodificador abaixo
#include "quirc/quirc.h"         // decodificador de QR que vem dentro da ESP32QRCodeReader
#include "esp_camera.h"
#include "img_converters.h"     // converte o quadro em JPEG para o visualizador
#include <WebServer.h>
#include "mbedtls/md.h"
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "segredos.h"

#define USAR_WIFI_NTP false

#define USAR_VISUALIZADOR true

#define INVERTER_VERTICAL true
#define ESPELHAR_HORIZONTAL false

#define PINO_SDA        14
#define PINO_SCL        15
#define PINO_LED_VERDE  13
#define PINO_LED_VERM   12   
#define PINO_FLASH       4  

#define OLED_LARGURA 128
#define OLED_ALTURA   32
#define OLED_ENDERECO 0x3C

#define TEMPO_RESULTADO_MS 3000   // quanto tempo o resultado fica na tela
#define JANELA_REPETIDO_MS 5000   // ignora o mesmo QR lido de novo nesse intervalo
#define MAX_USADOS 50             // quantos cadastros lembrar para bloquear reuso

// Fica antes de qualquer função a IDE gera protótipos automaticamente e eles precisam conhecer este tipo
struct Visitante {
  String id, nome, destino, validade, assinatura;
};

Adafruit_SSD1306 oled(OLED_LARGURA, OLED_ALTURA, &Wire, -1);
bool inverterV = INVERTER_VERTICAL;
bool espelharH = ESPELHAR_HORIZONTAL;

esp_err_t iniciarCamera() {
  camera_config_t c = {};
  c.pin_pwdn = 32;   c.pin_reset = -1;  c.pin_xclk = 0;
  c.pin_sscb_sda = 26; c.pin_sscb_scl = 27;
  c.pin_d7 = 35; c.pin_d6 = 34; c.pin_d5 = 39; c.pin_d4 = 36;
  c.pin_d3 = 21; c.pin_d2 = 19; c.pin_d1 = 18; c.pin_d0 = 5;
  c.pin_vsync = 25;  c.pin_href = 23;   c.pin_pclk = 22;
  c.xclk_freq_hz = 20000000;
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pixel_format = PIXFORMAT_GRAYSCALE;
  c.frame_size = FRAMESIZE_QVGA;     
  c.jpeg_quality = 12;
  c.fb_count = 2;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_LATEST;

  esp_err_t err = esp_camera_init(&c);
  if (err == ESP_OK) aplicarOrientacao();
  return err;
}

void aplicarOrientacao() {
  sensor_t* s = esp_camera_sensor_get();
  if (!s) return;
  s->set_vflip(s, inverterV ? 1 : 0);
  s->set_hmirror(s, espelharH ? 1 : 0);
  s->set_contrast(s, 2);   
}
bool oledOk = false;

struct quirc* qr = NULL;
int qrLargura = 0, qrAltura = 0;
bool diagnostico = true;          // imprime brilho/contagem a cada 2 s; desligue com 'd'
unsigned long ultimoDiag = 0;
int ultimosEncontrados = 0;
unsigned long resultadoAte = 0;   // até quando o resultado fica na tela (0 = nenhum)
String ultimaLeitura = "-";

WebServer servidor(80);

// ---------- Visualizador web ----------
const char PAGINA[] PROGMEM = R"HTML(<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Portaria Agil - camera</title>
<style>body{background:#111;color:#eee;font-family:sans-serif;text-align:center;margin:0;padding:12px}
img{max-width:100%;border:2px solid #444;image-rendering:pixelated}p{margin:8px}</style></head><body>
<p><b>O que o leitor esta vendo</b></p><img id="f" src="/foto">
<p id="s">...</p>
<script>
const f=document.getElementById('f'),s=document.getElementById('s');
f.onload=()=>{f.src='/foto?'+Date.now()};
f.onerror=()=>setTimeout(()=>{f.src='/foto?'+Date.now()},1000);
setInterval(()=>fetch('/status').then(r=>r.text()).then(t=>s.textContent=t).catch(()=>{}),1000);
</script></body></html>)HTML";

void paginaInicial() {
  servidor.send_P(200, "text/html", PAGINA);
}

void enviarFoto() {
  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) { servidor.send(500, "text/plain", "falha na captura"); return; }
  uint8_t* jpg = NULL;
  size_t tam = 0;
  bool ok = frame2jpg(fb, 40, &jpg, &tam);   // mesma imagem em cinza que vai para o decodificador
  esp_camera_fb_return(fb);
  if (!ok) { servidor.send(500, "text/plain", "falha no JPEG"); return; }
  servidor.sendHeader("Cache-Control", "no-store");
  servidor.setContentLength(tam);
  servidor.send(200, "image/jpeg", "");
  servidor.sendContent((const char*)jpg, tam);
  free(jpg);
}

void enviarStatus() {
  String t = "QRs achados no ultimo quadro: " + String(ultimosEncontrados) + "  |  ultima leitura: " + ultimaLeitura;
  servidor.send(200, "text/plain", t);
}

String usados[MAX_USADOS];
int qtdUsados = 0;

String ultimoPayload = "";
unsigned long ultimoTempo = 0;

void tela(const String& l1, const String& l2 = "", const String& l3 = "", const String& l4 = "") {
  Serial.printf("[TELA] %s | %s | %s | %s\n", l1.c_str(), l2.c_str(), l3.c_str(), l4.c_str());
  if (!oledOk) return;
  oled.clearDisplay();
  oled.setTextSize(1);
  oled.setTextColor(SSD1306_WHITE);
  const String* linhas[4] = {&l1, &l2, &l3, &l4};
  int maxLinhas = OLED_ALTURA / 8;
  for (int i = 0; i < 4 && i < maxLinhas; i++) {
    oled.setCursor(0, i * 8);
    oled.print(linhas[i]->substring(0, 21));   // 21 caracteres por linha no tamanho 1
  }
  oled.display();
}

void telaEspera() {
  tela("PORTARIA AGIL", "Aproxime o QR Code", "da camera...");
}

void leds(bool verde, bool vermelho) {
  digitalWrite(PINO_LED_VERDE, verde ? HIGH : LOW);
  digitalWrite(PINO_LED_VERM, vermelho ? HIGH : LOW);
}


String hmacCurto(const String& dados) {
  uint8_t saida[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, (const unsigned char*)SEGREDO, strlen(SEGREDO));
  mbedtls_md_hmac_update(&ctx, (const unsigned char*)dados.c_str(), dados.length());
  mbedtls_md_hmac_finish(&ctx, saida);
  mbedtls_md_free(&ctx);

  char hex[9];
  for (int i = 0; i < 4; i++) sprintf(hex + i * 2, "%02x", saida[i]);
  return String(hex);
}

int dividir(const String& s, String partes[], int max) {
  int n = 0, ini = 0;
  for (int i = 0; i <= (int)s.length() && n < max; i++) {
    if (i == (int)s.length() || s[i] == '|') {
      partes[n++] = s.substring(ini, i);
      ini = i + 1;
    }
  }
  return n;
}

bool jaUsado(const String& id) {
  for (int i = 0; i < qtdUsados; i++) if (usados[i] == id) return true;
  return false;
}

void marcarUsado(const String& id) {
  if (qtdUsados < MAX_USADOS) usados[qtdUsados++] = id;
  else {                                 // lista cheia: descarta o mais antigo
    for (int i = 1; i < MAX_USADOS; i++) usados[i - 1] = usados[i];
    usados[MAX_USADOS - 1] = id;
  }
}

// Retorna "" se válido, ou o motivo da recusa
String validar(const String& payload, Visitante& v) {
  String p[6];
  if (dividir(payload, p, 6) != 6 || p[0] != "PA1") return "QR desconhecido";

  v.id = p[1]; v.nome = p[2]; v.destino = p[3]; v.validade = p[4]; v.assinatura = p[5];

  String dados = payload.substring(0, payload.lastIndexOf('|'));
  if (hmacCurto(dados) != v.assinatura) return "QR falsificado";

#if USAR_WIFI_NTP
  struct tm agora;
  if (getLocalTime(&agora, 100)) {
    char buf[13];
    strftime(buf, sizeof(buf), "%Y%m%d%H%M", &agora);
    if (String(buf) > v.validade) return "Cadastro expirado";   // comparação de texto funciona nesse formato
  }
#endif

  if (jaUsado(v.id)) return "QR ja utilizado";
  return "";
}

void processar(const String& payload) {
  Serial.println("[QR] " + payload);
  Visitante v;
  String motivo = validar(payload, v);

  if (motivo == "") {
    marcarUsado(v.id);
    leds(true, false);
    tela("LIBERADO  " + v.id, v.nome, v.destino, "Retire seu cracha");
  } else {
    leds(false, true);
    tela("ACESSO NEGADO", motivo, "Procure a portaria");
  }

  // Não usa delay(): a câmera e o visualizador continuam rodando enquanto o resultado aparece
  resultadoAte = millis() + TEMPO_RESULTADO_MS;
}

void setup() {
  WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);   // evita reset por queda de tensão no pico do Wi-Fi/câmera
  Serial.begin(115200);
  delay(300);

  pinMode(PINO_LED_VERDE, OUTPUT);
  pinMode(PINO_LED_VERM, OUTPUT);
  pinMode(PINO_FLASH, OUTPUT);
  digitalWrite(PINO_FLASH, LOW);
  leds(false, false);

  Wire.begin(PINO_SDA, PINO_SCL);
  oledOk = oled.begin(SSD1306_SWITCHCAPVCC, OLED_ENDERECO);
  if (!oledOk) Serial.println("[ERRO] OLED nao encontrado (confira SDA/SCL e endereco 0x3C)");
  tela("PORTARIA AGIL", "Iniciando camera...");

#if USAR_WIFI_NTP || USAR_VISUALIZADOR
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_SENHA);
  tela("PORTARIA AGIL", "Conectando Wi-Fi...");
  for (int i = 0; i < 30 && WiFi.status() != WL_CONNECTED; i++) delay(500);
  if (WiFi.status() == WL_CONNECTED) {
    WiFi.setSleep(false);   // economia de energia do Wi-Fi atrasa muito cada imagem enviada
    Serial.println("[OK] Wi-Fi conectado, IP: " + WiFi.localIP().toString());
  } else {
    Serial.println("[AVISO] Wi-Fi nao conectou (o leitor funciona mesmo assim)");
  }
#endif
#if USAR_WIFI_NTP
  configTime(-3 * 3600, 0, "pool.ntp.org", "a.ntp.br");   // horário de Brasília
#endif

  if (!psramFound()) {
    tela("ERRO", "PSRAM nao encontrada");
    Serial.println("[ERRO] PSRAM nao encontrada: confira Tools > PSRAM = Enabled");
    while (true) delay(1000);
  }
  esp_err_t erroCam = iniciarCamera();
  if (erroCam != ESP_OK) {
    tela("ERRO", "Camera nao iniciou");
    Serial.printf("[ERRO] Camera nao iniciou (0x%x): confira o cabo flat da camera\n", erroCam);
    while (true) delay(1000);
  }
  Serial.println("[OK] Camera iniciada");

  qr = quirc_new();
  if (!qr) {
    Serial.println("[ERRO] sem memoria para o decodificador");
    while (true) delay(1000);
  }
#if USAR_VISUALIZADOR
  if (WiFi.status() == WL_CONNECTED) {
    servidor.on("/", paginaInicial);
    servidor.on("/foto", enviarFoto);
    servidor.on("/status", enviarStatus);
    servidor.begin();
    Serial.println("[OK] Visualizador: abra http://" + WiFi.localIP().toString() + " no navegador");
  }
#endif
  Serial.println("[INFO] Comandos no Monitor Serial: a = ver imagem | v = 640x480 | q = 320x240 | f = inverter vertical | h = espelhar | d = diagnostico on/off");

  // Teste rápido dos LEDs
  leds(true, false); delay(200);
  leds(false, true); delay(200);
  leds(false, false);

  telaEspera();
}

void imprimirImagem(const camera_fb_t* fb) {
  const int COLS = 80, LINS = 30;
  const char* tons = "#%@*+=-:. ";   // do mais escuro ao mais claro
  Serial.println("----- imagem vista pela camera -----");
  for (int l = 0; l < LINS; l++) {
    char linha[COLS + 1];
    for (int c = 0; c < COLS; c++) {
      int x = c * fb->width / COLS;
      int y = l * fb->height / LINS;
      uint8_t p = fb->buf[y * fb->width + x];
      linha[c] = tons[p * 9 / 255];
    }
    linha[COLS] = '\0';
    Serial.println(linha);
  }
  Serial.println("------------------------------------");
}

void estatisticas(const camera_fb_t* fb, int encontrados) {
  uint8_t mn = 255, mx = 0;
  uint32_t soma = 0;
  for (size_t i = 0; i < fb->len; i += 16) {   // amostra 1 a cada 16 pixels
    uint8_t p = fb->buf[i];
    if (p < mn) mn = p;
    if (p > mx) mx = p;
    soma += p;
  }
  Serial.printf("[DIAG] %dx%d  brilho min=%u max=%u media=%u  QRs achados=%d\n",
                fb->width, fb->height, mn, mx, (unsigned)(soma / (fb->len / 16)), encontrados);
}

void trocarResolucao(framesize_t fs) {
  sensor_t* s = esp_camera_sensor_get();
  if (s) s->set_framesize(s, fs);
  camera_fb_t* fb = esp_camera_fb_get();   // descarta um quadro com a resolução antiga
  if (fb) esp_camera_fb_return(fb);
  Serial.println(fs == FRAMESIZE_VGA ? "[INFO] Resolucao 640x480" : "[INFO] Resolucao 320x240");
}

void loop() {
#if USAR_VISUALIZADOR
  servidor.handleClient();   // atende o navegador entre um quadro e outro
#endif

  // Hora de tirar o resultado da tela?
  if (resultadoAte && millis() > resultadoAte) {
    resultadoAte = 0;
    leds(false, false);
    telaEspera();
  }

  // Comandos do Monitor Serial
  bool mostrarImagem = false;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'a') mostrarImagem = true;
    if (c == 'v') trocarResolucao(FRAMESIZE_VGA);
    if (c == 'q') trocarResolucao(FRAMESIZE_QVGA);
    if (c == 'f') { inverterV = !inverterV; aplicarOrientacao(); Serial.printf("[INFO] Inverter vertical: %s\n", inverterV ? "sim" : "nao"); }
    if (c == 'h') { espelharH = !espelharH; aplicarOrientacao(); Serial.printf("[INFO] Espelhar horizontal: %s\n", espelharH ? "sim" : "nao"); }
    if (c == 'd') { diagnostico = !diagnostico; Serial.printf("[INFO] Diagnostico %s\n", diagnostico ? "ligado" : "desligado"); }
  }

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[ERRO] falha ao capturar quadro");
    delay(200);
    return;
  }

  // Passa a imagem para o decodificador
  if (fb->width != qrLargura || fb->height != qrAltura) {
    if (quirc_resize(qr, fb->width, fb->height) < 0) {
      Serial.println("[ERRO] sem memoria para esta resolucao");
      esp_camera_fb_return(fb);
      delay(1000);
      return;
    }
    qrLargura = fb->width;
    qrAltura = fb->height;
  }
  uint8_t* img = quirc_begin(qr, NULL, NULL);
  memcpy(img, fb->buf, fb->width * fb->height);
  quirc_end(qr);
  int encontrados = quirc_count(qr);
  ultimosEncontrados = encontrados;

  if (mostrarImagem) imprimirImagem(fb);
  if (diagnostico && millis() - ultimoDiag > 2000) {
    estatisticas(fb, encontrados);
    ultimoDiag = millis();
  }
  esp_camera_fb_return(fb);

  for (int i = 0; i < encontrados; i++) {
    // static: essas estruturas têm ~13 KB, grandes demais para a pilha do loop()
    static struct quirc_code codigo;
    static struct quirc_data dados;
    quirc_extract(qr, i, &codigo);
    quirc_decode_error_t err = quirc_decode(&codigo, &dados);
    if (err) {
      Serial.printf("[QR] achado, mas falhou ao decodificar: %s\n", quirc_strerror(err));
      continue;
    }

    String payload = String((const char*)dados.payload);
    payload.trim();
    ultimaLeitura = payload;

    // A câmera vê o mesmo QR várias vezes seguidas: ignora repetição imediata
    if (payload == ultimoPayload && millis() - ultimoTempo < JANELA_REPETIDO_MS) continue;
    ultimoPayload = payload;
    ultimoTempo = millis();

    processar(payload);
  }
  delay(1);
}
