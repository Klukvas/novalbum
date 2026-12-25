# Эксплуатация

> **Ничего не развёрнуто.** Первый деплой, аккаунты, ключи, домен и DNS решает владелец. Всё ниже составлено по коду; на настоящем сервере не выполнялось. Локальная репетиция описана в [QA.md](QA.md).

Связанное: [README](../README.md) (раздел «Прод» и «Что нужно от владельца»), [ENV.md](ENV.md), [ARCHITECTURE.md](ARCHITECTURE.md).

Сервисы compose: `caddy`, `web`, `api`, `worker`, `faces`, `postgres`, `backup`, `redis`, `migrate` (профиль `tools`).

## Как подключиться к командам

В корне репозитория на сервере, в отдельной bash (без `infra/.env.prod` скрипт завершит оболочку):

```bash
source scripts/_prod.sh        # функции dc и val
export TAG=$(cat infra/.current)
dc ps
dc logs --since 30m api worker
```

`TAG` обязателен перед любой командой, которая может пересоздать контейнеры: иначе compose возьмёт `latest`.

SQL: `dc exec postgres psql -U app -d app` (подставьте свои `POSTGRES_USER`, `POSTGRES_DB`).

Метрики:

```bash
dc exec -T api sh -c 'curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4000/api/metrics' | grep '^queue_'
```

## Первая настройка сервера

Полный порядок с аккаунтами и проверками: [LAUNCH.md](LAUNCH.md). Коротко:

1. Получить согласие владельца на деплой и аккаунты.
2. Сервер из `infra/server-init.sh`, ключ GitHub для пользователя `deploy`, переменные репозитория. Скрипты приносит первая выкатка.
3. Environment `production` в GitHub и `scripts/github-env.sh` со своего компьютера ([ENV.md](ENV.md#прод-откуда-берутся-значения)). `infra/.env.prod` на сервере пишет каждая выкатка и откат, руками его не заполняют.
4. DNS: A-записи сайта на сервер, домен медиа привязать к бакету R2.
5. Бакеты оригиналов, архива, медиа и бэкапов. Если ключ не имеет прав на настройку бакета, вручную задать: CORS originals (`PUT`, `GET`, `HEAD`, любые origin и заголовки, expose `ETag`), CORS media (`GET`, `HEAD`), lifecycle «прерывать незавершённый multipart через 3 дня».
6. Actions → CI → Run workflow: выкатка запускает `scripts/preflight.sh`, исправить все `FAIL` и повторить «Roll out».
7. `scripts/smoke.sh https://<домен>`, `scripts/restore-check.sh`, настроить uptime на `/api/health`.

## Деплой

Сам, после изменения в `main` (`.github/workflows/ci.yml`). `scripts/release.sh` собирает настройки из environment `production`, приносит на сервер `infra/` и `scripts/`, записывает `infra/.env.prod`, затем `scripts/deploy.sh`. Порядок: образы, проверка настроек, копия БД (если уже есть `infra/.current`), миграции и seed (`migrate`), запуск с ожиданием health, smoke, удаление старых образов (`scripts/clean-images.sh`).

Автоматический откат срабатывает, если контейнер не стал healthy или не прошёл smoke. Если не удались сборка или миграция, работает прежняя версия и откат не нужен.

## Откат

Из GitHub: Actions → Rollback. На сервере:

```bash
scripts/rollback.sh          # тег из infra/.previous
scripts/rollback.sh <tag>
```

Перезапускает `web`, `api`, `worker`, `faces`. База не откатывается.

### Имена гостей после отката через 0008

Версия до миграции `0008_guest_identity` меняет имя гостя, не трогая `nameKey`, поэтому после отката и новой выкатки ключ может не совпадать с именем и мешать другому гостю взять свободное имя. После возврата на новую версию выполнить в psql (см. «Как подключиться к командам»). Повторный запуск ничего не меняет:

```sql
BEGIN;
CREATE TEMP TABLE k ON COMMIT DROP AS
SELECT id, "albumId", "createdAt", CASE WHEN c ~ '[а-яёіїєґ]' THEN translate(c, 'aeopcyxkmtbi', 'аеорсухкмтбі') ELSE c END AS key
FROM (SELECT id, "albumId", "createdAt", nullif(lower(btrim(regexp_replace(
  translate(normalize(regexp_replace(name, E'[\\x01-\\x08\\x0E-\\x1F\\x7F-\\x9F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF]', '', 'g'), NFKC), '''ʼ‘`', '’’’’'),
  '\s+', ' ', 'g'))), '') AS c FROM "Guest") s;
