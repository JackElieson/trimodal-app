CREATE TABLE `exercise_bars` (
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`bar_kg` real NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `exercise_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`primary_muscle` text,
	`region` text NOT NULL,
	`category` text NOT NULL,
	`loading_type` text NOT NULL,
	`is_unilateral` integer DEFAULT false NOT NULL,
	`custom_by_user_id` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`custom_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`display_name` text,
	`sex` text,
	`birth_year` integer,
	`weight_kg` real,
	`units` text DEFAULT 'metric' NOT NULL,
	`week_start` integer DEFAULT 1 NOT NULL,
	`resting_hr` integer,
	`max_hr` integer,
	`zone_model` text,
	`measured_resting_hr` integer,
	`experience_level` text,
	`baseline_sessions_per_week` integer,
	`baseline_minutes_per_session` integer,
	`baseline_rpe` integer,
	`modalities` text,
	`bar_weight_kg` real,
	`plate_set_kg` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `routine_items` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_id` text NOT NULL,
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`order_in_routine` integer NOT NULL,
	`target_sets` integer DEFAULT 3 NOT NULL,
	`target_reps` integer,
	`target_weight` real,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `routine_items_routine` ON `routine_items` (`routine_id`);--> statement-breakpoint
CREATE TABLE `routines` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`sport` text NOT NULL,
	`start_time` integer NOT NULL,
	`duration_min` integer NOT NULL,
	`distance_meters` real,
	`rpe` integer NOT NULL,
	`srpe` integer NOT NULL,
	`notes` text,
	`environment` text,
	`session_type` text DEFAULT 'endurance' NOT NULL,
	`intensity_zone` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_id` text,
	`avg_heart_rate` integer,
	`minutes_z1` integer,
	`minutes_z2` integer,
	`minutes_z3` integer,
	`minutes_threshold` integer,
	`minutes_severe` integer,
	`hr_histogram` text,
	`rpe_estimated` integer DEFAULT false NOT NULL,
	`modality` text,
	`rpe_source` text DEFAULT 'athlete' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_user_start` ON `sessions` (`user_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `sets` (
	`id` text PRIMARY KEY NOT NULL,
	`strength_session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`order_in_session` integer NOT NULL,
	`reps` integer NOT NULL,
	`weight` real NOT NULL,
	`rpe` integer,
	`rir` integer,
	`set_type` text DEFAULT 'working' NOT NULL,
	`tempo` text,
	`rest_sec` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sets_user` ON `sets` (`user_id`);--> statement-breakpoint
CREATE INDEX `sets_session` ON `sets` (`strength_session_id`);--> statement-breakpoint
CREATE TABLE `strength_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`start_time` integer NOT NULL,
	`duration_min` integer NOT NULL,
	`rpe` integer NOT NULL,
	`srpe` integer NOT NULL,
	`focus` text,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `strength_sessions_user_start` ON `strength_sessions` (`user_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`time_zone` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wellness_entries` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`sleep` integer NOT NULL,
	`soreness` integer NOT NULL,
	`mood` integer NOT NULL,
	`energy` integer NOT NULL,
	`motivation` integer NOT NULL,
	`resting_hr` integer,
	`hrv` integer,
	`note` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
