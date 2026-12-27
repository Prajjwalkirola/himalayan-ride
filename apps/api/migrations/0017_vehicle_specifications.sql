-- Optional public specifications; existing albums remain valid with unknown values.
ALTER TABLE portfolio_albums ADD COLUMN vehicle_ac TEXT
CHECK (vehicle_ac IS NULL OR (vehicle_id IS NOT NULL AND vehicle_ac IN ('AVAILABLE','NOT_AVAILABLE')));
--> statement-breakpoint
ALTER TABLE portfolio_albums ADD COLUMN vehicle_luggage TEXT
CHECK (vehicle_luggage IS NULL OR (vehicle_id IS NOT NULL AND length(trim(vehicle_luggage)) BETWEEN 1 AND 120 AND length(vehicle_luggage) <= 120));
