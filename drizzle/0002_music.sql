CREATE TABLE `video_music` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`mood` text DEFAULT '' NOT NULL,
	`bpm` real,
	`drop` real DEFAULT 0 NOT NULL,
	`duration` real DEFAULT 0 NOT NULL,
	`source` text,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `video_projects` ADD `music` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `music` text;