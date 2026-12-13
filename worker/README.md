# Worker `model-photo` — розгортання та перевірка

## 1. Що в Worker
JWT перевіряється на сервері для кожного запиту (через Supabase Auth). `user_id` береться лише з перевіреного токена.
Гроші змінюються тільки захищеними SQL-функціями (атомарно). CORS дозволено лише для `https://girls-to-you.github.io`.
Платежі USDT (`/api/deposits/*`) поки повертають 501: це Етап 4.

## 2. Секрети (Cloudflare Dashboard → Workers → model-photo → Settings → Variables and Secrets → Add → Secret)
| Назва | Значення |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | уже додано |
| `FILE_SIGNING_SECRET` | довільний довгий рядок, згенеруйте: `openssl rand -base64 48` (або будь-який менеджер паролів) |

`SUPABASE_URL`, Publishable Key і `ALLOWED_ORIGIN` лежать у `wrangler.toml` (вони не секретні). Секрети в Git не кладіть.

## 3. SQL
У Supabase SQL Editor виконайте по черзі: `supabase/migrations/20261213010000_refund.sql` (якщо `..._init.sql` ще не виконано, спершу його).

## 4. Розгортання коду
**Варіант A (без термінала):** Cloudflare → Workers → model-photo → Settings → Builds → Connect → ваш репозиторій `model_photo`, Root directory: `worker`, Deploy command: `npx wrangler deploy`. Кожен push у `main` розгортатиме Worker.
**Варіант B (термінал):** `cd worker && npm install && npx wrangler deploy` (потрібен вхід `npx wrangler login`).

## 5. R2 (для видачі оригіналів, потрібен перед тестом покупки фото)
1. Cloudflare → R2 → Create bucket `model-photo-private`. Не вмикайте публічний доступ.
2. Блок `[[r2_buckets]]` у `wrangler.toml` уже підключений (binding `R2_PRIVATE`, bucket `model-photo-private`). Bucket має існувати до розгортання, інакше деплой завершиться помилкою.

## 6. Підключення сайту
У `assets/js/config.js` вкажіть `API_BASE = "https://model-photo.<ваш-піддомен>.workers.dev"` (адреса видна в Dashboard) і завантажіть файл у репозиторій.

## 7. Перевірка
```
curl https://<worker>/api/health                      # {"ok":true}
curl -i https://<worker>/api/wallet/balance           # 401 без токена
curl -i -X OPTIONS https://<worker>/api/wallet/balance -H "Origin: https://evil.example"            # 403
curl -i -X OPTIONS https://<worker>/api/wallet/balance -H "Origin: https://girls-to-you.github.io"  # 204 + CORS
```
З токеном: увійдіть на сайті, у консолі браузера (F12) виконайте
`(await import('./assets/js/auth.js')).getToken().then(console.log)` і підставте токен у
`curl -H "Authorization: Bearer <токен>" https://<worker>/api/wallet/balance`. Токен живе близько години; нікому його не надсилайте.

Автотести: `node --experimental-transform-types --no-warnings tests/worker.test.mts` (Node 22+; потрібна копія з розширеннями `.ts` в імпортах, див. CI на Етапі 8) та `tests/db_test.sql`, `tests/db_refund_test.sql` на тестовій базі.

## 8. Обмеження
- Ліміт запитів у Worker приблизний (на рівні ізоляту). Для жорсткого ліміту додайте правило Rate limiting у Cloudflare WAF.
- Завантаження файлів адміном (`PUT /api/admin/...`) обмежено 100 МБ; адмін-інтерфейс для цього буде на Етапі 7.
