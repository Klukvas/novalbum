# Эксплуатация

Команды выполняет пользователь `deploy` из `/opt/qr-album`. Текущая версия и миграции описаны в [STATUS.md](STATUS.md).

Связанное: [README](../README.md) (раздел «Прод» и «Что нужно от владельца»), [ENV.md](ENV.md), [ARCHITECTURE.md](ARCHITECTURE.md).

Сервисы compose: `caddy`, `web`, `api`, `worker`, `faces`, `postgres`, `backup`, `redis`. В профиле `tools` работают разовые команды `migrate`, `preflight` и `products`.

## Как подключиться к командам

В отдельной оболочке Bash выполните

```bash
source scripts/_prod.sh        # функции dc и val
dc ps
dc logs --since 30m api worker
```

Помощник вызывает восстановление и выбирает сохранённые настройки, тег и Compose текущего поколения. После перехода между версиями откройте новую оболочку. Сервисы обновляйте через драйвер.

SQL: `dc exec postgres psql -U app -d app` (подставьте свои `POSTGRES_USER`, `POSTGRES_DB`).

Метрики:

```bash
dc exec -T api sh -c 'curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4000/api/metrics' | grep '^queue_'
```

## Что с сервером

Одна команда только читает: версии (работающая, записанная и предыдущая), контейнеры и их health, память и нагрузку, диск, очереди (ждут/в работе/упали), последнюю копию базы и её возраст, последние 10 ошибок за сутки и медленные запросы за сутки. Строки с `!` требуют внимания: копия старше 36 ч, диск больше 80 %, упавшие задачи, контейнер не `healthy` или не запущен. Часть, которую не удалось прочитать, так и пишет, остальное выводится. Настройки, ключи и данные гостей не печатаются.

```bash
scripts/server-status.sh                                    # на сервере от deploy
ssh deploy@<сервер> bash -s < scripts/server-status.sh      # со своего компьютера, ничего не ставит
```

**Ошибка по номеру.** Человек называет номер из 8 знаков (без 0, O, 1, I, L), например `K7QXM4PA`. Тот же номер стоит в ответе API (`ref`), в строке лога и в теге Sentry: в Sentry ищите `ref:K7QXM4PA`, в логах `dc logs --since 48h api worker web | grep K7QXM4PA`. Сбой страницы на сервере пишет номер в лог web (его же видит человек); сбой в браузере есть только в Sentry, и номер показывается, только если отчёт ушёл. У каждого события Sentry есть `release`: тег образа, который тогда работал.

