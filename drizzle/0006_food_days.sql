CREATE TABLE `food_days` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`logged` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
