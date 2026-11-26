ALTER TABLE `cofre_statements` ADD `cycle_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `cofre_user_cycle` ON `cofre_statements` (`user_id`,`cycle_key`);