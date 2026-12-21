-- Add covers to the existing catalog drafts only if the owner has not added a photo.
UPDATE tour_packages
SET image_paths = '/images/kainchi-dham-wide.webp'
WHERE id = 'catalog-kainchi-dham' AND trim(image_paths) = '';
--> statement-breakpoint
UPDATE tour_packages
SET image_paths = '/images/rishikesh-wide.webp'
WHERE id = 'catalog-haridwar-rishikesh' AND trim(image_paths) = '';
