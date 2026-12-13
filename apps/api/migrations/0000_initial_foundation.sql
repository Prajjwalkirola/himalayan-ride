CREATE TABLE `business_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`timezone` text DEFAULT 'Asia/Kolkata' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "single_business" CHECK("business_settings"."id" = 1),
	CONSTRAINT "business_timezone" CHECK("business_settings"."timezone" = 'Asia/Kolkata')
);
--> statement-breakpoint
CREATE TABLE `vehicles` (
	`id` text PRIMARY KEY NOT NULL,
	`model` text NOT NULL,
	`registered_seats` integer NOT NULL,
	`passenger_capacity` integer NOT NULL,
	`active` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "model_length" CHECK(length(trim("vehicles"."model")) between 2 and 100),
	CONSTRAINT "whole_seats" CHECK(typeof("vehicles"."registered_seats") = 'integer' and typeof("vehicles"."passenger_capacity") = 'integer'),
	CONSTRAINT "driver_seat_excluded" CHECK("vehicles"."passenger_capacity" >= 1 and "vehicles"."registered_seats" > "vehicles"."passenger_capacity"),
	CONSTRAINT "vehicle_active_boolean" CHECK("vehicles"."active" in (0, 1))
);
