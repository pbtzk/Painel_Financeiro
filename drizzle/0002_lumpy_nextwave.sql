CREATE TABLE `cofre_months` (
	`user_id` text NOT NULL,
	`month` text NOT NULL,
	`data` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `month`)
);