UPDATE "Guest" g SET "nameKey" = NULL, animal = NULL FROM k WHERE g.id = k.id AND g."nameKey" IS DISTINCT FROM k.key AND g."nameKey" IS NOT NULL;
UPDATE "Guest" g SET "nameKey" = r.key
FROM (SELECT k.id, k."albumId", k.key, row_number() OVER (PARTITION BY k."albumId", k.key ORDER BY k."createdAt", k.id) AS n
      FROM k JOIN "Guest" x ON x.id = k.id WHERE x."nameKey" IS NULL AND k.key IS NOT NULL) r
WHERE g.id = r.id AND r.n = 1 AND NOT EXISTS (SELECT 1 FROM "Guest" o WHERE o."albumId" = r."albumId" AND o."nameKey" = r.key);
COMMIT;
```

Устаревший ключ сбрасывается вместе с `animal` (имя, скорее всего, набрано вручную). Ключ получает самый ранний владелец свободного имени; совпадающие имена остаются без ключа, пока гость их не сменит. Проверка: `SELECT count(*) FROM "Guest" WHERE name IS NULL AND "nameKey" IS NOT NULL` даёт 0.

## Восстановление

| Задача | Действие |
| --- | --- |
| Проверить копию (раз в месяц) | `scripts/restore-check.sh` |
| Состояние на момент времени во временный контейнер | `scripts/restore-check.sh "2026-06-21 03:00:00+00"` |
| Сервер потерян | новый сервер (`DEPLOY_HOST`, `DEPLOY_HOST_KEY`), Re-run «Roll out»: он принесёт скрипты и запишет `infra/.env.prod` из environment. Затем команда восстановления из [README](../README.md#бэкапы-postgres) и снова «Roll out». Первая выкатка поднимет сервис на пустой базе; этот порядок ещё не репетировался |
| Список копий | `dc exec -T -u postgres backup pgbackrest --stanza=main info` |
| Сделать полную копию сейчас | `dc exec -T backup backup.sh once` |

`restore-check.sh` удаляет временный контейнер при выходе: он проверяет копию, а не отдаёт данные. Оригиналы фото в бэкап БД не входят. Redis после потери не восстанавливают: задача `stuck` заново ставит обработку из БД; письма и архивы, ждавшие в очереди, пропадут.

## Настройки

Значения живут в GitHub environment `production`. Каждая выкатка и откат собирают из них `infra/.env.prod` и заменяют файл на сервере целиком (`scripts/env-install.sh`); правки на сервере пропадают. Порядок и пометки: [ENV.md](ENV.md#прод-откуда-берутся-значения).

Изменить значение: на своём компьютере `scripts/github-env.sh ИМЯ`, затем Actions → CI → последний запуск → Re-run job «Roll out» (или Actions → Rollback с текущей версией: он тоже пишет файл и пересоздаёт `web`, `api`, `worker`, `faces`).

`APP_SECRET`, `POSTGRES_PASSWORD` и `BACKUP_PASSPHRASE` после появления базы (том `qr-album_pg`) `scripts/env-install.sh` заменить не даст: выкатка остановится с `ИМЯ differs from the value this server already uses`, старый файл останется. `scripts/github-env.sh` такие секреты тоже не перезаписывает. Вернуть в GitHub значение с сервера:

```bash
gh secret delete POSTGRES_PASSWORD --env production
ssh deploy@<сервер> "grep '^POSTGRES_PASSWORD=' /opt/qr-album/infra/.env.prod" | cut -d= -f2- | tr -d "'\"" | scripts/github-env.sh POSTGRES_PASSWORD
```

Сменить такой секрет намеренно (утечка): выполнить шаги из таблицы ниже, на сервере удалить строку (`sed -i '/^POSTGRES_PASSWORD=/d' infra/.env.prod`), задать новое значение через `gh secret delete` и `scripts/github-env.sh ИМЯ` и повторить «Roll out». Пустое старое значение замена не трогает.

Тексты `content/events` и `content/corporate` не читают настройки: в них вписаны оговорка «поиск по лицу пока недоступен в ЕС/ЕЭЗ» и покупка места для одного события внутри альбома. При `FACES_EU_ENABLED=true` или смене продукта Creem для разового пакета поправить эти страницы во всех трёх языках. Лендинг берёт то и другое из настроек и `/plans/event` сам.

## Смена ключей

Новое значение через `scripts/github-env.sh ИМЯ` и Re-run «Roll out», см. «Настройки» выше.

| Ключ | Порядок и последствия |
| --- | --- |
| `APP_SECRET` | все фотографы разлогинятся, PIN спросят снова, гости и пары теряют права. Из-за ошибки (см. ниже) гость со старой cookie получает `guest_required`, пока не очистит cookie. Менять только при утечке |
| `FACES_TOKEN`, `METRICS_TOKEN` | просто применить |
| `POSTGRES_PASSWORD` | сначала `ALTER ROLE ... PASSWORD` в psql, затем новый секрет по «Настройки» выше (`DATABASE_URL` соберётся сам), «Roll out»; для `postgres` и `backup`: `dc up -d postgres backup` |
| `S3_*`, `MEDIA_S3_*` | выпустить новый ключ, применить, отозвать старый. Выданные presigned-ссылки перестанут работать |
| `BACKUP_PASSPHRASE` | на месте не меняется: нужен новый пустой бакет (или путь) и новая полная копия; старые копии читаются только старой фразой |
| `BACKUP_S3_*` | `dc up -d postgres backup`, затем проверить `info` |
| `BREVO_API_KEY`, `CREEM_API_KEY`, `CLOUDFLARE_API_TOKEN` | новый, применить, отозвать старый |
| `CREEM_WEBHOOK_SECRET` | сменить в Creem и сразу в environment (`scripts/github-env.sh`), Re-run «Roll out»; отклонённые события Creem нужно переотправить |

Замечание про `APP_SECRET`: `GET /api/g/:token` не проверяет подпись cookie и считает гостя начавшим сессию, а остальные эндпоинты его отклоняют.

## Симптом → проверка → действие

### Фото остаются в обработке

| Проверка | Действие |
| --- | --- |
| `dc ps`: `worker` healthy? | `dc up -d worker`; логи `dc logs worker` |
| `queue_oldest_seconds`, `queue_jobs{state="failed"}` | см. «Повтор упавших задач» |
| `select status, kind, count(*) from "Photo" group by 1,2;` | видео идут по одному с низким приоритетом, это нормально |
| `faces` недоступен | фото всё равно становятся `READY`; не работают только поиск и индексация |

`stuck` повторяет упавшие задачи `images`, `video` и `cleanup` раз в 6 часов, пока задаче меньше недели. Если ждать нельзя, повторите вручную.

### Повтор упавших задач

Готового скрипта нет. Команда ниже использует `Queue.retryJobs` из bullmq; **на живой очереди не запускалась**. Имя очереди: `images`, `video`, `exports`, `mail`, `cleanup`, `cron`.

```bash
dc exec -T worker node -e "const {Queue}=require('bullmq'),R=require('ioredis');const c=new R(process.env.REDIS_URL,{maxRetriesPerRequest:null});const q=new Queue('images',{connection:c});q.retryJobs({state:'failed'}).then(()=>q.close()).then(()=>c.quit())"
```

Фото в `FAILED` это не оживит: пользователь загружает файл заново.

### Очередь растёт

| Проверка | Действие |
| --- | --- |
| `queue_jobs` по очередям | `mail`, `cleanup`: читать ошибки в `dc logs worker` |
| `docker stats` | поднять `IMAGE_CONCURRENCY` до числа ядер; после большой свадьбы очередь уходит сама |
| `dc exec redis redis-cli info memory` | лимит 512 МБ, политика `noeviction`: при переполнении новые задачи не принимаются |

### Загрузки падают с CORS или 403

| Признак | Действие |
| --- | --- |
| CORS на PUT в хранилище | настроить CORS бакета (п. 5 первой настройки). В логах API: `bucket setup skipped` |
| 403 от хранилища | ссылка старше часа, неверный ключ, часы сервера, `S3_PUBLIC_ENDPOINT` не тот |
| Браузер блокирует по CSP | `S3_PUBLIC_ENDPOINT` и `S3_PATH_STYLE` в env web |
| 403 `bad_origin` от API | `APP_URL` не совпадает с адресом в браузере |
| 403 `uploads_off`, `robot`; 402 `read_only`; `rejected` | настройки альбома, ключи Turnstile, подписка, квота |

### Не приходят письма

| Проверка | Действие |
| --- | --- |
| `val MAIL_DRIVER` равен `brevo`? | `smtp` допустим только с настоящим сервером в `SMTP_URL` |
| `dc logs worker`, задачи `mail` | `brevo 4xx`: ключ, домен, `MAIL_FROM`; 8 попыток примерно за 6 минут, затем повторить задачи очереди `mail` |
| Письма встали после 300 за день | бесплатный тариф Brevo кончился: перейти на платный, затем повторить задачи очереди `mail` |
| Записи SPF, DKIM, DMARC, журнал Brevo | исправить DNS |
| Настройки писем аккаунта, отписка гостя | это штатно |

### Отклоняются вебхуки

| Признак (`dc logs api`, `select "receivedAt",type,outcome from "BillingEvent" order by 1 desc limit 20;`) | Действие |
| --- | --- |
| 401 `bad_signature` | `CREEM_WEBHOOK_SECRET` |
| 500, `not mapped to a plan` | `CREEM_PRODUCTS` |
| 500, `unknown subscription state` | новый статус Creem, нужна правка `billing/creem.ts` |
| тип `... (wrong mode)`, `ignored` | `CREEM_LIVE` не соответствует режиму. После исправления удалить строку события из `BillingEvent`, иначе повтор станет `duplicate` |
| `conflict` | две подписки у аккаунта: решить вручную в Creem |
| `needs a manual decision` | refund или dispute: решает владелец |

Сверка в 04:15 подхватывает изменения только у уже привязанных подписок.

### Кончился диск

Перенос архива по ссылке временно занимает на диске воркера до `IMPORT_MAX_GB`. Если места мало, уменьшите это число.

| Проверка | Действие |
| --- | --- |
| `df -h`, `docker system df` | старые образы деплоев никто не чистит: удалить `qr-album-*`, кроме тегов из `infra/.current` и `infra/.previous` |
| `dc logs postgres`: ошибки `archive-push` | бакет бэкапов недоступен, WAL копится на диске. Починить доступ, проверить `dc exec -T -u postgres backup pgbackrest --stanza=main check`. Файлы из `pg_wal` руками не удалять |
| `/tmp` воркера во время видео | подождать или снизить `VIDEO_CONCURRENCY` |

Логи контейнеров ограничены (5 файлов по 20 МБ).

### Не работает база

| Проверка | Действие |
| --- | --- |
| `/api/health` отвечает 500 | `dc ps`, `dc logs postgres`, диск, память |
| контейнер остановлен | `dc up -d postgres` |
| данные повреждены | остановить `api`, `worker`, `backup`, сохранить том, восстановить по README |

### Не выдаётся сертификат домену студии

| Проверка | Действие |
| --- | --- |
| DNS домена: CNAME на `APP_HOST` | исправить у студии |
| тариф с `customDomain` (Studio), домен сохранён в бренде | кабинет студии |
| `dc exec -T api curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:4000/api/internal/domain?domain=<домен>"` | 200 нужен; 404: домен не в `Brand` или тариф не тот. Внимание: такой запрос ставит `domainReadyAt`, после него ссылки используют этот домен |
| `dc logs caddy`; порты 80 и 443 открыты | ошибки ACME и лимиты центра сертификации |

