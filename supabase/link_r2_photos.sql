-- Links the originals ALREADY uploaded to the private R2 bucket (model-photo-private) to catalog rows.
-- Run once in the Supabase SQL Editor. Safe to re-run. Check the keys against the R2 listing first:
-- the Worker reads exactly photos.original_path from the bucket, a wrong key means "file not found" after payment.
insert into public.photos (slug, title, description, category, tier, price_cents, original_path) values
 ('basic_model01_001','Photo 1','Standard photo from the series','Everyday','regular',50,'basic/basic_model01_001.jpg'),
 ('basic_model01_002','Photo 2','Standard photo from the series','Everyday','regular',50,'basic/basic_model01_002.jpg'),
 ('basic_model01_003','Photo 3','Standard photo from the series','Everyday','regular',50,'basic/basic_model01_003.jpg'),
 ('premium_model01_001','Premium 1','High resolution, no watermark','Premium series','premium',250,'premium/premium_model01_001.jpg'),
 ('premium_model01_002','Premium 2','High resolution, no watermark','Premium series','premium',250,'premium/premium_model01_002.jpg')
on conflict (slug) do update set original_path = excluded.original_path, tier = excluded.tier, price_cents = excluded.price_cents, is_active = true;
-- Hide the placeholder rows from seed_photos.sql (kept in the table, just not shown or sold).
update public.photos set is_active = false where slug ~ '^(reg|prem)-[0-9]+$';
