# Переменные окружения

Шаблон: [.env.example](../.env.example). API и воркер проверяют значения в `apps/api/src/core/env.ts`. Локально ничего задавать не нужно. Прод: `infra/.env.prod`.

> **Комментарии только отдельной строкой.** Docker Compose читает строку `NODE_ENV=    # production` как значение `# production`. В шаблоне пояснения стоят над переменными, не переносите их в конец строки.

Колонка «Прод»: **код** означает, что без значения в проде процесс не стартует; **да** означает, что процесс стартует, но работать не будет как надо; **нет** означает, что значение по умолчанию годится. Пустая строка равна отсутствию значения (для API и воркера).

## Бренд и адреса

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_BRAND_NAME` | название | `Novalbum` | нет | владелец |
| `NEXT_PUBLIC_BRAND_DOMAIN` | домен бренда | `localhost:3000` | да | владелец |
| `NEXT_PUBLIC_BRAND_SUPPORT_EMAIL` | поддержка | `support@example.com` | да | владелец |
| `NEXT_PUBLIC_BRAND_ABUSE_EMAIL` | сюда приходят обращения о контенте | `abuse@example.com` | да | владелец |
| `NEXT_PUBLIC_BRAND_LEGAL_ENTITY` | юрлицо | `Novalbum` | да | владелец |
| `LEGAL_PUBLISHED` | `true` открывает `/terms`, `/privacy`, `/dpa`, ссылки внизу сайта и строку при регистрации | выключено | да до боевых платежей | решение владельца после юриста |
| `LEGAL_ADDRESS` | адрес юрлица в этих текстах | нет | вместе с `LEGAL_PUBLISHED` | владелец |
| `LEGAL_DATE` | дата вступления в силу, как её читать: `01.03.2027` | нет | вместе с `LEGAL_PUBLISHED` | владелец |
| `APP_HOST` | имя хоста для Caddy | нет | да | DNS |
| `APP_URL` | адрес сайта: ссылки, QR, проверка Origin, `Secure` у cookie | `http://localhost:3000` | да | DNS |
| `MEDIA_URL` | публичная база превью | API: `http://127.0.0.1:9000/media`; web: то же | да | домен бакета R2 |
| `ACME_EMAIL` | e-mail для сертификатов | нет | да | владелец |
| `TRUST_PROXY` | число доверенных прокси | `1` | нет | 1 при одном Caddy |
| `NODE_ENV` | `development`, `test`, `production` | `development` (в образах `production`) | да | `production` |
| `API_URL` | откуда web ходит в API | `http://127.0.0.1:4000` | задан в compose (`http://api:4000`) | |
| `PORT` | порт API (и web) | API `4000` | задан в compose | |
| `HOSTNAME` | адрес прослушивания web | в образе `0.0.0.0` | задан в compose | |
| `WORKER_PORT` | health воркера | `4001` | задан в compose | |

## Секреты и база

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `APP_SECRET` | подпись cookie, PIN-proof; не короче 16 знаков | dev-значение | код | `openssl rand -hex 32` |
| `FACES_TOKEN` | токен между API/воркером и faces | dev-значение | код | `openssl rand -hex 32` |
| `METRICS_TOKEN` | доступ к `/api/metrics` | нет | нет (без него метрики 404) | `openssl rand -hex 32` |
| `POSTGRES_PASSWORD` | пароль БД | нет | да | `openssl rand -hex 32` |
| `POSTGRES_USER` | пользователь БД | `app` | нет | |
| `POSTGRES_DB` | имя БД | `app` | нет | |
| `DATABASE_URL` | строка подключения | локальная dev-БД | да | из трёх выше, хост `postgres` |
| `REDIS_URL` | Redis | `redis://127.0.0.1:6380` | да | `redis://redis:6379` |

