CREATE TABLE homepage_promotions (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL DEFAULT 0,
  slides TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(slides))
);
--> statement-breakpoint
INSERT INTO homepage_promotions(id) VALUES(1);
