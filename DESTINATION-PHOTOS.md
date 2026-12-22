# Laadli Travels — destination photo follow-up

This is a small source-only patch for the earlier Laadli Travels package update (migration 0009). Back up your project and apply that earlier update first. Extract this archive into the existing root, preserving the folders. If you have edited these files since receiving the earlier patch, merge the changes instead of blindly overwriting them.

## Included

- Kainchi Dham (Neem Karoli Baba temple) and Rishikesh (Ram Jhula) photographs, both licensed CC BY-SA 4.0, with source attribution in the route pages, package detail pages, and docs/IMAGE_CREDITS.md.
- Local 640x420 and 1140x630 WebP images, cropped, resized, and stripped of embedded metadata. No external photo requests are made by visitors.
- Homepage Popular Trips cards and individual destination pages use these photographs.
- Migration 0010 fills the cover photo of the existing Kainchi Dham Spiritual Tour and Haridwar–Rishikesh catalog drafts if they have no photo already. It does not create new packages, publish drafts, change prices, or replace an existing photo.

## Local setup

Run from the existing project root, using its pinned Node and pnpm versions:

    pnpm db:migrate
    pnpm build
    pnpm dev

Check the homepage and /routes/kainchi-dham and /routes/rishikesh. In Admin > Packages, inspect the two package covers and publish as appropriate. If your package IDs differ from the seeded IDs, enter /images/kainchi-dham-wide.webp or /images/rishikesh-wide.webp into the appropriate package's Cover and gallery photos field manually. Keep the credits when redistributing.

Before production deployment, back up your database and follow the existing deployment guide. Apply 0010 to your configured remote D1 only after local validation, then deploy your frontend. No production deployment or live database edits were performed here.

## Checks

Astro check reported zero errors and zero warnings (seven existing deprecation hints). The Astro static build generated 27 pages. Both destination photos, links, alt text and generated assets were checked in the output. All 11 migrations ran successfully in isolated SQLite. Additional tests verified existing owner photo preservation and unchanged price/publication flags. Full Worker/D1, end-to-end browser and live-email verification were not performed.
