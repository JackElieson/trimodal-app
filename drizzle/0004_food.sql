CREATE TABLE `favorite_foods` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`kcal` integer DEFAULT 0 NOT NULL,
	`protein` integer DEFAULT 0 NOT NULL,
	`carbs` integer DEFAULT 0 NOT NULL,
	`fat` integer DEFAULT 0 NOT NULL,
	`saturated_fat` integer DEFAULT 0 NOT NULL,
	`sugars` integer DEFAULT 0 NOT NULL,
	`fiber` integer DEFAULT 0 NOT NULL,
	`sodium` integer DEFAULT 0 NOT NULL,
	`ingredients` text DEFAULT '[]' NOT NULL,
	`image_url` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `favorite_foods_user` ON `favorite_foods` (`user_id`);--> statement-breakpoint
CREATE TABLE `food_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`logged_at` integer NOT NULL,
	`day` text NOT NULL,
	`name` text NOT NULL,
	`kcal` integer DEFAULT 0 NOT NULL,
	`protein` integer DEFAULT 0 NOT NULL,
	`carbs` integer DEFAULT 0 NOT NULL,
	`fat` integer DEFAULT 0 NOT NULL,
	`saturated_fat` integer DEFAULT 0 NOT NULL,
	`sugars` integer DEFAULT 0 NOT NULL,
	`fiber` integer DEFAULT 0 NOT NULL,
	`sodium` integer DEFAULT 0 NOT NULL,
	`ingredients` text DEFAULT '[]' NOT NULL,
	`image_url` text,
	`origin` text DEFAULT 'typed' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `food_logs_user_day` ON `food_logs` (`user_id`,`day`);--> statement-breakpoint
CREATE TABLE `nutrition_plans` (
	`user_id` text PRIMARY KEY NOT NULL,
	`dob` text,
	`sex` text DEFAULT 'other' NOT NULL,
	`activity_level` text DEFAULT 'sedentary' NOT NULL,
	`height_cm` real DEFAULT 0 NOT NULL,
	`weight_kg` real DEFAULT 0 NOT NULL,
	`weight_goal_kg` real DEFAULT 0 NOT NULL,
	`direction` text DEFAULT 'maintain' NOT NULL,
	`change_kg_per_week` real DEFAULT 0 NOT NULL,
	`calories` integer NOT NULL,
	`protein` integer NOT NULL,
	`fat` integer NOT NULL,
	`carbs` integer NOT NULL,
	`water_ml` integer NOT NULL,
	`suggested_calories` integer DEFAULT 0 NOT NULL,
	`suggested_protein` integer DEFAULT 0 NOT NULL,
	`suggested_fat` integer DEFAULT 0 NOT NULL,
	`suggested_carbs` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `water_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`logged_at` integer NOT NULL,
	`ml` integer NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `water_entries_user_day` ON `water_entries` (`user_id`,`day`);