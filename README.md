# Novalbum

Облачная галерея для свадебных и событийных фотографов. Один QR на всю жизнь альбома: гости открывают его в браузере, смотрят и добавляют фото, находят себя по селфи.

Состояние: **работает на https://novalbum.com с 24.12.2026**, закрытый запуск (Creem в тестовом режиме, условия не опубликованы). Что сейчас на сайте и что открыто: [docs/STATUS.md](docs/STATUS.md). Решения и отклонения: [docs/PLAN.md](docs/PLAN.md). Замеры: [docs/QA.md](docs/QA.md). Дизайн: [design/system/DESIGN.md](design/system/DESIGN.md).

| Документ | Для кого |
| --- | --- |
| [Довідка для фотографа](docs/help/photographer.md), [для гостей і пари](docs/help/guest.md) | пользователи |
| [Фичи и предложения](docs/FEATURES.md) | владелец |
| [Архитектура](docs/ARCHITECTURE.md), [API](docs/API.md), [переменные](docs/ENV.md) | разработчик |
| [Эксплуатация и аварии](docs/RUNBOOK.md) | тот, кто следит за сервером |

## С чего продолжить

1. Читать по порядку: [STATUS.md](docs/STATUS.md) (что на сайте и что решает владелец), [BACKLOG.md](docs/BACKLOG.md) (открытые задачи), [ARCHITECTURE.md](docs/ARCHITECTURE.md), [design/system/DESIGN.md](design/system/DESIGN.md) перед правкой интерфейса.
2. Запуск на чистой машине: раздел [«Запуск на своей машине»](#запуск-на-своей-машине) ниже.
3. Где менять типовое (тарифы, тексты, письма, расписание, схему БД): таблица [«Где менять типовое»](docs/ARCHITECTURE.md#где-менять-типовое).
4. Путь в прод: push в `main` запускает CI (`.github/workflows/ci.yml`), который проверяет, собирает и выкатывает. Правки только в Markdown и `design/**` CI не запускают, кроме `content/**` и `legal/**`. Коммит с `[skip ci]` тоже не выкатывается; выкатить его позже: Actions → CI → Run workflow или `gh workflow run ci.yml --ref main`.
5. Откат: Actions → Rollback → Run workflow, пустой тег возвращает предыдущую версию. Подробнее в разделе [«Прод»](#прод) и в [RUNBOOK.md](docs/RUNBOOK.md#откат).
6. Идеи по продукту: [FEATURES.md](docs/FEATURES.md); решения владельца: [STATUS.md](docs/STATUS.md#решения-за-владельцем).

## Запуск на своей машине

Нужны Docker, Node 22.12+, pnpm 10, Python 3.12, а также ffmpeg, exiftool и libheif с `heif-convert`. Для тестов плагина Lightroom ещё `lua5.1` и `unzip`.

macOS:

```bash
brew install ffmpeg exiftool libheif python@3.12 && corepack enable
```

Debian или Ubuntu:

```bash
sudo apt-get install -y ffmpeg libimage-exiftool-perl libheif-examples fonts-dejavu-core lua5.1 unzip poppler-utils
```

На Ubuntu 24.04 и новее добавьте `libheif-plugin-libde265` (HEIC с iPhone), в Debian 12 он уже внутри.

Установка, база и тарифы:

```bash
pnpm install && pnpm infra && pnpm build:libs && pnpm db:migrate && pnpm db:seed
```

Сервис лиц (отдельный терминал):

```bash
cd services/faces && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/uvicorn main:app --port 8100
```

Сайт, API и воркер:

```bash
pnpm dev
```

Готовый альбом с фото, гостями и комментариями (логин и ссылки печатаются в конце):

```bash
node scripts/demo.mjs --count 180 --guests 40 --faces
```

| Адрес | Что там |
| --- | --- |
| http://localhost:3000 | сайт и кабинет |
| http://localhost:4000/api/health | API |
| http://localhost:8025 | все письма (Mailpit) |

Платежи локально фейковые: «Подписка» → выбрать тариф → «Оплатить». Там же кнопки `past_due`, `unpaid`, `canceled` проигрывают события. Файл `.env` не нужен, значения по умолчанию совпадают с `infra/docker-compose.dev.yml`.

## Тесты

Все модульные и интеграционные тесты, части идут параллельно:

```bash
scripts/test.sh
```

Путь гостя (Android и iPhone) и путь фотографа в браузере. Нужны запущенные сервисы, `heif-enc` (пакеты `libheif-examples` и `libheif-plugin-x265`) и Playwright с Chromium:

```bash
node e2e/guest.mjs
```

```bash
node e2e/photographer.mjs
```

## Как воспроизвести критерии готовности

| Критерий | Как |
| --- | --- |
| Профиль фотографа: настройка, публичная страница, заявка | `node e2e/profile.mjs` |
| Регистрация → QR за 5 минут, тариф, заявка, выбор пары, ZIP | `node e2e/photographer.mjs` |
| Гость: 10 фото и видео с HEIC, комментарий с ответом, реакция, поиск себя, «все мои фото» | `node e2e/guest.mjs` |
| 1500 JPEG по 12 МБ, время обработки, удаление альбома | `node scripts/synthetic.mjs --out /tmp/heavy --count 48 --edge 6000 --mb 12`, затем `node scripts/load.mjs --from /tmp/heavy --count 1500 --mbps 300` |
| Поиск по лицу p95 | `node scripts/demo.mjs --count 3000 --guests 0 --name big --faces`, затем `node scripts/search-load.mjs --name big` |
| LCP, CLS, INP | `node e2e/vitals.mjs <ссылка на альбом>` (приложение собрано, не `dev`) |
| Обрыв связи и закрытая страница у гостя | `node e2e/resume.mjs` |
| 1500 файлов у фотографа, задержка ввода, перезагрузка | `node e2e/bulk.mjs` |
| 0 объектов, вырезок и эмбеддингов после удаления | тест `deleting an album` в `apps/api/test/pipeline.test.ts` |
| Карточки, шаблон, доступ пары, прерванная загрузка | `node e2e/comfort.mjs` |
| Голосовые пожелания, перенос по ссылке, оплата события (API и воркер с `IMPORT_ALLOW_LOCAL=true`) | `node e2e/event.mjs` |
| PIN, премодерация, жалобы, «скрыть меня», слайдшоу, клавиатура, WCAG, удаление аккаунта | `node e2e/care.mjs` |
| Прод-сборка целиком: запуск, smoke, путь гостя, бэкап, восстановление, откат | `scripts/rehearsal.sh` |
| Пустые состояния и ключевые экраны в трёх ширинах | `node e2e/screens.mjs`, кадры в `docs/screens` |
| Точность поиска | `cd services/faces && .venv/bin/python tools/evaluate.py --people <папка>`: по подпапке на человека |

## Прод

Выкатка идёт через GitHub Actions из `main`. Порядок запуска описан в [LAUNCH.md](docs/LAUNCH.md), настройки GitHub environment `production` в [ENV.md](docs/ENV.md#прод-откуда-берутся-значения).

На одном сервере работают Caddy, сайт, API, воркер, сервис лиц, Postgres, Redis и бэкапы. `scripts/release.sh` устанавливает постоянный драйвер и передаёт новую версию в закрытый каталог. Каждое поколение хранит свои настройки, Compose, Caddyfile, скрипты и идентификаторы локальных образов. Драйвер проверяет совместимость, делает копию базы, запускает миграции и проверяет сайт. При сбое он восстанавливает прежнее приложение. Схема базы остаётся новой, поэтому миграции должны поддерживать предыдущую версию.

Для возврата к предыдущему поколению запустите Actions → Rollback с пустым тегом. Текущий тег применяет новые настройки к текущим образам. Команды `./release status`, `./release recover` и порядок при сбое описаны в [RUNBOOK.md](docs/RUNBOOK.md#деплой). Задания, выпущенные до установки драйвера, повторно не запускайте.

### Бэкапы Postgres

pgBackRest в отдельный бакет: WAL уходит непрерывно (не реже раза в 5 минут), полная копия каждую ночь, хранение 30 дней, шифрование AES-256. Без `BACKUP_PASSPHRASE` копии не прочитать: держите её и вне сервера.

Проверка восстановления в отдельном контейнере, рабочая база не затрагивается:

```bash
scripts/restore-check.sh
```

Состояние на момент времени:

```bash
scripts/restore-check.sh "2026-06-21 03:00:00+00"
```

При потере сервера сначала [восстановите базу в пустой каталог](docs/RUNBOOK.md#восстановление). До проверки восстановления не запускайте обычную выкатку. Оригиналы фото хранит Object Storage.

### Мониторинг

- Внешний uptime (любой сервис): `https://<домен>/api/health` раз в минуту. Бэкап шлёт сигнал на `BACKUP_PING_URL`.
- Метрики Prometheus: `api:4000/api/metrics` с `Authorization: Bearer $METRICS_TOKEN`, только изнутри сервера. Тревожные признаки: `queue_oldest_seconds{queue="images"} > 300`, `queue_jobs{state="failed"} > 0`.
- Ошибки сайта, API, воркера и сервиса лиц идут в Sentry, когда заданы `SENTRY_DSN` и `SENTRY_DSN_WEB`. Логи в JSON: `docker compose logs`.

## Что нужно от владельца

По шагам, с ценами и проверками: [docs/LAUNCH.md](docs/LAUNCH.md).

Ничего из этого не создано. Ключи кладёт в GitHub environment `production` скрипт `scripts/github-env.sh`, на сервер их приносит выкатка.

| Что | Переменные | Заметки |
| --- | --- | --- |
| Название, домен, контактные адреса | `NEXT_PUBLIC_BRAND_*`, `APP_HOST`, `APP_URL` | Novalbum, домен `novalbum.com` куплен 23.12.2026. DNS сайта: запись A на сервер, без проксирования Cloudflare |
| Сервер | — | netcup VPS 1000: 4 vCPU / 8 ГБ / 128 ГБ, ЕС, Docker |
| Закрытые бакеты R2 | `S3_*`, `BACKUP_S3_*` | `originals`, `archive`, `backups` созданы. Для бэкапов отдельный ключ; с первыми клиентами перенести к другому провайдеру |
| Cloudflare: зона и R2 в юрисдикции ЕС | `MEDIA_S3_*`, `S3_BUCKET_MEDIA`, `MEDIA_URL`, `CLOUDFLARE_*` | к бакету привязать домен медиа, включить кэш. CORS для GET с любых адресов |
| CSAM Scanning Tool | — | Cloudflare → Caching → Configuration, подтвердить e-mail для уведомлений |
| Turnstile | `TURNSTILE_*` | режим invisible |
| Creem: аккаунт, три товара подписки и один разовый, вебхук на `/api/webhooks/billing` | `CREEM_*`, `BILLING_DRIVER=creem` | сначала тестовый режим; реальный обмен с Creem не проверен |
| Brevo и записи DKIM, DMARC | `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_DRIVER=brevo` | реальная доставка не проверена |
| Sentry, uptime | `SENTRY_DSN*`, `BACKUP_PING_URL` | по желанию |
| Юрист: `legal/` | `FACES_EU_ENABLED` | до вашего подтверждения тексты не опубликованы, поиск по лицу для ЕС выключен |
| Вычитка носителями | `apps/web/messages/dictionary.tsv` | таблица: ключ, uk, pl, en. Польский и английский писал не носитель |
| Реальные фото с согласием людей | — | точность поиска измерена только на синтетических лицах |
| Реальные iPhone и Android | — | Safari iOS здесь не запускался |
| Цены в гривне и злотых | `config/plans.ts` | в ТЗ даны только доллары, поэтому все видят доллары |
