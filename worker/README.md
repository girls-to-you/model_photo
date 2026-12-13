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
У Supabase SQL Editor виконайте по черзі всі файли з `supabase/migrations/` за порядком імен (якщо якийсь уже виконано, пропустіть його):
`..._init.sql`, `..._refund.sql`, `..._hardening.sql`, `..._purchase_guard.sql`, **`20261213040000_custom_price_25.sql`**.

Остання міграція змінює ціну Custom shoot зі $100 на **$25 (2500 центів)**. Ціна зашита на сервері, у функції `create_custom_order()`, яка не приймає суму від клієнта. Старі замовлення за $100 залишаються як є, повернення коштів віддає ту суму, що була сплачена. Міграцію безпечно виконувати повторно. Ціни Regular і Premium вона не чіпає.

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

Автотести: `node --experimental-transform-types --no-warnings tests/worker.test.mts` (Node 22+; потрібна копія з розширеннями `.ts` в імпортах, див. CI на Етапі 8) та `tests/db_test.sql`, `tests/db_refund_test.sql`, `tests/db_custom_price_test.sql` на тестовій базі.

## 8. Обмеження
- Ліміт запитів у Worker приблизний (на рівні ізоляту). Для жорсткого ліміту додайте правило Rate limiting у Cloudflare WAF.
- Завантаження файлів адміном (`PUT /api/admin/...`) обмежено 100 МБ; адмін-інтерфейс для цього буде на Етапі 7.

## 9. Платежі USDT TRC20 (Етап 4)
Публічні значення в `wrangler.toml`: `TRON_WALLET_ADDRESS`, `USDT_CONTRACT`, `TRONGRID_BASE`. Секрет: `TRONGRID_API_KEY`. Необов'язково для сповіщень: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
Cron: щохвилини (зіставлення платежів) і щодня о 03:00 UTC (48-годинна звірка та keep-alive для Supabase).
Правила: рахунок на $5–$500 діє 30 хв (ще 15 хв платіж, зроблений вчасно, може бути зарахований); сума рахунку містить суфікс менше $0.01, це не комісія. Зараховуються лише **підтверджені** перекази з **точною** сумою, на вашу адресу, у правильному контракті, зі статусом SUCCESS, всередині вікна рахунку, один TXID один раз.
Недоплати, переплати і платежі поза вікном **не зараховуються автоматично**, а потрапляють у `payment_events` зі статусом `unmatched` (щодня вам прийде підсумок у Telegram). Зарахувати їх можна вручну через `admin_adjust_balance` після перевірки, з журналом.
Нічого не виводиться з гаманця автоматично. Приватний ключ і seed-фраза системі не потрібні.

## 10. CSP (Content-Security-Policy) на GitHub Pages
GitHub Pages не дозволяє задавати HTTP-заголовки, тому політика додана через `<meta http-equiv="Content-Security-Policy">` у кожну сторінку (крім `404.html`). Вона забороняє будь-які скрипти, крім власних файлів сайту: `script-src 'self'`.
Дозволені джерела: Google Fonts (стилі й шрифти), Supabase і ваш Worker (`connect-src`), Worker для зображень (підписані посилання на фото). Бібліотеки supabase-js і qrcode лежать у `assets/js/vendor/`, а не на CDN. Inline-скрипти й `onerror` прибрано. Дозволено лише inline-**стилі** (`'unsafe-inline'` у `style-src`).
Обмеження meta-CSP: не діють `frame-ancestors`, `report-uri` і режим Report-Only. Якщо змінюєте адресу Worker або Supabase, оновіть `connect-src`/`img-src` у всіх HTML (тест `tests/frontend.test.mjs` перевіряє збіг із `config.js`).
Якщо після оновлення якась сторінка не працює, відкрийте консоль (F12): блокування CSP видно як `Refused to ...`. Швидкий відкат: видалити рядок `<meta http-equiv="Content-Security-Policy" ...>` зі сторінки.

## 11. Тести
- `node tests/frontend.test.mjs` (Node 18+): CSP, відсутність inline-коду, зовнішніх скриптів, `innerHTML`, звернень до таблиць балансу, логіка wallet.
- Worker: `tests/worker.test.mts`, `tests/payments.test.mts` (Node 22+, з копією коду з розширеннями `.ts` в імпортах).
- SQL: `tests/db_test.sql`, `db_refund_test.sql`, `db_hardening_test.sql`, `db_purchase_guard_test.sql`, `db_custom_price_test.sql` на тестовій базі (потрібен `tests/local_supabase_stub.sql`, лише для локальної бази).
Вручну (у браузері, телефон і комп'ютер): вхід → Wallet → створити рахунок $5 → перевірити адресу, суму, QR, таймер; відкрити сторінку на ширині 360 px і на широкому екрані; в консолі не має бути `Refused to ...`.
