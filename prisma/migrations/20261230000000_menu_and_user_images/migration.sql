-- Add nullable object-storage keys for menu item images and user profile images.
ALTER TABLE "MenuItem" ADD COLUMN "imageKey" VARCHAR(255);
ALTER TABLE "User" ADD COLUMN "imageKey" VARCHAR(255);