## Хранилище

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `S3_ENDPOINT` | оригиналы и архив | `http://127.0.0.1:9000` | да | Cloudflare R2, адрес уже в `.env.example` |
| `S3_PUBLIC_ENDPOINT` | адрес для presigned URL и CSP | `http://127.0.0.1:9000` | да | тот же |
| `S3_REGION` | регион | `eu-central` | да | R2 |
| `S3_ACCESS_KEY` | ключ | dev | да | R2 |
| `S3_SECRET_KEY` | секрет | dev | код | R2 |
| `S3_PATH_STYLE` | path-style адреса | `true` (web считает virtual-host только при `false`) | нет | |
| `S3_BUCKET_ORIGINALS` | бакет оригиналов | `originals` | да | R2 |
| `S3_BUCKET_ARCHIVE` | бакет архива | `archive` | да | R2 |
| `S3_BUCKET_MEDIA` | бакет превью | `media` | да | Cloudflare R2 |
| `MEDIA_S3_ENDPOINT` | отдельное хранилище превью; пусто = основное | нет | да | R2 |
| `MEDIA_S3_REGION` | регион | `auto` | нет | |
| `MEDIA_S3_ACCESS_KEY` | ключ R2 | пусто | код, если задан endpoint | R2 |
| `MEDIA_S3_SECRET_KEY` | секрет R2 | пусто | код, если задан endpoint | R2 |
| `CLOUDFLARE_ZONE_ID` | очистка кэша удалённых фото | нет | да | панель Cloudflare |
| `CLOUDFLARE_API_TOKEN` | право Zone / Cache Purge | нет | да | Cloudflare |
| `ARCHIVE_DRIVER` | `bucket` или `delete` | `bucket` | нет | |
| `ARCHIVE_MONTHS` | возраст для архива | `12` | нет | |

## Бэкапы (только compose)

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `BACKUP_S3_ENDPOINT` | хост без `https://` | нет | да | R2, позже другой провайдер |
| `BACKUP_S3_REGION` | регион | нет | да | |
| `BACKUP_S3_BUCKET` | бакет | нет | да | |
| `BACKUP_S3_ACCESS_KEY` | ключ | нет | да | отдельный ключ |
| `BACKUP_S3_SECRET_KEY` | секрет | нет | да | |
| `BACKUP_PASSPHRASE` | шифрование копий; хранить и вне сервера | нет | да | `openssl rand -hex 32` |
| `BACKUP_HOUR` | час полной копии, UTC (запуск в HH:30) | `2` | нет | |
| `BACKUP_PING_URL` | heartbeat после успешной копии | нет | нет | uptime-сервис |
| `BACKUP_S3_URI_STYLE` | стиль адресов pgBackRest; нет в `.env.example` | `path` | нет | |
| `BACKUP_S3_VERIFY_TLS` | проверка TLS; нет в `.env.example` | `y` | нет (`n` только в репетиции) | |

## Память сервера (только compose)

По умолчанию рассчитано на 8 ГБ. На 16 ГБ поставьте значения из последнего столбца.

| Переменная | Назначение | По умолчанию | 16 ГБ |
| --- | --- | --- | --- |
| `WORKER_MEMORY` | предел обработчика фото и видео | `4g` | `6g` |
| `POSTGRES_MEMORY` | предел базы | `2g` | `4g` |
| `PG_SHARED_BUFFERS` | кэш базы | `512MB` | `1GB` |

## Почта и платежи

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `MAIL_DRIVER` | `smtp` или `brevo` | `smtp` | код: `brevo` или `smtp` с нелокальным `SMTP_URL` | |
| `MAIL_FROM` | адрес отправителя | `no-reply@example.com` | да | домен с SPF, DKIM, DMARC |
| `BREVO_API_KEY` | ключ Brevo | нет | код при `brevo` | Brevo |
| `SMTP_URL` | SMTP | `smtp://127.0.0.1:1025` | при `smtp` | |
| `BILLING_DRIVER` | `fake` или `creem` | `fake` | код: `creem`. С `fake` процесс в проде не стартует, исключение только для репетиции (`REHEARSAL=yes`) | |
| `CREEM_API_KEY` | ключ API | нет | код при `creem` | Creem |
| `CREEM_WEBHOOK_SECRET` | подпись вебхука | локальное значение | код при `creem` | Creem |
| `CREEM_LIVE` | `true` = боевой режим | `false` | да после тестов | |
| `CREEM_PRODUCTS` | JSON `{"start:month":"prod_...","event:once":"prod_..."}`. `event:once` это разовый товар для одного события; без него предложение не показывается | `{}` (в `fake` заполняется само) | да при `creem` | Creem |
| `YEARLY_BILLING` | годовая оплата | выключена | нет | владелец |

