CREATE TABLE `video_sfx` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tags` text DEFAULT '' NOT NULL,
	`duration` real DEFAULT 0 NOT NULL,
	`peak` real DEFAULT 0 NOT NULL,
	`gain` real DEFAULT 0.3 NOT NULL,
	`source` text,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `video_briefs` ADD `vfx` text;--> statement-breakpoint
ALTER TABLE `video_projects` ADD `vfx` text DEFAULT '[]' NOT NULL;