-- Catalog records (metadata only). Run once in the Supabase SQL Editor. Safe to re-run.
-- slug = the teaser file name in assets/photos/{regular|premium}/<slug>.jpg (pre-blurred copy).
-- Originals are uploaded afterwards through the admin API (PUT /api/admin/photos/:id/original) and stay private.
insert into public.photos (slug, title, description, category, tier, price_cents) values
 ('reg-01','Morning coffee','Standard photo from the series','Everyday','regular',50),
 ('reg-02','City at dusk','Standard photo from the series','Everyday','regular',50),
 ('reg-03','Summer dress','Standard photo from the series','Everyday','regular',50),
 ('reg-04','By the window','Standard photo from the series','Everyday','regular',50),
 ('reg-05','Autumn park','Standard photo from the series','Everyday','regular',50),
 ('reg-06','Library','Standard photo from the series','Everyday','regular',50),
 ('reg-07','Waterfront','Standard photo from the series','Everyday','regular',50),
 ('reg-08','Rainy day','Standard photo from the series','Everyday','regular',50),
 ('prem-01','Evening look','High resolution, no watermark','Premium series','premium',100),
 ('prem-02','Golden hour','High resolution, no watermark','Premium series','premium',100),
 ('prem-03','Studio, silk','High resolution, no watermark','Premium series','premium',100),
 ('prem-04','Winter collection','High resolution, no watermark','Premium series','premium',100),
 ('prem-05','Runway','High resolution, no watermark','Premium series','premium',100),
 ('prem-06','Night boulevard','High resolution, no watermark','Premium series','premium',100)
on conflict (slug) do nothing;
