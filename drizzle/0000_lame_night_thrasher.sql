CREATE TABLE `evaluations` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`template_id` text NOT NULL,
	`overall_score` integer NOT NULL,
	`technical_score` integer NOT NULL,
	`communication_score` integer NOT NULL,
	`confidence_score` integer NOT NULL,
	`question_evaluations` text NOT NULL,
	`transcript` text NOT NULL,
	`actionable_summary` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `interview_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluations_session_id_unique` ON `evaluations` (`session_id`);--> statement-breakpoint
CREATE INDEX `evaluations_user_id_idx` ON `evaluations` (`user_id`);--> statement-breakpoint
CREATE INDEX `evaluations_session_id_idx` ON `evaluations` (`session_id`);--> statement-breakpoint
CREATE INDEX `evaluations_template_id_idx` ON `evaluations` (`template_id`);--> statement-breakpoint
CREATE INDEX `evaluations_created_at_idx` ON `evaluations` (`created_at`);--> statement-breakpoint
CREATE TABLE `interview_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`livekit_room_name` text NOT NULL,
	`current_question_index` integer DEFAULT 0 NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interview_sessions_user_id_idx` ON `interview_sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `interview_sessions_template_id_idx` ON `interview_sessions` (`template_id`);--> statement-breakpoint
CREATE INDEX `interview_sessions_status_idx` ON `interview_sessions` (`status`);--> statement-breakpoint
CREATE INDEX `interview_sessions_created_at_idx` ON `interview_sessions` (`created_at`);--> statement-breakpoint
CREATE TABLE `template_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`question_text` text NOT NULL,
	`target_ballpark` text NOT NULL,
	`max_time_seconds` integer DEFAULT 120 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `template_questions_template_id_idx` ON `template_questions` (`template_id`);--> statement-breakpoint
CREATE INDEX `template_questions_order_idx` ON `template_questions` (`order_index`);--> statement-breakpoint
CREATE TABLE `templates` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`topics` text NOT NULL,
	`reference_urls` text NOT NULL,
	`question_count` integer DEFAULT 10 NOT NULL,
	`estimated_duration_minutes` integer DEFAULT 20 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `templates_user_id_idx` ON `templates` (`user_id`);--> statement-breakpoint
CREATE INDEX `templates_created_at_idx` ON `templates` (`created_at`);