## Перенос по ссылке

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `GOOGLE_API_KEY` | чтение открытых папок Google Drive | нет | нет (без него ссылки на Drive отклоняются с подсказкой) | Google Cloud, включить Drive API и ограничить им ключ |
| `GOOGLE_DRIVE_URL` | адрес Drive API, меняют только тесты | `https://www.googleapis.com/drive/v3` | нет | |
| `IMPORT_MAX_GB` | предел одного архива. На время переноса архив лежит на диске воркера | `50` | нет | по свободному месту |
| `IMPORT_ALLOW_LOCAL` | разрешает `http` и внутренние адреса, нужно только тестам | `false` | в проде процесс не стартует | |

## Лица, защита, мониторинг, прочее

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `FACES_URL` | адрес faces | `http://127.0.0.1:8100` | задан в compose | |
| `FACE_THRESHOLD` | порог совпадения | `0.45` | нет | см. [QA.md](QA.md) |
| `FACES_EU_ENABLED` | поиск для стран ЕС/ЕЭЗ | `false` | нет | решение владельца |
| `FACE_MIN_SCORE` | порог детектора (faces) | `0.8` | нет | |
| `FACE_MIN_SIZE` | минимальное лицо, px (faces) | `32` | нет | |
| `ORT_THREADS` | потоки ONNX (faces) | `1` | нет | |
| `TURNSTILE_SITE_KEY` | ключ виджета (web) | нет | вместе с секретом | Cloudflare Turnstile |
| `TURNSTILE_SECRET` | проверка на сервере | нет | нет. Секрет без site key отклонит всех новых гостей | Turnstile |
| `SENTRY_DSN` | ошибки API, воркера, faces | нет | нет | Sentry |
| `SENTRY_DSN_WEB` | ошибки браузера | нет | нет | Sentry |
| `LOG_LEVEL` | уровень логов | `info` | нет | |
| `IMAGE_CONCURRENCY` | параллельных задач картинок | `4` | нет | по числу ядер |
| `VIDEO_CONCURRENCY` | параллельных видео | `1` | нет | |
| `DEMO_ALBUM_TOKEN` | демо-альбом на лендинге | нет | нет | токен альбома |
| `DEPLOY_CONFIRMED` | `yes` разрешает `scripts/deploy.sh` | нет | да, только после согласия владельца | |

## Служебные (скрипты и тесты)

| Переменная | Где | Назначение |
| --- | --- | --- |
| `TAG` | compose, `deploy.sh`, `rehearsal.sh` | тег образов; по умолчанию `latest`, `deploy.sh` берёт коммит |
| `IMAGE_PREFIX`, `PG_TAG` | compose, `_prod.sh` | откуда образы и тег образа базы; ставит GitHub Actions, на сервере помнит `infra/.images` |
| `TEST_JOBS` | `scripts/test.sh` | сколько частей тестов сразу |
| `ENV_FILE` | `scripts/_prod.sh` | путь к env, по умолчанию `infra/.env.prod` |
| `APP_ENV_FILE` | compose, ставит `_prod.sh` | `env_file` сервисов |
| `COMPOSE_EXTRA` | `_prod.sh` | доп. аргументы compose (репетиция) |
| `API`, `INSECURE_TLS` | `scripts/lib.mjs`, `e2e/kit.mjs` | адрес API для скриптов; игнор TLS в репетиции |
| `TEST_SLOT` | тесты API | отдельные БД, порты и бакеты |

## `pnpm dev` и `.env`

Скрипт `dev` в `apps/api/package.json` читает `.env` в корне репозитория, если он есть. Без файла берутся значения по умолчанию.

## Поиск

| Переменная | Назначение | Прод |
| --- | --- | --- |
| `GOOGLE_SITE_VERIFICATION` | код подтверждения Google Search Console | по желанию |
| `BING_SITE_VERIFICATION` | код подтверждения Bing Webmaster Tools | по желанию |
| `INDEXNOW_KEY` | открытый ключ, с которым `scripts/indexnow.sh` сообщает Bing о страницах после деплоя | по желанию |

## Проверка

`scripts/preflight.sh` сверяет заполненный файл с настоящими сервисами: DNS, хранилища и CORS, CDN, очистка кэша, бакет копий, Brevo, DMARC, товары и цены в Creem. `scripts/deploy.sh` запускает её сам после сборки и останавливается на `FAIL`. `SKIP_PREFLIGHT=yes` в `infra/.env.prod` отключает её, если лежит сам внешний сервис, а выпустить исправление нужно.
