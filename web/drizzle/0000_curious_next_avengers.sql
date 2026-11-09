CREATE TABLE `login_attempts` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`until` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`username` text NOT NULL,
	`password` text NOT NULL,
	`salt` text NOT NULL,
	`role` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);--> statement-breakpoint
CREATE TABLE `visits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`document` text NOT NULL,
	`phone` text NOT NULL,
	`destination` text NOT NULL,
	`host` text NOT NULL,
	`reason` text NOT NULL,
	`date` text NOT NULL,
	`time` text NOT NULL,
	`end_time` text NOT NULL,
	`status` text NOT NULL,
	`qr_token` text NOT NULL,
	`created` integer NOT NULL,
	`entered` integer,
	`exited` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `visits_qr_token_unique` ON `visits` (`qr_token`);