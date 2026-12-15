CREATE TABLE `runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stage` text NOT NULL,
	`model` text NOT NULL,
	`started_at` integer NOT NULL,
	`duration_ms` integer,
	`exit_code` integer,
	`ok` integer DEFAULT false NOT NULL,
	`cost_usd` real,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_read_tokens` integer,
	`cache_write_tokens` integer,
	`num_turns` integer,
	`tools_used` text,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `runs_started` ON `runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `video_alerts` (
	`key` text PRIMARY KEY NOT NULL,
	`sent_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `video_briefs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`langs` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`done_at` text
);
--> statement-breakpoint
CREATE TABLE `video_ideas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`brief_id` integer,
	`title` text NOT NULL,
	`hook` text,
	`angle` text,
	`pillar` integer,
	`why` text,
	`status` text DEFAULT 'proposed' NOT NULL,
	`video_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `video_ideas_status` ON `video_ideas` (`status`);--> statement-breakpoint
CREATE TABLE `video_languages` (
	`code` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`label` text NOT NULL,
	`rtl` integer DEFAULT false NOT NULL,
	`words_per_sec` real DEFAULT 2.5 NOT NULL,
	`voice` text,
	`voice_id` text,
	`guide` text DEFAULT '' NOT NULL,
	`sort` integer DEFAULT 100 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `video_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`brief` text DEFAULT '' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`brand` text DEFAULT '{}' NOT NULL,
	`langs` text DEFAULT '["en","fr","dar"]' NOT NULL,
	`per_day` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_projects_prefix_unique` ON `video_projects` (`prefix`);--> statement-breakpoint
CREATE TABLE `video_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`video_id` text NOT NULL,
	`lang` text,
	`scope` text DEFAULT 'any' NOT NULL,
	`text` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`done_at` text
);
--> statement-breakpoint
CREATE INDEX `video_requests_video` ON `video_requests` (`video_id`);--> statement-breakpoint
CREATE INDEX `video_requests_status` ON `video_requests` (`status`);--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`day` text NOT NULL,
	`pillar` integer NOT NULL,
	`mode` text NOT NULL,
	`feature` text NOT NULL,
	`business_type` text,
	`angle` text NOT NULL,
	`hook_en` text NOT NULL,
	`hook_fr` text NOT NULL,
	`hook_dar` text NOT NULL,
	`hooks` text DEFAULT '{}' NOT NULL,
	`status` text NOT NULL,
	`fail_reason` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`scripts_md` text,
	`work_dir` text,
	`ready_dir` text,
	`langs` text DEFAULT '["en","fr","dar"]' NOT NULL,
	`renders` text DEFAULT '{}' NOT NULL,
	`voice_reminded_at` text,
	`notified` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `videos_day` ON `videos` (`day`);--> statement-breakpoint
CREATE INDEX `videos_status` ON `videos` (`status`);