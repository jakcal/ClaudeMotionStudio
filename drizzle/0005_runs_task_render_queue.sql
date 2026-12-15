CREATE TABLE `render_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`video_id` text NOT NULL,
	`lang` text NOT NULL,
	`kind` text DEFAULT 'code' NOT NULL,
	`reason` text,
	`state` text DEFAULT 'queued' NOT NULL,
	`error` text,
	`log` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer
);
--> statement-breakpoint
CREATE INDEX `render_jobs_state` ON `render_jobs` (`state`);--> statement-breakpoint
CREATE INDEX `render_jobs_video` ON `render_jobs` (`video_id`);--> statement-breakpoint
ALTER TABLE `runs` ADD `task` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `subject` text;