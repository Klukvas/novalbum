# Переменные окружения

Шаблон: [.env.example](../.env.example). API и воркер проверяют значения в `apps/api/src/core/env.ts`. Локально ничего задавать не нужно. Прод: значения хранит GitHub environment `production`, выкатка сохраняет снимок настроек для каждого поколения, см. [ниже](#прод-откуда-берутся-значения).

> **Комментарии только отдельной строкой.** Docker Compose читает строку `NODE_ENV=    # production` как значение `# production`. В шаблоне пояснения стоят над переменными, не переносите их в конец строки.

## Прод: откуда берутся значения

`scripts/release.sh` сначала вызывает восстановление на сервере, затем собирает настройки через `scripts/env-render.py`. Драйвер проверяет файл в закрытом временном каталоге и сохраняет его как `.releases/<UUID>/infra/.env.prod` с правами 600. Файл поколения не редактируют. Откат использует проверенный снимок целиком, даже если сегодня нельзя собрать новый файл. Явный текущий тег в Actions → Rollback создаёт поколение, только если настройки изменились.

Значения `APP_SECRET`, `POSTGRES_PASSWORD` и `BACKUP_PASSPHRASE` обязательны и неизменны. Ошибка Docker или отсутствие достоверного исходного файла при наличии тома останавливает установку. Смена любого из трёх значений требует отдельного обслуживания. Изменения конфигурации Postgres, Redis и backup тоже выполняют отдельно.

Старый ключ хранилища, почты, платежей, CDN, капчи или Google должен действовать, пока его использует хотя бы одно сохранённое поколение.

1. До замены выполните `./release status` в `/opt/qr-album`. Запишите UUID `current` и `previous` (если есть).
2. Успешно выкатите новый ключ, затем ещё одно изменение кода или настроек с этим ключом. Повтор без изменений не считается. Отдельной команды для удаления `previous` нет.
3. Снова выполните `./release status`. Отзовите старый ключ, только если `current` и `previous` показывают UUID этих двух новых поколений.

**При утечке отзовите ключ немедленно.** Пока есть поколение с отозванным ключом, не откатывайтесь на него. Выпустите исправление с новым ключом и смените поколения в том же порядке.

Smoke не проверяет ключи хранилища, почты и платежей. После отката загрузите один файл, скачайте его и проверьте доставку одного письма.

Откуда берётся каждое значение, по порядку:

1. секрет environment `production`;
2. переменная environment `production` (для имён без пометки `secret`);
3. значение по умолчанию для прода из [scripts/env-prod.spec](../scripts/env-prod.spec);
4. значение из `.env.example`, иначе пусто.

Список имён и их порядок берутся из `.env.example`. В `scripts/env-prod.spec` у имени стоят пометки:

| Пометка | Что значит |
| --- | --- |
| `secret` | только секрет, никогда не переменная. Переменная с таким именем останавливает выкатку |
| `required` | выкатка не идёт, пока значение пустое |
| `generated` | наш секрет, `scripts/github-env.sh` создаёт его один раз (`openssl rand -hex 32`); всегда обязателен |
| `prod=ЗНАЧЕНИЕ` | значение для прода, если ничего не задано. `{{ИМЯ}}` подставляет другое значение, например `DATABASE_URL` собирается из пароля |

Обязательных 13: пять наших (`APP_SECRET`, `FACES_TOKEN`, `METRICS_TOKEN`, `POSTGRES_PASSWORD`, `BACKUP_PASSPHRASE`) и восемь ключей сервисов (`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `CLOUDFLARE_API_TOKEN`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BREVO_API_KEY`, `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`). Необязательные секреты: `DATABASE_URL`, `MEDIA_S3_ACCESS_KEY`, `MEDIA_S3_SECRET_KEY` (по умолчанию равны `S3_*`), `BACKUP_PING_URL`, `SMTP_URL`, `GOOGLE_API_KEY`, `TURNSTILE_SECRET`, `SENTRY_DSN`, `SENTRY_DSN_WEB`. Всё остальное открытые переменные: адреса, бакеты, `CREEM_PRODUCTS`, `LEGAL_*`, `DEMO_ALBUM_TOKEN`, `INDEXNOW_KEY`, `METRILARK_KEY`.

Задаются со своего компьютера, значение уходит в `gh` через stdin и нигде не печатается:

```bash
scripts/github-env.sh                       # создаёт наши секреты, спрашивает недостающие ключи
scripts/github-env.sh BREVO_API_KEY         # заменить один ключ
pbpaste | scripts/github-env.sh CREEM_PRODUCTS
```

Для настроек приложения выполните Actions → CI → последний запуск → Re-run job «Roll out». Изменения инфраструктуры, включая [BACKUP_PING_URL](RUNBOOK.md#сигнал-о-копии), требуют отдельного обслуживания.

Выкатка останавливается до активации и называет имена, если: не хватает обязательного значения; имя задано и секретом, и переменной; секретное имя задано переменной; задана переменная `NEXT_PUBLIC_*` (она вшита в страницы при сборке, менять в `.env.example`); в значении перевод строки или другой управляющий символ, одинарная кавычка (подойдёт типографский апостроф ’), пробел в начале или конце, обратная косая черта в конце или пробел перед `#`; `MEDIA_S3_ENDPOINT` отличается от `S3_ENDPOINT`, а ключи медиа не заданы отдельно. Лишние имена в environment только перечисляются в журнале.

Для нового имени добавьте строку в `.env.example`, при необходимости пометку в `scripts/env-prod.spec`, затем укажите потребителей в Compose и обновите проверку в `scripts/test_release.py`. Обновление с текущим тегом собирает файл по списку из `main`, поэтому имя сначала добавляют, а убирают через релиз, как и столбцы в миграциях.

Колонка «Прод»: **код** означает, что без значения в проде процесс не стартует; **да** означает, что процесс стартует, но работать не будет как надо; **нет** означает, что значение по умолчанию годится. Пустая строка равна отсутствию значения (для API и воркера).

## Настройки по сервисам

Compose подставляет значения из закрытого файла поколения только в перечисленные поля. Для сверки используйте [списки в Compose](../infra/docker-compose.prod.yml). Не печатайте полный вывод `config` и `inspect`.

- В группу **бренд** входят `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_DOMAIN`, `NEXT_PUBLIC_BRAND_SUPPORT_EMAIL`, `NEXT_PUBLIC_BRAND_ABUSE_EMAIL` и `NEXT_PUBLIC_BRAND_LEGAL_ENTITY`. Их же передают при сборке Node-образов.
- **Общие настройки** API и воркера включают все `S3_*` и `MEDIA_S3_*` из раздела «Хранилище», `NODE_ENV`, `DATABASE_URL`, `REDIS_URL`, `APP_URL`, `MEDIA_URL`, `FACES_URL`, `FACES_TOKEN`, `FACE_THRESHOLD`, `FACES_ENABLED`, `FACES_EU_ENABLED`, `BILLING_DRIVER`, `CREEM_API_KEY`, `CREEM_LIVE`, `CREEM_PRODUCTS`, `GOOGLE_API_KEY`, `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN`, `SENTRY_DSN` и `LOG_LEVEL`.
- **Страницы** используют `TURNSTILE_SITE_KEY`, `LEGAL_PUBLISHED`, `LEGAL_ADDRESS` и `LEGAL_DATE`.

| Сервис | Настройки |
| --- | --- |
| api | Общие, бренд, `PORT`, `APP_SECRET`, `TRUST_PROXY`, `METRICS_TOKEN`, `TURNSTILE_SECRET`, `CREEM_WEBHOOK_SECRET`, `YEARLY_BILLING`, `LEGAL_PUBLISHED`, `LEGAL_DATE` |
| worker | Общие, `NEXT_PUBLIC_BRAND_NAME`, `WORKER_PORT`, `MAIL_DRIVER`, `MAIL_FROM`, `SMTP_URL`, `BREVO_API_KEY`, `IMAGE_CONCURRENCY`, `VIDEO_CONCURRENCY`, `IMPORT_MAX_GB`, `ARCHIVE_DRIVER`, `ARCHIVE_MONTHS` |
| web | Бренд, страницы, `NODE_ENV`, `PORT`, `HOSTNAME`, `API_URL`, `APP_URL`, `MEDIA_URL`, `S3_PUBLIC_ENDPOINT`, `S3_PATH_STYLE`, `SENTRY_DSN_WEB`, `METRILARK_KEY`, `YEARLY_BILLING`, `BILLING_DRIVER`, `FACES_ENABLED`, `FACES_EU_ENABLED`, `ARCHIVE_MONTHS`, `DEMO_ALBUM_TOKEN`, `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION`, `INDEXNOW_KEY` |
| faces | `FACES_TOKEN`, `SENTRY_DSN`. Compose фиксирует значения по умолчанию для `FACE_MIN_SCORE`, `FACE_MIN_SIZE`, `ORT_THREADS` |
| caddy | `APP_HOST`, `ACME_EMAIL` |
| migrate | `NODE_ENV`, `DATABASE_URL` для Prisma и seed |
| products | `CREEM_API_KEY`, `NEXT_PUBLIC_BRAND_NAME`, `YEARLY_BILLING` |
| preflight | Все настройки api и worker, страницы, `APP_HOST`, `POSTGRES_PASSWORD`, `BACKUP_PASSPHRASE`, `BACKUP_PING_URL` и пять параметров `BACKUP_S3_*` для подключения и доступа к бакету |
| postgres | `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `PGDATA` и параметры pgBackRest из группы `x-pg` |
| backup | `PGDATA`, параметры pgBackRest из `x-pg`, `BACKUP_HOUR`, `BACKUP_PING_URL` |
| redis | Настройки запуска заданы командой Compose |

Режим production, внутренние адреса, адрес прослушивания web и порты проверок заданы в Compose. Только в репетиции api, worker и preflight получают `REHEARSAL=yes`. Для проверки настроек неизвестная точка входа требует полный набор, как preflight. Число одновременных задач и возраст архива задавайте целыми положительными числами, предел импорта — положительным числом.

Новое поколение должно сохранить `ARCHIVE_DRIVER` и срок `ARCHIVE_MONTHS` текущего поколения. Срок сравнивается по числу месяцев, поэтому `12` и `12.0` равны. Изменение политики архива согласуйте отдельно и запланируйте окно обслуживания. При откате, восстановлении и повторном выборе сохранённого поколения действуют его собственные настройки.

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
| `LEGAL_DATE` | дата вступления в силу и версия документов для регистрации, например `01.03.2027`. При публикации новой редакции меняют дату одновременно для web и API | нет | вместе с `LEGAL_PUBLISHED` | владелец |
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
| `APP_SECRET` | подпись cookie, PIN-proof; не короче 16 знаков, для выкатки не короче 32 | dev-значение | код | `openssl rand -hex 32` |
| `FACES_TOKEN` | токен между API/воркером и faces; для выкатки не короче 32 знаков | dev-значение | код | `openssl rand -hex 32` |
| `METRICS_TOKEN` | доступ к `/api/metrics` | нет | обязателен для выкатки, минимум 32 символа | `openssl rand -hex 32` |
| `POSTGRES_PASSWORD` | пароль БД; для выкатки не короче 32 знаков | нет | да | `openssl rand -hex 32` |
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

## Бэкапы

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `BACKUP_S3_ENDPOINT` | хост без `https://` | нет | да | R2, позже другой провайдер |
| `BACKUP_S3_REGION` | регион | нет | да | |
| `BACKUP_S3_BUCKET` | бакет | нет | да | |
| `BACKUP_S3_ACCESS_KEY` | ключ | нет | да | отдельный ключ |
| `BACKUP_S3_SECRET_KEY` | секрет | нет | да | |
| `BACKUP_PASSPHRASE` | шифрование копий; хранить и вне сервера; для выкатки не короче 32 знаков | нет | да | `openssl rand -hex 32` |
| `BACKUP_HOUR` | час полной копии, UTC (запуск в HH:30) | `2` | нет | |
| `BACKUP_PING_URL` | heartbeat после успешной копии | нет | нет | uptime-сервис |
| `BACKUP_S3_URI_STYLE` | стиль адресов pgBackRest; нет в `.env.example` | `path` | нет | |
| `BACKUP_S3_VERIFY_TLS` | проверка TLS; нет в `.env.example` | `y` | нет (`n` только в репетиции) | |

## Память сервера (только compose)

По умолчанию рассчитано на 8 ГБ. На 16 ГБ поставьте значения из последнего столбца переменными окружения `production`: `scripts/github-env.sh WORKER_MEMORY`. В `.env.example` этих имён нет, они перечислены в `scripts/env-prod.spec`. Обычная выкатка применяет только `WORKER_MEMORY`. Новые `POSTGRES_MEMORY` и `PG_SHARED_BUFFERS` меняют настройки контейнера `postgres`, и выкатка останавливается с `postgres differs`: это отдельное обслуживание, как и другие изменения Postgres.

| Переменная | Назначение | По умолчанию | 16 ГБ |
| --- | --- | --- | --- |
| `WORKER_MEMORY` | предел обработчика фото и видео | `4g` | `6g` |
| `POSTGRES_MEMORY` | предел базы | `2g` | `4g` |
| `PG_SHARED_BUFFERS` | кэш базы | `512MB` | `1GB` |

## Почта и платежи

| Переменная | Назначение | По умолчанию | Прод | Где взять |
| --- | --- | --- | --- | --- |
| `MAIL_DRIVER` | `smtp` или `brevo` | `smtp` | код (проверяет воркер, не API): `brevo` или `smtp` с нелокальным `SMTP_URL` | |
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
| `FACES_ENABLED` | обработка лиц только при точном значении `true`. Пауза не стирает данные | `false` | нет | `pnpm dev`, тесты и e2e включают явно |
| `FACES_EU_ENABLED` | поиск для стран ЕС/ЕЭЗ только вместе с `FACES_ENABLED=true` | `false` | нет | решение владельца |
| `FACE_MIN_SCORE` | порог детектора (faces) | `0.8` | нет | |
| `FACE_MIN_SIZE` | минимальное лицо, px (faces) | `32` | нет | |
| `ORT_THREADS` | потоки ONNX (faces) | `1` | нет | |
| `TURNSTILE_SITE_KEY` | ключ виджета (web) | нет | вместе с секретом | Cloudflare Turnstile |
| `TURNSTILE_SECRET` | проверка на сервере | нет | нет. Секрет без site key отклонит всех новых гостей | Turnstile |
| `SENTRY_DSN` | ошибки API, воркера, faces. Порядок включения ниже | нет | нет | Sentry, проект Node |
| `SENTRY_DSN_WEB` | ошибки браузера, тот же порядок | нет | нет | Sentry, проект Browser |
| `METRILARK_KEY` | подсчёт посещений публичных страниц (web). Выключен, пока не выполнены условия ниже | нет | нет | Metrilark, публичный ключ проекта |
| `LOG_LEVEL` | уровень логов | `info` | нет | |
| `IMAGE_CONCURRENCY` | параллельных задач картинок | `4` | нет | по числу ядер; в проде `4` из `scripts/env-prod.spec`, после смены сервера задайте переменной |
| `VIDEO_CONCURRENCY` | параллельных видео | `1` | нет | |
| `DEMO_ALBUM_TOKEN` | демо-альбом на лендинге | нет | нет | токен альбома |
| `DEPLOY_CONFIRMED` | `yes` разрешает активацию | нет | да, только после согласия владельца | в проде всегда `yes` из `scripts/env-prod.spec`; выкатку включает переменная репозитория `DEPLOY_ENABLED` |

### Sentry

Вид значения: `https://<32 знака 0-9a-f>@o<число>.ingest[.<регион>].sentry.io/<число>`, например регион `de`. `github-env.sh` не сохранит значение другого вида. Сервисы считают значение другого вида пустым: отчёты не уходят, значение нигде не печатается. Что попадает в отчёт: [ARCHITECTURE.md](ARCHITECTURE.md#отчёты-об-ошибках).

Порядок для владельца:
1. Задавать DSN можно только тогда, когда и текущая версия, и предыдущее сохранённое поколение (на него идёт автоматический откат) уже собирают отчёт по списку разрешённых полей. Это значит: после второй выкатки, считая выкатку с этим разделом.
2. Пока DSN задан, не применяйте свежие настройки к более старой версии. Свежие настройки применяет только Actions → Rollback с текущим тегом (`scripts/release-driver.py`), поэтому, если после отката работает версия без этого раздела, не запускайте Rollback с её тегом: теперь он текущий. Откат с пустым тегом или с тегом предыдущего поколения берёт сохранённые настройки того поколения и безопасен.
3. В обоих проектах Sentry: хранение IP-адресов выключено, стандартные фильтры данных (default scrubbers) включены, Allowed Domains остаются `*`, потому что у студий свои домены.
4. `scripts/github-env.sh SENTRY_DSN SENTRY_DSN_WEB`, затем выкатка: следующий пуш в `main` или Actions → Rollback с текущим тегом.

#### Карты кода браузера

Сборка пишет source maps, но в образ web они не попадают (ни `*.map`, ни ссылок `sourceMappingURL`). CI после сборки образов отдаёт их только в Sentry, с `release` = тег образа (`scripts/upload-sourcemaps.sh`). Без токена шаг пишет одну строку «upload skipped», сбой отправки остаётся предупреждением и выкатку не останавливает.

| Имя | Где в GitHub | Значение |
| --- | --- | --- |
| `SENTRY_AUTH_TOKEN` | секрет **репозитория** (Settings → Secrets and variables → Actions → Repository secrets) | токен организации: Sentry → Settings → Organization Tokens (Auth Tokens), права `org:ci`, уже их нет. Если только личный токен, то один `project:releases` |
| `SENTRY_ORG` | переменная репозитория | slug организации |
| `SENTRY_PROJECT_WEB` | переменная репозитория | slug проекта Browser (того, чей DSN в `SENTRY_DSN_WEB`) |
| `SENTRY_URL` | переменная репозитория, можно не задавать | токен организации сам знает свой регион. Для личного токена в регионе EU: `https://de.sentry.io/` |

Именно репозиторий, а не окружение `production`: задача сборки образов к окружению не привязана и его секретов не видит. `scripts/github-env.sh` эти имена не сохраняет (он пишет только в `production` и только имена из `.env.example` и `env-prod.spec`), поэтому так: `gh secret set SENTRY_AUTH_TOKEN` (значение вводится скрытно), `gh variable set SENTRY_ORG --body <slug>`, `gh variable set SENTRY_PROJECT_WEB --body <slug>`. На сервер токен не уходит: `scripts/env-render.py` берёт только свои имена и в каждой выкатке пишет «left out: SENTRY_AUTH_TOKEN, …», это нормально.

### Metrilark

Подсчёт посещений публичных страниц. Сейчас молчит: `LEGAL_PUBLISHED=false`. Код включает его, только когда выполнены все три условия:
1. `METRILARK_KEY` задан и имеет вид `mlk_prod_pk_…` или `mlk_stg_pk_…`: после префикса 33 знака, цифры и латинские буквы без `i`, `l`, `o`, `u`. `github-env.sh` не сохранит значение другого вида, а web считает такое значение пустым.
2. `LEGAL_PUBLISHED=true`.
3. Во всех трёх `legal/{uk,pl,en}/privacy-policy.md` есть слово «Metrilark». Выполнено: черновик политики 0.2 называет сервис в таблице данных и среди получателей и описывает подсчёт в разделе «Visit counting» / «Підрахунок відвідувань» / «Liczenie odwiedzin». Тест в `visits.test.ts` падает, если хоть одна политика перестанет называть сервис.

Пока хотя бы одно условие не выполнено, страница и Content-Security-Policy такие же, как без ключа (кроме nonce). Ключ публичный, поэтому это открытая переменная, а не секрет. В `.env.example` этого имени нет, оно объявлено только в `scripts/env-prod.spec`. При локальной разработке его не задают. Compose передаёт его только в web.

Где считается. Только на основном домене (`APP_URL`). Только в документе, который открылся с адреса `/{uk|pl|en}`, `/{l}/blog`, `/{l}/blog/{slug}`, `/{l}/for/{slug}`, `/{l}/privacy`, `/{l}/terms` или `/{l}/dpa` без параметра `ref`. Только если браузер не прислал Do Not Track или Global Privacy Control. Альбомы, live, скачивание, отписка, вход и регистрация, студия, уведомления и домены студий не считаются никогда. Если документ открылся с другого адреса, скрипт не загружается вовсе, даже после перехода на публичную страницу. Решение принимает `proxy.ts` через `packages/shared/src/visits.ts`. Он же добавляет `https://in.metrilark.com` в `script-src` и `connect-src`, и только при загрузке такой страницы, а не для запросов RSC и prefetch.

Скрипт работает в ручном режиме. Сайт отправляет один просмотр на каждый разрешённый адрес, в том числе при переходе внутри сайта. На другие адреса сайт ничего не отправляет. Адрес и хэш скрипта (`integrity`, версия 0.2.1) зашиты в код: если поставщик изменит файл, браузер его не загрузит. Сам скрипт в ручном режиме отправляет ещё два вида событий. Первое: `engagement`. Проверено на настоящем скрипте: это миллисекунды от последнего посчитанного просмотра до момента, когда вкладку скрывают или закрывают, или до следующего посчитанного просмотра. Если посетитель ушёл переходом внутри сайта на страницу, которая не считается (вход, студия), её время тоже входит в это число. Событие уходит, когда вкладку скрывают или закрывают, когда посетитель уходит с полной загрузкой страницы, и вместе со следующим посчитанным просмотром. В нём есть id события, id просмотра, время и миллисекунды; адреса, заголовка и кодов нет. Своими настройками сайт его не выключит, поэтому о нём говорит политика конфиденциальности. Второе: диагностический просмотр, если адрес открыт с `#mlk_diag=<токен>` (`mlk_prod_dt_…` или `mlk_stg_dt_…`); скрипт убирает его из адреса. Версию 0.2.1 30.12.2026 проверили в Chromium с подменённым адресом приёма: при загрузке ничего не уходит, один `pageview()` даёт один просмотр, переход на `/uk/studio` без вызова ничего не даёт, `engagement` уходит со следующим просмотром и включает время на `/uk/studio`, ключ того же вида (регистр не важен), с `i` скрипт не запускается, cookie и хранилище браузера пусты. Повторная отправка того же события идёт с тем же id. Отправку `engagement` при скрытии вкладки в headless-браузере не воспроизвести, её проверяли на 0.2.0.

Полоса cookie. Пока `proxy.ts` ставит заголовок `x-visits`, то есть подсчёт включён для этого посетителя, полоса внизу публичных страниц показывает `landing.cookies.visits` (без рекламы, посещения публичных страниц считаются без cookie) и запоминает закрытие под ключом `cookie-note-visits`. Иначе, в том числе при Do Not Track и Global Privacy Control, прежний текст `landing.cookies.text` под ключом `cookie-note`. Кто закрыл прежний текст, увидит новый один раз. Выбор делает `cookieNote` в `visits.ts`. Это информация, а не форма согласия.

Включение. Тексты готовы, владелец 30.12.2026 согласился на подсчёт. Осталось: задать `METRILARK_KEY` (`scripts/github-env.sh METRILARK_KEY`, без выкатки счётчик всё равно молчит), получить ответ юриста по шагу 7 [LAUNCH.md](LAUNCH.md#7-юрист) и поставить `LEGAL_PUBLISHED=true`: с этой выкаткой счётчик начинает считать. Выключение: `gh variable delete METRILARK_KEY --env production` и выкатка, или `LEGAL_PUBLISHED=false`.

## Служебные (скрипты и тесты)

| Переменная | Где | Назначение |
| --- | --- | --- |
| `TAG` | Compose, драйвер, репетиция | тег образов из 12 знаков коммита |
| `APP_RELEASE` | Compose → api, worker, web, faces | тот же `TAG` во время работы: поле `release` в Sentry и строка запуска API. Не настройка, в `.env.prod` не входит. Другой вид значения считается пустым |
| `STATUS_ROOT`, `STATUS_PROJECT`, `STATUS_PROC`, `STATUS_TIMEOUT` | `scripts/server-status.sh` | только для проверки скрипта на своём стенде |
| `IMAGE_PREFIX`, `PG_TAG` | compose, `_prod.sh` | откуда образы и тег образа базы; ставит GitHub Actions, на сервере хранит `images.json` поколения |
| `TEST_JOBS` | `scripts/test.sh` | сколько частей тестов сразу |
| `ENV_FILE` | `scripts/_prod.sh` | путь к файлу выбранного поколения |
| `APP_ENV_FILE` | драйвер и `_prod.sh` | файл поколения для подстановки Compose и совместимости при откате |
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

`scripts/preflight.sh` сверяет заполненный файл с настоящими сервисами: DNS, хранилища и CORS, CDN, очистка кэша, бакет копий, Brevo, DMARC, товары и цены в Creem. Перед активацией нового поколения драйвер сверяет локальные настройки без сети, в том числе режим оплаты и публикацию юридических страниц. `SKIP_PREFLIGHT=yes` пропускает только внешние запросы. Имена БД и роли должны начинаться с латинской буквы или подчёркивания и содержать только латинские буквы, цифры и подчёркивания, максимум 63 символа. Хук `scripts/validate-release.sh`, если он есть, выполняется для нового поколения даже при `SKIP_PREFLIGHT=yes`. Он получает тот же выбор Compose через `_prod.sh`, что и preflight, и должен завершиться с нулевым кодом. Если лежит сам внешний сервис, а выпустить исправление нужно: `gh variable set SKIP_PREFLIGHT --env production --body yes`, Re-run «Roll out», затем `gh variable delete SKIP_PREFLIGHT --env production`.
