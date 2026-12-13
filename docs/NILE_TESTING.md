# Тестування платежів на Nile (testnet TRON)

Мета: перевірити весь шлях «рахунок → переказ → зарахування» без реальних грошей і **без зачіпання production**.

## Принцип ізоляції (важливо)
Nile-Worker **не можна** підключати до production-бази Supabase. Тестові USDT безкоштовні, тож будь-хто міг би надіслати їх на потрібну суму й «оплатити» справжній рахунок. Тому тест іде на окремому тестовому проєкті Supabase (безкоштовний план дозволяє 2 проєкти) і окремому Worker `model-photo-nile`. Production `wrangler.toml`, секрети, база й GitHub Pages **не змінюються**. Сайт для тесту збирається локально й нікуди не публікується.

## Крок 1. Тестовий проєкт Supabase
1. supabase.com → New project (наприклад `model-photo-nile-test`).
2. SQL Editor: виконайте по черзі файли з `supabase/migrations/` (усі 4, за порядком назв).
3. Authentication → Sign In / Providers → Email: вимкніть «Confirm email» (лише в тестовому проєкті).
4. Запишіть: Project URL, Publishable key, Service Role key (його тримайте лише для кроку 3).

## Крок 2. Налаштувати `worker/wrangler.nile.toml`
Замініть `REPLACE_WITH_NILE_TEST_SUPABASE_URL` і `REPLACE_WITH_NILE_TEST_SUPABASE_PUBLISHABLE_KEY`. Звірте `USDT_CONTRACT` на nile.tronscan.org: це має бути той тестовий USDT, який вам видав кран. Якщо контракт інший, впишіть його. Файл коміттіть тільки без секретів (там їх немає).

## Крок 3. Розгорнути Nile-Worker вручну (автодеплою немає)
```
cd worker
npx wrangler deploy -c wrangler.nile.toml
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY -c wrangler.nile.toml     # ключ ТЕСТОВОГО проєкту
npx wrangler secret put FILE_SIGNING_SECRET -c wrangler.nile.toml           # будь-який довгий випадковий рядок
npx wrangler secret put TRONGRID_API_KEY -c wrangler.nile.toml              # необов'язково на Nile
```
Адреса Worker: `https://model-photo-nile.<піддомен>.workers.dev`. Cloudflare Builds цей файл не використовує.

## Крок 4. Зібрати локальний сайт
```
python3 tools/make_nile_build.py --supabase-url https://TEST.supabase.co --supabase-key sb_publishable_... --worker-url https://model-photo-nile.X.workers.dev
cd nile-build && python3 -m http.server 8080
```
Відкрийте http://localhost:8080 (угорі помаранчева смуга NILE TEST BUILD). Скрипт відмовиться працювати з production-адресами і з секретним ключем.

## Крок 5. Тестові кошти
Для відправника потрібні тестові **TRX** (за комісію) і тестові **USDT** з крана Nile (nileex.io). Адреса отримувача: `TE3G3U7p6EZ8xSFWpGtmQXMjeuqs1ojDiY` (або будь-який інший тестовий гаманець, якщо змінили його у wrangler.nile.toml).

## Крок 6. Сценарії (відмічайте результат)
| # | Дія | Очікується |
|---|---|---|
| 1 | Зареєструватись, Wallet → $5 → Create invoice | адреса, точна сума (5.00xxxx), QR, таймер, ID |
| 2 | Надіслати **точну** суму | за 1-3 хв статус Paid, баланс $5.00, запис у Transactions |
| 3 | Новий рахунок, надіслати ту саму суму повторно (інший TXID) | другий переказ **не** зараховується (рахунок закритий) |
| 4 | Новий рахунок, надіслати **меншу** суму | не зараховується; у `payment_events` статус `unmatched` |
| 5 | Новий рахунок, надіслати **більшу** суму | не зараховується автоматично; `unmatched` |
| 6 | Надіслати інший токен/на іншу адресу | ігнорується |
| 7 | Дати рахунку прострочитись | таймер 0:00, повідомлення про підтримку, потім Expired |
| 8 | Перезавантажити сторінку під час рахунку | рахунок відновився з `?order=` |
| 9 | Wallet → «Top-up invoices» | усі рахунки зі статусами; чужих немає (спробуйте з другим акаунтом) |

Перевірка в базі тестового проєкту (SQL Editor): `select status, tx_hash, amount_usdt from payment_events order by created_at desc;` і `select status, amount_cents from deposit_orders order by created_at desc;`.

## Крок 7. Прибирання
Видаліть Worker `model-photo-nile` у Cloudflare і тестовий проєкт Supabase, видаліть папку `nile-build`.

## Що тест НЕ доводить
Nile це не Mainnet. Формати відповідей TronGrid мають збігатися, але після Nile обов'язковий один реальний платіж на мінімальну суму ($5) у Mainnet, перш ніж відкривати магазин. Production-конфігурація Mainnet цим тестом не змінюється й не перевіряється.