**Ошибки в Sentry.** Ошибка браузера читается по исходникам, если CI отдал карты кода этого релиза (настройка: [ENV.md](ENV.md#карты-кода-браузера)). Проверка:
1. В логе Actions, задача «Images and rehearsal», шаг «Source maps to Sentry»: `source maps: N maps match the M files of the image` и `uploaded for release <тег>`. Жёлтое предупреждение «Source maps not uploaded» говорит, что не получилось, выкатка при этом идёт.
2. Sentry → Settings → Projects → проект web → Source Maps → Artifact Bundles: есть бандл с релизом `<тег>`.
3. В событии кадры стека показывают исходные файлы (`turbopack:///[project]/apps/web/src/...`) со строками кода. Если видны только `/_next/static/chunks/….js` и сверху пометка об ошибке обработки карт, то у события другой `release`, чем у бандла, или этот релиз не загружен.
Карта применяется только к событию с тем же `release`: события старых релизов без загрузки остаются нечитаемыми.

**Медленный запрос.** Строка `slow query` в логе api или worker: `query` это модель и операция (`Photo.findMany`) или `raw`, `ms` время, `skipped` сколько таких же за 10 с не записано. Порог 500 мс (`SLOW_QUERY_MS` в `apps/api/src/core/db.ts`). Текста запроса и значений в строке нет. Единичные строки под нагрузкой нормальны; много разных имён сразу говорит о медленной базе или диске (см. «Не работает база», «Кончился диск»).

## Первая настройка сервера

Полный порядок с аккаунтами и проверками: [LAUNCH.md](LAUNCH.md). Коротко:

1. Получить согласие владельца на деплой и аккаунты.
2. Сервер из `infra/server-init.sh`, ключ GitHub для пользователя `deploy`, переменные репозитория. Скрипты приносит первая выкатка.
3. Environment `production` в GitHub и `scripts/github-env.sh` со своего компьютера ([ENV.md](ENV.md#прод-откуда-берутся-значения)). Закрытый файл поколения создаёт драйвер.
4. DNS: A-записи сайта на сервер, домен медиа привязать к бакету R2.
5. Бакеты оригиналов, архива, медиа и бэкапов. Если ключ не имеет прав на настройку бакета, вручную задать: CORS originals (`PUT`, `GET`, `HEAD`, любые origin и заголовки, expose `ETag`), CORS media (`GET`, `HEAD`), lifecycle «прерывать незавершённый multipart через 3 дня».
6. Actions → CI → Run workflow: выкатка запускает `scripts/preflight.sh`, исправить причину ошибки и повторить «Roll out».
7. После `source scripts/_prod.sh` выполнить `"$root/scripts/smoke.sh" "$(val APP_URL)"`, `scripts/restore-check.sh`, настроить uptime на `/api/health`.

## Деплой

**Первый переход на драйвер.** После местной репетиции используйте обычный CI из `main`. Оставьте `DEPLOY_ENABLED`, `DEPLOY_CONFIRMED` и значения environment без изменений. Подготовка работающего сервера вручную не требуется. **Нельзя повторно запускать задания CI и Rollback из версий до перехода на драйвер.**

1. `scripts/release.sh` проверяет ключ SSH и Python 3.12 или новее, устанавливает совместимый комплект драйвера и вызывает `./release recover` до сборки настроек. Драйвер под блокировкой проверяет права, Docker, Compose, диск и тома.
2. Если есть старая установка, драйвер сверяет `infra/.current`, `.images`, эффективные настройки, команды, точки входа, лимиты, проверки здоровья, локальные ID образов и подключения работающих контейнеров, включая содержимое Caddyfile. `.candidate` служит подсказкой. Для этого перехода ожидается `PG_TAG=17-0d6616c95a70`. При расхождении проверьте указанный сервис или имя переменной, устраните причину и повторите совместимое задание.
3. Драйвер сохраняет проверенную версию L, выводит из работы старые скрипты и устанавливает служебные команды. Затем публикует L как `current` без `previous`. Если этот шаг прервётся, повторите совместимое задание. Решения о выборе версии принимает только `./release`.
4. CI передаёт архив и настройки в отдельный закрытый каталог. Драйвер сравнивает конфигурации Postgres, Redis, backup, томов и сетей. Он скачивает только недостающие образы приложения, проверяет ID локальных образов, подтверждение, хук поколения, Caddy, настройки без сети и внешние сервисы. Команды для подготовленного поколения приведены в [LAUNCH.md](LAUNCH.md).
5. Через текущий backup выполняется инкрементальная копия. Драйвер сохраняет `pending` в `.releases/state.json` перед миграцией и seed. Обновляет только web, api, worker и faces, затем пересоздаёт Caddy с файлом поколения и существующим томом данных.
6. После проверки контейнеров, неизменности инфраструктуры и smoke с адресом и юридическими страницами выбранной версии драйвер атомарно публикует `current=A, previous=L, pending=null`. Затем удаляет устаревшие поколения и их ненужные образы приложения и вызывает IndexNow. При следующем переходе с A на B импорт пропускается. Сохраните настройки архива и тег базы. Драйвер проверит [настройки сервисов](ENV.md#настройки-по-сервисам), включая параметры воркера при `SKIP_PREFLIGHT=yes`. После публикации B останется `previous=A`. Для возврата к A и повторного перехода на B используйте по одному откату на сохранённое поколение, каждый раз сверяя `./release status`. Драйвер применяет Compose выбранного поколения.

На шаге 4 внешний preflight кандидата проверяет, что браузер записывает оригинал один раз. CORS бакета originals должен разрешать заголовок `if-none-match`. Повторный PUT по той же ссылке и второе завершение multipart с другим ID должны вернуть 412 и сохранить содержимое первого файла без изменений. При ошибке проверьте CORS и поддержку `If-None-Match: *` для обеих операций у провайдера до повторной выкатки. При `SKIP_PREFLIGHT=yes` внешняя проверка пропускается.

Для подготовленного закрытого поколения выполните `./release preflight "$GEN"` или `./release products "$GEN"`. Создание товаров по умолчанию идёт в тестовом режиме. Для боевого режима после согласования используйте `./release products "$GEN" --live`.

Поколения совпадают, если одинаковы тег, ID образов, значения настроек, Compose, Caddyfile, имена, содержимое и признаки исполняемости исходных файлов в `scripts/`. Изменение даже одного скрипта создаёт другую версию, а служебные обёртки импорта, заголовок настроек и сгенерированный `runtime.yml` на сравнение не влияют.

При совпадении с `current` драйвер проверяет работающие сервисы и оставляет оба указателя и контейнеры на месте. При совпадении с `previous` он переключается на сохранённое поколение по правилам отката и меняет указатели местами. Оба случая обходятся без миграции. Перед очисткой драйвер заново читает состояние и проверяет все поколения из `current`, `previous` и `pending` и их локальные образы. При ошибке очистка останавливается.

**Права при первом импорте.** До публикации хранилища поколений драйвер проверяет сам каталог установки, деревья `infra/` и `scripts/` целиком, включая файлы прошлых версий. Владелец — текущий пользователь `deploy`. Для каждой группы файлов только этот пользователь может входить в неё явно или иметь её основной. Дополнительная группа `docker` у `deploy` этому не мешает. Допустимы обычные файлы и каталоги без ссылок и записи для остальных пользователей. У остальных также не должно быть чтения `infra/.env.prod`.

После полной проверки драйвер снимает групповую запись, а у `infra/.env.prod` — все права группы, оставляя режим `0600`. Журнал перечисляет изменённые каталоги. При отказе проверьте указанный путь и причину. После исправления или прерывания повторите совместимое задание. Повтор безопасен. После публикации хранилища действует строгая проверка без автоматической смены прав.

**Обновление драйвера.** Каждое совместимое задание передаёт полный комплект. Под блокировкой установщик готовит отдельный каталог по содержимому комплекта и атомарно заменяет `./release`, который указывает на проверенные файлы этой версии. Старые комплекты сохраняются. Это работает и при наличии ранее установленного драйвера без опубликованного состояния. При `pending` и наличии `current` сначала завершается восстановление прежним драйвером. При отказе остаётся прежний комплект. Первичная установка с `pending` без `current` продолжается тем же драйвером, обновление возможно после её завершения.

### При сбое

Активация продолжается на сервере при разрыве SSH. Пока она держит блокировку, дождитесь завершения. Не запускайте параллельную выкатку. `./release status` показывает UUID и теги после проверки незавершённой операции. `./release recover` восстанавливает текущее поколение при наличии `pending`. Сначала драйвер сверяет работающие контейнеры с исходным поколением. При сбое до переключения исправные сервисы продолжают работать. Восстановление затрагивает только отсутствующие или отличающиеся сервисы приложения и Caddy. На него зарезервировано 330 секунд в общем лимите. Перед снятием `pending` драйвер повторяет проверку после smoke. Любая следующая операция сначала завершает восстановление. Предупреждение о повреждённом `previous` допускает новую выкатку. Такой откат недоступен до восстановления проверенной копии.

| Момент | Действия |
| --- | --- |
| SSH или установка драйвера | Если драйвера ещё нет, повторите совместимое задание «Roll out». Иначе выполните `./release status` |
| Некорректное состояние, Docker, настройки, образы, Caddy, preflight или копия | Проверьте указанную причину и повторите «Roll out». Приложение ещё не переключалось. Внешняя проверка могла изменить настройки бакетов |
| Миграция или seed | Дождитесь завершения контейнера migrate. Выполните `./release recover`, проверьте таблицу `_prisma_migrations` и исправляйте схему вперёд |
| Запуск, smoke, откат, обрыв до публикации | Драйвер пытается вернуть исходную версию. Возможен короткий перерыв. При ошибке восстановления сохраните поколения, верните проверенные образы с исходными ID и выполните `./release recover` |
| Результат публикации неизвестен | Проверьте `./release status`. Версию определяет атомарно записанный файл состояния. Сбой очистки или IndexNow уже не меняет её |
| Первый запуск совершенно пустой базы | Перед созданием томов сохраняется `pending` без `current`. Исправьте причину и повторите то же задание с тем же тегом и настройками. Другую установку начинать нельзя |

Локальная репетиция требует Python 3.12+, Bash 3.2+, Docker с Compose v2, Node, Playwright с Chromium, heif-enc и FFmpeg. Освободите порты 8443, 9443 и 9444. Запуск из корня проекта — `NODE_PATH="$(npm root -g)" TAG=rehearsal IMAGE_PREFIX='' PG_TAG=17 scripts/rehearsal.sh`. Для полной проверки SSH нужны локальные ревизии `7f6cc16`, `44deb4a` и `9d58864`. Добавьте `REHEARSAL_SSH=yes`. Тест запускает временный SSH-сервер с доступом к сокету Docker, выполняет две выкатки через старый скрипт при `umask 0002`, проверяет остановку первого драйвера и импорт обновлённым комплектом. Далее он собирает и запускает `9d58864` её драйвером, выкатывает проверяемую версию, сверяет настройки контейнеров, проверяет гостевую загрузку, поиск по лицу, архив, почту и тестовый платёж. Затем прерывает Compose при замене Caddy, проверяет восстановление с медленной остановкой воркера и отдельно разрывает соединение при откате.

## Откат

Перед откатом проверьте [правила смены ключей](#смена-ключей). Smoke не проверяет ключи хранилища, почты и платежей. После отката загрузите один файл, скачайте его и проверьте доставку одного письма.

В Actions → Rollback оставьте тег пустым для выбора `previous`. Допустим и явный тег предыдущей версии, если он отличается от текущего. При совпадении тегов выбирайте пустое поле. На сервере эквивалентная команда — `./release rollback`. Исторические теги без сохранённого поколения недоступны.

Явный **текущий** тег в Actions → Rollback применяет свежие настройки из GitHub к текущим скриптам, Compose и образам. Драйвер создаёт поколение и запускает preflight только для новой комбинации. Если настройки совпадают, в том числе при повторе после потери ответа, обе сохранённые версии остаются на месте. При откате на сохранённое поколение драйвер использует его настройки даже при ошибке сборки новых. При таком откате и автоматическом восстановлении он предупреждает о пропуске проверок нового кандидата, включая хук, проверку Caddy до запуска и оба этапа preflight. Проверки целостности, неизменности инфраструктуры, здоровья сервисов и smoke остаются обязательными. Оба пути записывают `pending` перед переключением, пропускают копирование базы, миграцию и seed. Откат не возвращает схему БД и изменения внешних сервисов.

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
| Сервер потерян | Сначала выполните процедуру ниже. Обычная выкатка на пустой сервер создаёт новую базу |
| Список копий | `dc exec -T -u postgres backup pgbackrest --stanza=main info` |
| Сделать полную копию сейчас | `dc exec -T backup backup.sh once` |

`restore-check.sh` удаляет временный контейнер при выходе: он проверяет копию, а не отдаёт данные. Оригиналы фото в бэкап БД не входят. Redis после потери не восстанавливают: задача `stuck` заново ставит обработку из БД; письма и архивы, ждавшие в очереди, пропадут.

### Комплект восстановления

**Без полного зашифрованного комплекта вне сервера восстановление на новой машине невозможно.** GitHub не возвращает значения секретов. После первой успешной выкатки, каждой смены поколения и обслуживания обновите комплект. Держите предыдущий до проверки нового. Исключите одновременные выкатки, выключите трассировку команд и запись терминала. В новой оболочке под `deploy` выполните

```bash
set -euo pipefail
umask 077
./release status
source scripts/_prod.sh
bundle=$(mktemp -d)
cp -a "$root" "$bundle/generation"
dc --profile tools config --format json > "$bundle/model.json"
python3 -I - "$bundle" <<'PY'
import json, pathlib, subprocess, sys
d = pathlib.Path(sys.argv[1])
m = json.loads((d / "generation/images.json").read_bytes())
refs = sorted(set(m["refs"].values()))
ids = json.loads(subprocess.check_output(["docker", "image", "inspect", *refs]))
actual = {ref: image["Id"] for ref, image in zip(refs, ids, strict=True)}
if {s: actual[r] for s, r in m["refs"].items()} != m["ids"]:
    sys.exit("image mismatch")
subprocess.run(["docker", "image", "save", "-o", d / "images.tar", *refs], check=True)
PY
(cd "$bundle" && find generation model.json images.tar -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
printf '%s\n' "$bundle"
```

Последняя строка содержит путь комплекта. С компьютера владельца перенесите каталог целиком через `scp -pr` по SSH с проверенным ключом на смонтированный зашифрованный диск. Отключите диск после проверки. Ключ диска храните отдельно. В `generation` должны быть полный снимок `infra/.env.prod` (включая `APP_SECRET`, `POSTGRES_PASSWORD`, `BACKUP_PASSPHRASE` и ключи сервисов), скрипты, Compose, Caddyfile, `runtime.yml` и `images.json` с TAG, IMAGE_PREFIX, PG_TAG, refs и ids. В `images.tar` входят web, API и worker, faces, migrate, Postgres и backup, Redis и Caddy. Теги в реестре могут измениться. `model.json` также содержит секреты. Сохраните доступ к провайдерам и копиям БД с WAL, оригиналам, архиву и медиа отдельно от машины.

На изолированном узле той же архитектуры откройте копию с диска и выполните проверку ниже до запуска контейнеров. Проверьте также ежемесячный `scripts/restore-check.sh` на рабочем узле. Только после успешной проверки удалите временный каталог комплекта на сервере.

### Замена сервера

1. Остановите автоматические выкатки, исключите запись со старого узла и закройте публичный трафик. Подготовьте новый узел через `infra/server-init.sh`. Перенесите комплект по SSH в закрытый каталог под `deploy` и задайте его абсолютный путь в `bundle`. Работайте из пустого `/opt/qr-album` с той же версией Compose, без трассировки. Убедитесь, что проект отсутствует и том базы ещё не создан. При любой ошибке остановитесь.
2. Проверьте контрольные суммы, права, ID загруженных образов и совпадение всей конфигурации инфраструктуры с исходной. Команды не выводят значения настроек. Файл поколения не исполняйте.

```bash
set -euo pipefail
umask 077
(cd "${bundle:?}" && sha256sum --quiet -c SHA256SUMS)
cp -a "$bundle/generation/"{infra,scripts} .
chmod 600 infra/.env.prod
docker image load -i "$bundle/images.tar" >/dev/null
metadata=$(python3 -I - "$bundle/generation/images.json" <<'PY'
import json, subprocess, sys
m = json.load(open(sys.argv[1]))
for service, ref in m["refs"].items():
    image = json.loads(subprocess.check_output(["docker", "image", "inspect", ref]))[0]
    if image["Id"] != m["ids"][service]:
        sys.exit("image mismatch")
print(m["TAG"], m["IMAGE_PREFIX"], m["PG_TAG"])
PY
)
read -r TAG IMAGE_PREFIX PG_TAG <<< "$metadata"
APP_ENV_FILE="$PWD/infra/.env.prod"
restore_dc() {
  env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$HOME" \
    ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} ${DOCKER_CONTEXT:+DOCKER_CONTEXT="$DOCKER_CONTEXT"} \
    ${DOCKER_CERT_PATH:+DOCKER_CERT_PATH="$DOCKER_CERT_PATH"} ${DOCKER_TLS_VERIFY:+DOCKER_TLS_VERIFY="$DOCKER_TLS_VERIFY"} \
    ${XDG_RUNTIME_DIR:+XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR"} TAG="$TAG" IMAGE_PREFIX="$IMAGE_PREFIX" PG_TAG="$PG_TAG" \
    APP_ENV_FILE="$APP_ENV_FILE" docker compose -p qr-album --project-directory "$PWD/infra" \
    --env-file "$APP_ENV_FILE" -f "$PWD/infra/docker-compose.prod.yml" "$@"
}
restore_dc --profile tools config --format json | python3 -I -c '
import json, sys
saved, new = json.load(open(sys.argv[1])), json.load(sys.stdin)
for key in ("networks", "volumes"):
    if new[key] != saved[key]: sys.exit(key + " differ")
for name in ("postgres", "redis", "backup"):
    if new["services"][name] != saved["services"][name]: sys.exit(name + " differs")
' "$bundle/model.json"
```

На этом проверка комплекта заканчивается. При реальной замене сначала запустите только восстановление и Postgres. В командах SQL подставьте пользователя и имя БД установки.

```bash
restore_dc run --rm --no-deps -T --user root --entrypoint bash backup -ec '
  install -d -o postgres -g postgres -m 700 "$PGDATA"
  su postgres -s /bin/bash -c restore.sh
  test "$(cat "$PGDATA/PG_VERSION")" = 17
  test -s "$PGDATA/global/pg_control"
  test -s "$PGDATA/backup_label"
  pg_controldata "$PGDATA" >/dev/null
' &&
restore_dc up -d --no-deps --no-build --pull never --wait postgres &&
restore_dc exec -T postgres psql -U app -d app -c 'select pg_is_in_recovery(), (select count(*) from "Photo")'
```

3. При любой ошибке остановитесь. Дождитесь `pg_is_in_recovery() = false`, проверьте полноту данных и миграции. Только после проверки включите резервирование и приложение.

```bash
restore_dc exec -T postgres psql -U app -d app -Atc 'select not pg_is_in_recovery()' | grep -qx t &&
restore_dc up -d --no-deps --no-build --pull never --wait redis backup &&
restore_dc up -d --no-deps --no-build --pull never --wait web api worker faces &&
restore_dc up -d --no-deps --no-build --pull never --wait caddy &&
printf '%s\n' "$TAG" > infra/.current &&
cp infra/.current infra/.candidate &&
printf 'IMAGE_PREFIX=%s\nPG_TAG=%s\n' "$IMAGE_PREFIX" "$PG_TAG" > infra/.images
```

4. Проверьте сайт, копию и адрес SSH нового сервера. Переключите трафик и запустите совместимый CI для импорта проверенной установки. Не запускайте `restore.sh` в заполненном каталоге.

## Настройки

Порядок изменения значений в GitHub environment `production` описан в [ENV.md](ENV.md#прод-откуда-берутся-значения). Применяйте их новой выкаткой или обновлением с текущим тегом. Файлы поколений неизменны.

`APP_SECRET`, `POSTGRES_PASSWORD` и `BACKUP_PASSPHRASE` должны быть заполнены и совпадать с проверенной исходной версией. Если GitHub потерял значение, восстановите его из доверенной копии через защищённый канал. Смена этих ключей требует отдельного обслуживания с проверкой резервных копий и выводом из обращения несовместимых поколений.

Тексты `content/events` и `content/corporate` не читают настройки: в них вписаны оговорка «поиск по лицу пока недоступен в ЕС/ЕЭЗ» и покупка места для одного события внутри альбома. При изменении `FACES_ENABLED` или `FACES_EU_ENABLED` или смене продукта Creem для разового пакета поправить эти страницы во всех трёх языках. Лендинг берёт то и другое из настроек и `/plans/event` сам.

### Сигнал о копии

`BACKUP_PING_URL` входит в конфигурацию backup. Обычная выкатка и обновление настроек остановятся с `backup differs`. Для новой установки задайте адрес до создания томов. На работающем узле смена адреса требует отдельного окна обслуживания с повторным импортом. Старые поколения после этого несовместимы для отката.

1. Запретите параллельные задания, выполните `./release recover`, проверьте отсутствие `pending`. Сделайте полную копию и проверьте восстановление. Подготовьте [комплект восстановления](#комплект-восстановления). Дождитесь окончания копирования. Закройте трафик. В той же оболочке Bash с `root`, `bundle` и `dc` из раздела про комплект подготовьте отдельную копию текущей установки. Сохраните исходные каталоги до конца проверки.
2. Подставьте адрес HTTPS из монитора через скрытый ввод. Проверьте конфигурацию до запуска. Допустима только смена `BACKUP_PING_URL` в backup и в сервисах, читающих общий файл. Postgres, Redis, сети и тома должны совпасть полностью.

```bash
exec 9>.release.lock
flock -n 9
saved=$(mktemp -d "$PWD/.release.maintenance.XXXXXXXX")
cp -a "$root/infra" "$saved/new"
python3 -I - "$saved/new/.env.prod" <<'PY'
import getpass, pathlib, sys
p = pathlib.Path(sys.argv[1])
url = getpass.getpass("Heartbeat HTTPS URL: ")
if not url.startswith("https://") or any(c.isspace() or c in "'\\$#" for c in url):
    sys.exit("invalid URL")
lines = p.read_text().splitlines()
idx, = [i for i, line in enumerate(lines) if line.startswith("BACKUP_PING_URL=")]
lines[idx] = "BACKUP_PING_URL='" + url + "'"
p.write_text("\n".join(lines) + "\n")
PY
printf '%s\n' "$TAG" > "$saved/new/.current"
cp "$saved/new/.current" "$saved/new/.candidate"
printf 'IMAGE_PREFIX=%s\nPG_TAG=%s\n' "$IMAGE_PREFIX" "$PG_TAG" > "$saved/new/.images"
mv infra "$saved/infra"
mv "$saved/new" infra
```

3. Определите функцию `restore_dc` из раздела «Замена сервера», задав `APP_ENV_FILE="$PWD/infra/.env.prod"`. Сохраните результат `restore_dc --profile tools config --format json > "$saved/new.json"`. Сравните с исходным снимком без печати значений. Обновите backup и сервисы приложения по Compose выбранной версии и привяжите Caddy к файлу новой установки. Не запускайте миграции.

```bash
python3 -I - "$bundle/model.json" "$saved/new.json" <<'PY'
import json, sys
a, b = [json.load(open(name)) for name in sys.argv[1:]]
for model in (a, b):
    model.get("x-app", {}).pop("env_file", None)
    for name in ("backup", "api", "web", "faces", "worker", "migrate", "preflight"):
        model["services"].get(name, {}).get("environment", {}).pop("BACKUP_PING_URL", None)
    mounts = model["services"]["caddy"]["volumes"]
    mounts.sort(key=lambda mount: mount["target"])
    for mount in mounts:
        if mount["target"] == "/etc/caddy/Caddyfile":
            mount.pop("source")
if a != b:
    sys.exit("unexpected configuration change")
PY
restore_dc up -d --no-build --pull never --no-deps --wait backup web api worker faces
restore_dc up -d --no-build --pull never --no-deps --force-recreate caddy
restore_dc exec -T backup sh -ec 'test -n "$BACKUP_PING_URL"'
mv scripts "$saved/scripts"
cp -a "$root/scripts" scripts
if [ -d .release.retired ]; then mv .release.retired "$saved/retired"; fi
mv .releases "$saved/generations"
flock -u 9
exec 9>&-
./release recover
./release status
```

4. При сбое оставьте трафик и автоматические задания выключенными. Верните перемещённые каталоги из `saved` на прежние места, отложив новые отдельно. После освобождения блокировки заново подключите `source scripts/_prod.sh` и запустите `dc up -d --no-build --pull never --no-deps --wait backup web api worker faces` и `dc up -d --no-build --pull never --no-deps --force-recreate caddy`. Проверьте исходную версию.
5. После успешного импорта в новой оболочке подключите `source scripts/_prod.sh`, выполните `"$root/scripts/smoke.sh" "$(val APP_URL)"` и `scripts/restore-check.sh`. На своём компьютере задайте тот же адрес через `scripts/github-env.sh BACKUP_PING_URL`. Обновите зашифрованный комплект, уберите закрытый архив обслуживания с узла, откройте трафик и разрешите выкатки. Подтвердите приём сигнала после следующей плановой ночной копии. Ручная `backup.sh once` его не отправляет.

## Смена ключей

Для обычных ключей используйте `scripts/github-env.sh ИМЯ` и повторите совместимый «Roll out». Для защищённых ключей и инфраструктуры согласуйте отдельное обслуживание.

Старый ключ хранилища, почты, платежей, CDN, капчи или Google должен действовать, пока его использует хотя бы одно сохранённое поколение.

1. До замены выполните `./release status` в `/opt/qr-album`. Запишите UUID `current` и `previous` (если есть).
2. Успешно выкатите новый ключ, затем ещё одно изменение кода или настроек с этим ключом. Повтор без изменений не считается. Отдельной команды для удаления `previous` нет.
3. Снова выполните `./release status`. Отзовите старый ключ, только если `current` и `previous` показывают UUID этих двух новых поколений.

**При утечке отзовите ключ немедленно.** Пока есть поколение с отозванным ключом, не откатывайтесь на него. Выпустите исправление с новым ключом и смените поколения в том же порядке.

| Ключ | Порядок и последствия |
| --- | --- |
| `APP_SECRET` | все фотографы войдут заново, PIN спросят снова, гости начнут новую сессию, пара снова открывает ссылку-приглашение. Менять только при утечке |
| `FACES_TOKEN`, `METRICS_TOKEN` | `scripts/github-env.sh` не заменяет уже заданное значение, порядка смены пока нет |
| `POSTGRES_PASSWORD` | отдельное обслуживание БД, роли и строки подключения с проверкой доступа |
| `S3_*`, `MEDIA_S3_*` | после отзыва старого ключа ссылки, подписанные им, перестанут работать |
| `BACKUP_PASSPHRASE` | на месте не меняется: нужен новый пустой бакет (или путь) и новая полная копия; старые копии читаются только старой фразой |
| `BACKUP_S3_*` | отдельное обслуживание инфраструктуры, затем проверить `info` |
| `CREEM_WEBHOOK_SECRET` | согласуйте смену в Creem и environment по правилу выше. Повторно отправьте отклонённые события Creem |

## Симптом → проверка → действие

### Фото остаются в обработке

| Проверка | Действие |
| --- | --- |
| `dc ps`: `worker` healthy? | `dc start worker`; логи `dc logs worker` |
| `queue_oldest_seconds`, `queue_jobs{state="failed"}` | см. «Повтор упавших задач» |
| `select status, kind, count(*) from "Photo" group by 1,2;` | видео идут по одному с низким приоритетом, это нормально |
| `faces` недоступен | фото всё равно становятся `READY`; не работают только поиск и индексация |

`stuck` повторяет упавшие задачи `images`, `video` и `cleanup` раз в 6 часов, пока задаче меньше недели. Если ждать нельзя, повторите вручную.

### Повтор упавших задач

Готового скрипта нет. Команда ниже использует `Queue.retryJobs` из bullmq; **на живой очереди не запускалась**. Имя очереди: `images`, `video`, `voice`, `imports`, `exports`, `mail`, `cleanup`, `cron`.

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
| `df -h`, `docker system df` | проверьте результат автоматической очистки и `./release status`. Сохраните образы текущего, предыдущего и незавершённого поколений |
| `dc logs postgres`: ошибки `archive-push` | бакет бэкапов недоступен, WAL копится на диске. Починить доступ, проверить `dc exec -T -u postgres backup pgbackrest --stanza=main check`. Файлы из `pg_wal` руками не удалять |
| `/tmp` воркера во время видео | подождать или снизить `VIDEO_CONCURRENCY` |

Логи контейнеров ограничены (5 файлов по 20 МБ).

### Не работает база

| Проверка | Действие |
| --- | --- |
| `/api/health` отвечает 500 | `dc ps`, `dc logs postgres`, диск, память |
| контейнер остановлен | Запустите существующий контейнер по инструкции ниже, затем повторите восстановление |
| данные повреждены | остановить `api`, `worker`, `backup`, сохранить том, восстановить по README |

Если `pending` мешает подключить `_prod.sh`, откройте новую оболочку под `deploy` в `/opt/qr-album`. Исключите параллельную выкатку. После устранения причины остановки запустите только единственный существующий контейнер Postgres проекта. Если его нет или найдено несколько, остановитесь для проверки.

```bash
set -e
pg=$(docker ps -aq --filter label=com.docker.compose.project=qr-album \
  --filter label=com.docker.compose.service=postgres --filter label=com.docker.compose.oneoff=False)
[[ "$pg" =~ ^[0-9a-f]{12}$ ]]
[ "$(docker inspect -f '{{.State.Status}}' "$pg")" = exited ]
docker start "$pg" >/dev/null
for i in {1..60}; do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$pg")" = healthy ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$pg")" = healthy ]
./release recover
```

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

Обработка лиц разрешена при `FACES_ENABLED=true`. Для ЕС/ЕЭЗ дополнительно требуется `FACES_EU_ENABLED=true`. Preflight предупреждает о каждом включённом флаге. Для паузы задайте `FACES_ENABLED=false` для API, worker и web. Пауза сохраняет данные. Фотограф может выключить поиск и стереть данные даже во время паузы.

| Способ | Что даёт | Чего не даёт |
| --- | --- | --- |
| Гость: «Не обрабатывать моё лицо» | скрывает текущие и новые фото с ним, удаляет его шаблоны | в `FaceStop` остаются разные шаблоны из запросов гостя для распознавания на новых фото |
| Удалить фото с этим человеком | удаляет эмбеддинги этих фото | сами фото |
| Фотограф выключает поиск по лицу | стирает все эмбеддинги, стоп-лист, результаты альбома | поиск для всех; скрытые фото остаются скрытыми |

Чтобы удалить и стоп-лист, выключите поиск в альбоме. Смена страны на страну без обработки лиц делает это во всех альбомах аккаунта. Журнал согласий без биометрии сохраняется до удаления альбома.

Сервис не создаёт и не хранит вырезки лиц. При скрытии по просьбе гостя, выключении поиска и смене страны с отключением поиска API удаляет старые файлы под `a/<albumId>/f/`. При скрытии по лицу гостевые архивы с этим фото получают статус `EXPIRED`. Архив фотографа остаётся доступен. При сбое сборки воркер удаляет все части ZIP. Если удаление не удалось, воркер помечает архив как `EXPIRED` и выставляет `faceCleanup` для повторной очистки. Очистка удаляет и их файлы под `a/<albumId>/z/<token>/`. При удалении альбома удаляется весь его каталог. Если хранилище временно недоступно, запрос пользователя остаётся успешным, повторять его вручную не требуется. Задача `stuck` каждые пять минут повторяет очистку альбомов с `"faceCleanup" = true`. После выключения проверьте, что флаг сброшен и оба счётчика равны нулю.

```sql
select "faceCleanup", (select count(*) from "Face" where "albumId"=a.id) faces,
       (select count(*) from "FaceStop" where "albumId"=a.id) stops
from "Album" a where a.id='<id>';
```

Убедитесь в панели хранилища, что под `a/<albumId>/f/` пусто. В бэкапах данные остаются до окончания хранения (30 дней): сказать это заявителю. После восстановления из копии повторить удаление. E-mail подписки: `delete from "Subscriber" where email='<email>';`.