### Пришло уведомление о незаконном контенте

Админки нет. Обращение лежит в `LegalNotice` и приходит на `NEXT_PUBLIC_BRAND_ABUSE_EMAIL`; заявителю уходит только подтверждение с номером, решение пишут ему вручную. Что сообщать властям и в какой срок, решает владелец с юристом; материалы, похожие на CSAM, не копировать и не пересылать.

1. Найти фото: по ссылке из обращения взять токен альбома; `select p.id,p.secret,a."mediaKey",a.id from "Photo" p join "Album" a on a.id=p."albumId" where a.token='<token>';`
2. Скрыть и сохранить доказательство:

```sql
update "Photo" set visibility='QUARANTINED', "quarantinedAt"=null, "guestId"=null where id='<id>';
update "Album" set version=version+1 where id='<albumId>';
update "Export" set "expiresAt"=now() where "albumId"='<albumId>';
```

`quarantinedAt=null` отключает автоудаление через 30 дней; `guestId=null` не даёт автору удалить фото.

3. SQL не удаляет превью: в панели хранилища удалить всё под `<mediaKey>/<secret>/` в бакете media и очистить кэш Cloudflare по префиксу `media.novalbum.com/<mediaKey>/<secret>` (очистка по адресам пропускает копии с заголовком Origin). ZIP удалит задача `exports` в течение часа.
4. Предупредить фотографа: он может вернуть фото из карантина или удалить весь альбом. Пара вернуть не может.

### Человек просит стереть данные о лице

Точечного удаления по человеку в продукте нет.

| Способ | Что даёт | Чего не даёт |
| --- | --- | --- |
| Гость: «Не обрабатывать моё лицо» | скрывает фото с ним и новые | эмбеддинги остаются, добавляется запись в `FaceStop` |
| Удалить фото с этим человеком | удаляет вырезки и эмбеддинги этих фото | сами фото |
| Фотограф выключает поиск по лицу | стирает все вырезки, эмбеддинги, стоп-лист, результаты альбома | поиск для всех; скрытые фото остаются скрытыми |

Если человек просит именно стереть, а не скрыть, надёжный путь: выключить поиск по альбому. Проверка:

```sql
select (select count(*) from "Face" where "albumId"='<id>') faces, (select count(*) from "FaceStop" where "albumId"='<id>') stops;
```

и убедиться в панели хранилища, что под `a/<albumId>/f/` пусто. В бэкапах данные остаются до окончания хранения (30 дней): сказать это заявителю. После восстановления из копии повторить удаление. E-mail подписки: `delete from "Subscriber" where email='<email>';`.
