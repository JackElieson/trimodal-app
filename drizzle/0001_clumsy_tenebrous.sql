CREATE TABLE `daily_readings` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`resting_hr` integer,
	`hrv_last_night` integer,
	`hrv_weekly_avg` integer,
	`hrv_balanced_low` integer,
	`hrv_balanced_upper` integer,
	`hrv_status` text,
	`sleep_seconds` integer,
	`sleep_score` integer,
	`deep_sleep_seconds` integer,
	`rem_sleep_seconds` integer,
	`awake_seconds` integer,
	`body_battery_high` integer,
	`body_battery_low` integer,
	`stress_avg` integer,
	`kcal_resting` integer,
	`kcal_active` integer,
	`kcal_total` integer,
	`vo2max` real,
	`vo2max_cycling` real,
	`source` text DEFAULT 'garmin' NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `garmin_activities` (
	`user_id` text NOT NULL,
	`activity_id` text NOT NULL,
	`name` text,
	`type_key` text,
	`parent_type_key` text,
	`start_time` integer NOT NULL,
	`timer_sec` integer NOT NULL,
	`elapsed_sec` integer NOT NULL,
	`distance_meters` real,
	`avg_hr` integer,
	`max_hr` integer,
	`zone_sec` text,
	`aerobic_effect` real,
	`anaerobic_effect` real,
	`training_load` real,
	`vo2max` real,
	`total_sets` integer,
	`active_sets` integer,
	`disposition` text DEFAULT 'new' NOT NULL,
	`session_id` text,
	`raw` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `activity_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `garmin_activities_user_start` ON `garmin_activities` (`user_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `garmin_sync` (
	`user_id` text PRIMARY KEY NOT NULL,
	`backfill_from` text,
	`activities_through` text,
	`readings_through` text,
	`last_attempt_at` integer,
	`last_success_at` integer,
	`last_error` text,
	`last_outcome` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `weight_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`measured_at` integer NOT NULL,
	`day` text NOT NULL,
	`weight_kg` real NOT NULL,
	`body_fat_percent` real,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `weight_entries_user_day` ON `weight_entries` (`user_id`,`day`);--> statement-breakpoint
ALTER TABLE `profiles` ADD `measured_max_hr` integer;--> statement-breakpoint
ALTER TABLE `strength_sessions` ADD `duration_source` text DEFAULT 'clock' NOT NULL;--> statement-breakpoint
ALTER TABLE `strength_sessions` ADD `logged_duration_min` integer;--> statement-breakpoint
ALTER TABLE `strength_sessions` ADD `garmin_activity_id` text;