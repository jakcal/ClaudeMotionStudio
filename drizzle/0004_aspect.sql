ALTER TABLE `video_briefs` ADD `aspect` text;--> statement-breakpoint
ALTER TABLE `video_ideas` ADD `aspect` text;--> statement-breakpoint
ALTER TABLE `video_projects` ADD `aspect` text DEFAULT '9:16' NOT NULL;--> statement-breakpoint
ALTER TABLE `videos` ADD `aspect` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `source_video` text;