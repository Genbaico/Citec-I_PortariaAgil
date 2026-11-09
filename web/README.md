# FACAMP · Acesso ao campus

Aplicativo responsivo para agendamento de visitas e controle da portaria, com identidade visual em `#033857`, animações suaves e respeito à preferência de movimento reduzido.

## Recursos

- Cadastro e login com usuário e senha, hash PBKDF2 com salt, sessão em cookie HttpOnly e controle de tentativas de login.
- Dashboard pessoal, formulário de agendamento, QR code verdadeiro, download, impressão, cópia do código e cancelamento.
- Aprovação e recusa pela portaria, conferência de QR por câmera quando suportada ou por código, registro de entrada e saída.
- Banco D1 persistente, autorização no servidor, filtros, busca, exportação CSV e atualização a cada 15 segundos.
- Modo demonstração isolado, com dados fictícios e alternância entre visitante e portaria.

## Desenvolvimento

Requer Node.js 22.13 ou mais recente. Instale com `npm run install:ci`, gere as migrações com `npm run db:generate` quando mudar o schema e compile com `npm run build`.

Aplique a migração local antes de usar a API:

```powershell
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_curious_next_avengers.sql
```

Defina `PORTARIA_PASSWORD` no arquivo local ignorado `.dev.vars`. A produção usa uma configuração secreta separada do Sites. O login `portaria` é reservado; a conta é criada no primeiro login válido e, se a senha configurada mudar, o próximo login com a nova senha atualiza a conta. O cadastro público sempre cria visitantes.

Execute `npm run dev`. O endereço padrão é `http://127.0.0.1:5173`.

## Verificação

`npx tsc --noEmit` verifica os tipos. `node scripts/smoke.mjs` testa a API contra o servidor local e cria dados fictícios apenas no banco local. O teste lê a senha da portaria de `.dev.vars` (ou da variável `PORTARIA_PASSWORD`). Nunca execute esse teste contra produção.

## Operação

Cada agendamento começa pendente e recebe um token aleatório, sem CPF ou telefone dentro do QR. A portaria precisa aprovar o acesso; a conferência valida data, horário e status. Uma entrada já registrada não permite reutilizar o QR para outra entrada. Todos os horários do campus seguem America/Sao_Paulo.

A leitura por câmera depende de HTTPS, permissão e suporte à BarcodeDetector API. A cópia e inserção manual do código funcionam como alternativa. Não há integração com catraca física ou envio automático de e-mail. Recuperação de senha e provisionamento de mais operadores devem ser implementados conforme a operação da instituição.

O site é publicado inicialmente com acesso privado na plataforma Sites. O controle de acesso da plataforma é adicional ao login do aplicativo.

As fontes DM Sans e Manrope são carregadas do Google Fonts, com fontes do sistema como alternativa. O logo FACAMP foi fornecido no workspace.
