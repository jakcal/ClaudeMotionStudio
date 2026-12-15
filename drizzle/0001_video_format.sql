ALTER TABLE `video_briefs` ADD `length` text;--> statement-breakpoint
ALTER TABLE `video_briefs` ADD `pace` text;--> statement-breakpoint
ALTER TABLE `video_ideas` ADD `length` text;--> statement-breakpoint
ALTER TABLE `video_ideas` ADD `pace` text;--> statement-breakpoint
ALTER TABLE `video_projects` ADD `length` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `video_projects` ADD `pace` text DEFAULT 'balanced' NOT NULL;--> statement-breakpoint
ALTER TABLE `videos` ADD `length` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `pace` text;