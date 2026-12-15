CREATE TABLE `llm_providers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`base_url` text NOT NULL,
	`api_key` text DEFAULT '' NOT NULL,
	`models` text NOT NULL,
	`auth_header` text DEFAULT 'x-api-key' NOT NULL,
	`pass_beta` integer DEFAULT false NOT NULL,
	`max_tokens_field` text DEFAULT 'max_tokens' NOT NULL,
	`max_output_tokens` integer,
	`headers` text DEFAULT '{}' NOT NULL,
	`prices` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
