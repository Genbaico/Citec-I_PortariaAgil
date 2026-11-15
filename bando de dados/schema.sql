-- =====================================================================
-- Portaria Ágil · Banco de dados (Cloudflare D1 / SQLite)
-- =====================================================================
-- Pode ser executado mais de uma vez: tudo usa IF NOT EXISTS.
-- Banco já existente (criado pelo route.ts antigo)? Rode migracao_001.sql, não este arquivo.
-- Datas e horas das visitas ficam em texto (fuso America/Sao_Paulo);
-- os demais instantes são inteiros em milissegundos desde 1970 (Date.now()).
--
-- Tabelas usadas hoje pela aplicação web:
--   users, sessions, visits, login_attempts
-- Tabelas novas para o leitor ESP32-CAM e o histórico de acessos:
--   devices, access_logs
-- =====================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------
-- Contas: visitantes e equipe da portaria
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `users` (
	`id`       text PRIMARY KEY NOT NULL,             -- UUID
	`name`     text NOT NULL,
	`username` text NOT NULL,                         -- minúsculo, único
	`password` text NOT NULL,                         -- hash PBKDF2-SHA256 em hex
	`salt`     text NOT NULL,
	`role`     text NOT NULL CHECK (`role` IN ('visitor', 'staff')),
	`created`  integer NOT NULL,
	`photo`    text                                   -- foto do rosto (data URL, até ~300 KB) conferida pela portaria
);
CREATE UNIQUE INDEX IF NOT EXISTS `users_username_unique` ON `users` (`username`);

-- ---------------------------------------------------------------------
-- Sessões de login (cookie facamp_session)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sessions` (
	`token`   text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users` (`id`) ON DELETE CASCADE,
	`expires` integer NOT NULL
);
CREATE INDEX IF NOT EXISTS `sessions_user_idx`    ON `sessions` (`user_id`);
CREATE INDEX IF NOT EXISTS `sessions_expires_idx` ON `sessions` (`expires`);

-- ---------------------------------------------------------------------
-- Visitas agendadas (ou cadastradas na hora pela portaria)
-- Ciclo de status:
--   pending → approved → inside → finished
--   pending → rejected
--   pending/approved → cancelled
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `visits` (
	`id`          text PRIMARY KEY NOT NULL,
	`user_id`     text NOT NULL REFERENCES `users` (`id`) ON DELETE CASCADE, -- quem agendou
	`name`        text NOT NULL,                      -- nome do visitante
	`document`    text NOT NULL,                      -- CPF ou documento, só letras e números
	`phone`       text NOT NULL,                      -- só dígitos
	`destination` text NOT NULL,
	`host`        text NOT NULL DEFAULT '',            -- quem vai receber o visitante (opcional no formulário)
	`reason`      text NOT NULL,
	`date`        text NOT NULL,                      -- AAAA-MM-DD
	`time`        text NOT NULL,                      -- HH:MM (chegada)
	`end_time`    text NOT NULL,                      -- HH:MM (saída prevista)
	`status`      text NOT NULL CHECK (`status` IN ('pending', 'approved', 'rejected', 'cancelled', 'inside', 'finished')),
	`qr_token`    text NOT NULL,                      -- token opaco do QR (sem dados pessoais)
	`created`     integer NOT NULL,
	`entered`     integer,                            -- instante da entrada
	`exited`      integer,                            -- instante da saída
	`photo`       text,                               -- foto tirada no cadastro na hora (se houver)
	CHECK (`end_time` > `time`)
);
CREATE UNIQUE INDEX IF NOT EXISTS `visits_qr_token_unique` ON `visits` (`qr_token`);
CREATE INDEX IF NOT EXISTS `visits_user_idx`        ON `visits` (`user_id`, `created`);
CREATE INDEX IF NOT EXISTS `visits_status_date_idx` ON `visits` (`status`, `date`);
CREATE INDEX IF NOT EXISTS `visits_created_idx`     ON `visits` (`created`);

-- ---------------------------------------------------------------------
-- Limite de tentativas de login (chave = "ip:usuario")
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `login_attempts` (
	`key`   text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`until` integer NOT NULL                          -- bloqueio vale até este instante
);
CREATE INDEX IF NOT EXISTS `login_attempts_until_idx` ON `login_attempts` (`until`);

-- ---------------------------------------------------------------------
-- NOVO · Leitores físicos (ESP32-CAM na catraca/portão)
-- Cada leitor se identifica com uma chave própria. Guarde só o hash
-- SHA-256 da chave; a chave em texto vai apenas para o segredos.h do leitor.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `devices` (
	`id`         text PRIMARY KEY NOT NULL,
	`name`       text NOT NULL,                       -- ex.: "Portão principal"
	`location`   text,                                -- ex.: "Entrada da Av. Marechal Rondon"
	`mode`       text NOT NULL DEFAULT 'both' CHECK (`mode` IN ('entry', 'exit', 'both')),
	`key_hash`   text NOT NULL,                       -- SHA-256 da chave do leitor, em hex
	`active`     integer NOT NULL DEFAULT 1 CHECK (`active` IN (0, 1)),
	`created_by` text REFERENCES `users` (`id`) ON DELETE SET NULL,
	`created`    integer NOT NULL,
	`last_seen`  integer                              -- última comunicação do leitor
);
CREATE UNIQUE INDEX IF NOT EXISTS `devices_key_hash_unique` ON `devices` (`key_hash`);

-- ---------------------------------------------------------------------
-- NOVO · Histórico de acessos
-- Uma linha por leitura no leitor ou por ação da portaria no site,
-- inclusive as recusadas. Não guarda o token do QR.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `access_logs` (
	`id`          text PRIMARY KEY NOT NULL,
	`visit_id`    text REFERENCES `visits` (`id`) ON DELETE SET NULL,   -- nulo se o QR não existe
	`device_id`   text REFERENCES `devices` (`id`) ON DELETE SET NULL,  -- preenchido quando veio do leitor
	`operator_id` text REFERENCES `users` (`id`) ON DELETE SET NULL,    -- preenchido quando veio da portaria
	`source`      text NOT NULL CHECK (`source` IN ('reader', 'portaria')),
	`event`       text NOT NULL CHECK (`event` IN ('entry', 'exit', 'denied')),
	`reason`      text CHECK (`reason` IS NULL OR `reason` IN (
	                'not_found',       -- QR não existe no banco
	                'not_approved',    -- visita pendente, recusada ou cancelada
	                'outside_window',  -- fora da data ou do horário agendado
	                'already_used',    -- QR já usado para entrar
	                'device_inactive', -- leitor desativado
	                'invalid_mode'     -- ex.: saída num leitor só de entrada
	              )),
	`created`     integer NOT NULL,
	CHECK ((`event` = 'denied') = (`reason` IS NOT NULL)),
	CHECK (`device_id` IS NULL OR `source` = 'reader')
);
CREATE INDEX IF NOT EXISTS `access_logs_visit_idx`   ON `access_logs` (`visit_id`);
CREATE INDEX IF NOT EXISTS `access_logs_device_idx`  ON `access_logs` (`device_id`, `created`);
CREATE INDEX IF NOT EXISTS `access_logs_created_idx` ON `access_logs` (`created`);
