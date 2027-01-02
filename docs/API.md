# HTTP API

Составлено по декораторам в `apps/api/src`. Всего 121 эндпоинт. Схемы тел: `packages/shared/src/contracts.ts`. Контекст: [ARCHITECTURE.md](ARCHITECTURE.md).

## Общее

| Guard | Кто | Его ошибки |
| --- | --- | --- |
| нет | кто угодно | |
| Studio | фотограф с cookie `sid`; альбом из `:albumId` должен быть его | 401 `signed_out`, 404 `not_found` |
| Album | любой с токеном альбома, PIN пройден (пара без PIN) | 404 `not_found`, 401 `pin_required` |
| Guest | Album + гостевая сессия | ещё 401 `guest_required` |
| Couple | Guest с ролью `COUPLE` | ещё 403 `couple_only` |

После начала окончательного удаления аккаунта запросы на изменение данных через Studio и по ключу Lightroom получают 409 `deletion_started`. Чтение данных аккаунта и выход остаются доступны. Альбомы уже отмечены удалёнными, поэтому гостевые загрузки получают 404 `not_found`.

Везде возможны: 400 `invalid_input` (с `fields`) или `bad_request`, 403 `bad_origin` (не GET), 413 `too_large`, 500 `server_error` с `ref`: номер ошибки из 8 знаков, тот же в строке лога и в теге Sentry `ref`. Превышение лимита: 429 `rate_limited` с `retryAfter` и заголовком `Retry-After`. Ошибки guard в таблицах не повторяются. «-» в колонке тела: тела нет.

## health (`health.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| GET `/api/health/live` | нет | - | |
| GET `/api/health` | нет | - | 500, если нет БД или Redis |
| GET `/api/metrics` | в проде `Authorization: Bearer METRICS_TOKEN` | - | 404 без токена; Prometheus |

## auth (`studio/auth.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| POST `/api/auth/register` | нет | `registerInput` | при публикации документов обязателен `termsVersion` из `LEGAL_DATE`, при отсутствии или несовпадении 409 `terms_changed` (обновить страницу). 409 `email_taken`; 10/час на IP. Необязательный `kind` (`EVENT` или `PHOTOGRAPHER`) сохраняется на аккаунте; без него (страница прошлой версии) `kind` остаётся `null`. `own: true` или `kind: EVENT` выключают кнопку заявки (`leadMode: OFF`) |
| POST `/api/auth/login` | нет | `loginInput` | 401 `wrong_credentials`; 30/15 мин на IP, 10/15 мин на e-mail |
| POST `/api/auth/logout` | нет | - | |
| POST `/api/auth/forgot` | нет | `forgotInput` | всегда успех; 5/час на IP и на e-mail |
| POST `/api/auth/reset` | нет | `resetInput` | 400 `link_expired` |
| POST `/api/auth/verify` | нет | `tokenInput` | 400 `link_expired` |
| GET `/api/auth/invite/:code` | нет | - | 404; название студии, которая пригласила |
| POST `/api/auth/verify/resend` | Studio | - | 3/час |
| GET `/api/auth/me` | Studio | - | `facesAvailable`, флаги `facesEnabled` и `facesEu`, число альбомов с включённым поиском `faceAlbums`; `kind`: `EVENT`, `PHOTOGRAPHER` или `null` (аккаунт до вопроса, показывается как фотограф) |
| PUT `/api/auth/me` | Studio | `accountInput` | Смена страны на страну без обработки лиц выключает поиск и стирает данные лиц во всех альбомах. Если удалить файлы не удалось, фоновая задача повторит попытку автоматически. `kind` меняет только то, что показывает кабинет: права, тарифы, цены, лимиты и оплата от него не зависят; вернуть `null` нельзя |
| DELETE `/api/auth/me` | Studio | `deleteAccountInput` | сразу запрашивает отмену продления, возвращает `deleteAfter` даже при недоступности провайдера. 401 `wrong_credentials` |
| POST `/api/auth/me/restore` | Studio | - | отменяет удаление и прекращает повторные попытки отменить продление. Подписку не возобновляет. 409 `deletion_started`, если уже началось окончательное удаление |

## Альбомы (`studio/albums.controller.ts`)

Префикс `/api/studio/albums`, все Studio.

| Метод и путь | Тело | Ошибки |
| --- | --- | --- |
| GET `/api/studio/albums` | - | |
| POST `/api/studio/albums` | `albumCreate` | 402 `read_only`, 409 `album_limit` |
| GET `/api/studio/albums/:albumId` | - | |
| PUT `/api/studio/albums/:albumId` | `albumUpdate` | 400 `invalid_input` (чужая обложка) |
| PUT `/api/studio/albums/:albumId/pin` | `pinInput` | |
| PUT `/api/studio/albums/:albumId/faces` | `facesEnable` | Включение требует разрешения для страны и общего флага, иначе 403 `faces_region`. Без согласия 400 `faces_consent`. Выключение доступно и при запрете обработки |
| DELETE `/api/studio/albums/:albumId` | - | |
| GET `/api/studio/albums/:albumId/qr.svg?quiet=1` | - | без стиля те же байты, что раньше; `quiet=1` добавляет поле 4 модуля, `quiet=0` или без него — нет |
| GET `/api/studio/albums/:albumId/qr.png` | - | только код, ≥ 1024 px, поле 4 модуля |
| PUT `/api/studio/albums/:albumId/qr-style` | `{ qrStyle: { colour, dots, corners, centre, caption } \| null }` | 400 неверная схема; 422 `{ error: 'qr_caption_char', char }`, если в подписи есть знак, которого нет в шрифтах печати (`QR_TEXT_CHARS`: буквы uk, pl, en, цифры, простая пунктуация; без эмодзи, других письменностей и символов вроде ♥), подпись не меняется и не сохраняется; 422 `qr_unreadable`, если код не читается (jsQR) на 200 px (печать A6) или 260 px (экран); `null` возвращает обычный код |
| GET `/api/studio/albums/:albumId/card.pdf?size=A6\|A5\|A3\|sheet&design=journal\|classic\|photo\|colour` | - | неверное значение: A6, `journal`; `photo` без обложки: `journal` |
| PUT, DELETE `/api/studio/albums/:albumId/template` | - | шаблон аккаунта из этого альбома |
| GET `/api/studio/albums/:albumId/couple` | - | `[{ id, name, createdAt }]` |
| DELETE `/api/studio/albums/:albumId/couple/:guestId` | - | 404; ссылка для пары меняется |
| POST `/api/studio/albums/:albumId/invite` | `inviteInput` | |
| POST `/api/studio/albums/:albumId/invite/reset` | - | |
| POST `/api/studio/albums/:albumId/announce` | `announceInput` | 400 `nothing_to_announce` |

## Модерация и выбор (`studio/moderation.controller.ts`)

Префикс `/api/studio/albums/:albumId`, все Studio.

| Метод и путь | Тело | Заметки |
| --- | --- | --- |
| GET `.../photos?filter=photographer\|guests\|pending\|hidden\|quarantine` | - | без пагинации; в строке `author`, `animal`, `guestId` (фильтр по гостю считает клиент) |
| GET `.../comments` | - | последние 500; `author`, `animal` |
| GET `.../reports` | - | нерешённые |
| GET `.../decisions` | - | последние 200 |
| POST `.../moderate` | `moderateInput` | |
| GET `.../selection` | - | |
| GET `.../selection/export?format=csv\|txt` | - | файл |
| GET `.../stats` | - | по дням |
| PUT `.../selection/reopen` | - | |

## Бренд и заявки (`studio/brand.controller.ts`)

Все Studio.

| Метод и путь | Тело | Ошибки |
| --- | --- | --- |
| PUT `/api/studio/brand` | `brandInput` | 400 `invalid_input`, 402 `plan_required`, 409 `domain_taken` |
| POST `/api/studio/brand/logo` | байты картинки, до 8 МБ | 400 `unsupported_file` |
| DELETE `/api/studio/brand/logo` | - | |
| GET `/api/studio/leads` | - | до 1000 |
| PUT `/api/studio/leads/:id` | `leadStatus`: `status`, необязательные `amount` (целое) и `currency` | 404 |
| GET `/api/studio/report?period=month\|year\|all` | - | 400 `invalid_input`; итог и строки по альбомам |
| DELETE `/api/studio/leads/:id` | - | |

## Профиль студии (`studio/profile.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| GET `/api/studio/profile` | Studio | - | выбор, адрес, предложенный адрес, альбомы с числом подходящих фото |
| PUT `/api/studio/profile` | Studio | `profileInput` | 400 `slug_format`, `slug_reserved`, `profile_few`, `profile_consent`, `profile_email` (включение без подтверждённой почты); 409 `slug_taken`, `profile_photos` |
| GET `/api/studio/profile/albums/:albumId/photos` | Studio | - | 404 чужому; только фото, которые можно показать |
| GET `/api/studio/profile/preview` | Studio | - | сохранённый черновик в виде `ProfilePublic` |
| GET `/api/s/:slug` | нет | - | `ProfilePublic`; 404, если страница выключена |
| POST `/api/s/:slug/leads` | нет | `leadInput` | 404, если форма выключена; 5/час на IP для каждой студии, 60/час на студию |
| GET `/api/profiles?page=` | нет | - | для sitemap: `{ items: [{ slug, locale, updatedAt }], next }`, по 1000, `next` это номер следующей страницы или `null`; только включённые и с 6 фото; кэш 5 минут |

## Загрузки (`media/uploads.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| POST `/api/studio/albums/:albumId/uploads` | Studio | `uploadInit` | 402 `read_only` |
| POST `/api/studio/albums/:albumId/uploads/status` | Studio | `uploadStatusInput` | |
| POST `/api/studio/albums/:albumId/uploads/:id/parts` | Studio | `partsInput` | 404, 409 `upload_restart` |
| POST `/api/studio/albums/:albumId/uploads/:id/complete` | Studio | - | 404, 409 `parts_missing`, `upload_restart`, `size_mismatch` |
| DELETE `/api/studio/albums/:albumId/uploads/:id` | Studio | - | 404 |
| POST `/api/g/:token/uploads` | Guest | `uploadInit` | 403 `uploads_off`, 400 `name_required`, 402 `read_only`; 400 файлов/час на гостя. Parts и complete начатой загрузки имени не требуют |
| POST `/api/g/:token/uploads/status` | Guest | `uploadStatusInput` | |
| POST `/api/g/:token/uploads/:id/parts` | Guest | `partsInput` | 404, 409 `upload_restart` |
| POST `/api/g/:token/uploads/:id/complete` | Guest | - | 404, 409 `parts_missing`, `upload_restart`, `size_mismatch` |
| DELETE `/api/g/:token/uploads/:id` | Guest | - | 404 |

Init отвечает 200 со списком планов (`UploadPlan`). Отказ по файлу приходит внутри: `action: "rejected"`, `reason`: `unsupported_type`, `photo_too_large`, `video_too_large`, `id_conflict`, `blocked`, `uploading_elsewhere`, `guest_limit`, `album_guest_limit`, `album_full`, `pass_full`, `quota_exceeded`.

Поле `id` повторяет значение из запроса, а для частей, завершения, отмены и статусов используйте `photoId` из плана — случайный UUID, который сервер назначает каждому новому фото.

Для `action: "put"` отправьте все заголовки из `headers`, включая подписанный `If-None-Match: *`. Оригинал записывается один раз. При повторном PUT хранилище отвечает 412. После 412 или потери ответа снова запросите план для того же файла.

Для `action: "multipart"` запрашивайте ссылки только на части от 1 до `partCount`, которых нет в `done`. Если в `done` уже все части, сразу вызовите `/uploads/:photoId/complete`. Такой план возможен и после одиночного PUT.

## Перенос по ссылке (`media/imports.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| POST `/api/studio/albums/:albumId/imports` | Studio | `importInput` | 400 `import_link`, `import_drive_off`; 402 `read_only`; 409 `import_busy`; 30/час на фотографа |
| DELETE `/api/studio/albums/:albumId/imports/active` | Studio | - | останавливает; добавленное остаётся |

Ход работы приходит в `GET /api/studio/albums/:albumId`, поле `import`. Сама ссылка не возвращается.

## Голосовые пожелания (`guest/wishes.controller.ts`)

Префикс `/api/g/:token/wishes`.

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| GET `` | Guest | - | паре готовые и свои, гостю только свои; `author`, `animal` |
| POST `` | Guest | `application/octet-stream`, до 8 МБ | 400 `wish_broken`, `name_required`, 402 `read_only`, 403 `wishes_off`, 409 `wish_limit`; 20/час на гостя |
| GET `/:id/audio` | Guest | - | 302 на временную ссылку; 404 чужому |
| GET `/all.zip` | пара | - | 403, 404 |
| DELETE `/:id` | автор или пара | - | 404 |

## Гость (`guest/guest.controller.ts`)

Префикс `/api/g/:token`.

Имя гостя уникально в альбоме без учёта регистра, пробелов и похожих латинских букв (`nameKey` в `packages/shared/src/identity.ts`). Все записи имени идут через `claimName` (`guest/claim-name.ts`): при совпадении «Оля» становится «Оля 2», «Оля 2» становится «Оля 3»; после 10 попыток 409 `name_busy`. Клиент сравнивает ответ с тем, что отправил. `animal` хранится только у готовых имён и сбрасывается, если фотограф выключил `nicknames`. При выключенных `nicknames` гость или пара без имени получают 400 `name_required` на комментарий, начало загрузки и пожелание. Проектор (`/api/live/:token`) пометку `m` не получает.

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| GET `/api/g/:token` | нет | - | 404; при PIN отдаёт только имена и студию. `nicknames`, `viewer.animal` |
| GET `.../version` | нет | - | 404 |
| POST `.../pin` | нет | `pinTry` | 403 `wrong_pin`, `pin_locked`; 429 `pin_locked`; 5/15 мин на IP и альбом |
| POST `.../view` | Album | - | |
| POST `.../session` | Album | `guestStart` | 400 `rude`, 403 `robot`, 409 `name_busy`; 400 новых/час на IP и альбом. Ответ `{ name, animal }`; без имени сессия есть, имя прежнее |
| PUT `.../name` | Guest | `guestName` | 400 `rude`, 409 `name_busy`; 10/час на гостя. Ответ `{ name, animal }` |
| POST `.../join` | нет | `{ invite, name? }`, имя по `guestName` | 404, 400 `link_expired`, `rude`, 409 `name_busy`; 20/15 мин на IP. Ответ `{ name, animal }` |
| GET `.../items?section=&limit=&guest=` | Album | - | разделы `photographer`, `guests`, `mine`, `uploads`, `selection`, `pending`; 404 на прочее или без прав; `limit` до 200. `guest=<uuid>` только для пары в `guests` и `pending` (иначе не учитывается, кривой id: 404). Своё помечено `m: 1` |
| GET `.../guests` | Couple | - | `GuestFilterItem[]`: гости с видимыми фото и их число; скрытые и на модерации не считаются |
| POST `.../items` | Album | `{ ids }` без схемы, до 2000 | избранное; своё помечено `m: 1` |
| GET `.../photos/:id` | Album | - | 404; `authorAnimal`, у комментариев `animal` |
| GET `.../photos/:id/download` | Album | - | 302 на presigned URL; 403 `download_off` |
| DELETE `.../photos/:id` | Guest | - | только своё; 404 |
| PUT `.../photos/:id/reaction` | Guest | `reactionInput` | 120/мин на гостя |
| POST `.../photos/:id/comments` | Guest | `commentInput` | 403 `comments_off`, 400 `rude`, `name_required`; 20/мин на гостя, 200/мин на IP и альбом |
| DELETE `.../comments/:id` | Guest | - | своё (404) или любое для пары |
| POST `.../reports` | Guest | `reportInput` | 404; 20/час на гостя |
| POST `.../subscribe` | Album | `subscribeInput` | 200/час на IP и альбом |
| POST `.../leads` | Album | `leadInput` | 5/час на гостя или IP |
| PUT `.../selection/:id` | Couple | `selectInput` | 409 `selection_sent`, `selection_full` |
| POST `.../selection/send` | Couple | - | 400 `selection_empty` |
| POST `.../moderate` | Couple | `moderateInput` | |

## Поиск по лицу (`faces/faces.controller.ts`)

Все методы требуют сессии Guest. Для search и hide отправляйте байты селфи до 8 МБ и заголовки `x-biometric-consent: yes`, `x-biometric-version: 2` и `x-biometric-locale` (uk, pl или en). Версию задаёт `FACE_CONSENT_VERSION`. Неизвестная версия или язык дают 400 `faces_consent`. Для открытой ранее страницы без версии записывается версия 1, без языка используется язык альбома.

После проверок API сохраняет согласие на SEARCH или HIDE до обработки селфи. При ошибке записи обработка не начинается. Удаление результатов и выключение поиска сохраняют журнал согласий до удаления альбома. При общей паузе или запрете для страны оба метода возвращают 403 `faces_off`.

| Метод и путь | Ошибки, лимит |
| --- | --- |
| POST `/api/g/:token/faces/search` | 403 `faces_off`, 400 `faces_consent`, `unsupported_file`, `no_face`, `many_faces`, 409 `face_hidden`, 503 `faces_busy`; 10/час на гостя, 300/час на IP и альбом |
| POST `/api/g/:token/faces/hide` | Те же ошибки без `face_hidden`, лимиты общие с search. Скрывает совпавшие фото, удаляет шаблоны человека с этих фото и добавляет в стоп-лист каждый новый шаблон селфи. Точные повторы не дублируются |
| DELETE `/api/g/:token/faces/matches/:id` | «это не я»: фото уходит из результатов гостя и не вернётся при новом поиске |
| DELETE `/api/g/:token/faces` | удаляет результаты поиска гостя и его отметки «это не я» |

## Архивы (`media/exports.ts`)

Гость получает только видимые снимки. Если обработка лиц недоступна или поиск в альбоме выключен, раздел `mine` пуст, а запрос архива `MINE` возвращает 400 `nothing_to_download` для гостя с сессией. В архив студии входят все готовые снимки вне карантина, включая скрытые и ожидающие публикации. Скрытие по лицу отзывает только гостевые архивы с этим снимком.

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| POST `/api/g/:token/exports` | Album | `exportInput` | 403 `download_off`, `forbidden`; 400 `nothing_to_download`; 6/час на гостя или IP |
| POST `/api/studio/albums/:albumId/exports` | Studio | `exportInput` | 400 `nothing_to_download`; 20/час |
| GET `/api/exports/:token` | нет (секрет в ссылке, PIN не спрашивается) | - | 404 |

## Публичные (`guest/public.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки, лимит |
| --- | --- | --- | --- |
| GET `/api/plans` | нет | - | |
| GET `/api/plans/event` | нет | - | `{ offer }`, `null` без товара |
| GET `/api/live/:token?mode=` | нет (`liveToken`) | - | 404; до 400 фото; `qr`: `null` для обычного кода, иначе `{ style, logo }`, где `logo` только публичный адрес логотипа студии при `centre: logo`, а без логотипа `centre` уже `initials` |
| POST `/api/unsubscribe/:token` | нет | - | удаляет активную запись с адресом. Повторный вызов успешен, без проверки Origin |
| POST `/api/legal/notice` | нет | `noticeInput` | 10/час на IP |
| GET `/api/internal/domain?domain=` | только изнутри (Caddy) | - | 404, если домен неизвестен или тариф без своего домена |

## Биллинг (`billing/billing.controller.ts`)

| Метод и путь | Guard | Тело | Ошибки |
| --- | --- | --- | --- |
| POST `/api/webhooks/billing` | подпись `creem-signature` | событие Creem | 400 `invalid_input`, 401 `bad_signature`, 500 (неизвестный статус или товар) |
| POST `/api/studio/billing/checkout` | Studio | `checkoutInput` | 404, 400 `invalid_input` (год выключен), 409 `same_plan`, `plan_too_small`, `deletion_pending`, 503 `billing_unavailable` |
| POST `/api/studio/albums/:albumId/pass` | Studio | - | 404, 409 `deletion_pending`, 503 `billing_unavailable`; возвращает адрес оплаты |
| POST `/api/studio/billing/cancel` | Studio | - | 400 `no_subscription` |
| POST `/api/studio/billing/portal` | Studio | - | 400 `no_subscription` |
| POST `/api/fake-billing/pay` | нет | `{ id }` без схемы | 404, если драйвер не `fake` |
| POST `/api/fake-billing/simulate` | Studio | `{ event }`: `past_due`, `paid`, `unpaid`, `canceled` | 404, 400 `invalid_input` |

## Вне NestJS

Воркер отвечает на любой путь порта `WORKER_PORT` (`ok` или 503). Сервис лиц: `GET /health`, `POST /detect?crops=0|1` с `Authorization: Bearer FACES_TOKEN` (401, 413, 422).

## Плагин Lightroom (`studio/lightroom.controller.ts`)

Ключи, доступ по сессии фотографа:

| Метод и путь | Ответ |
| --- | --- |
| GET `/api/studio/lightroom` | `[{ id, createdAt, usedAt }]` |
| POST `/api/studio/lightroom` | `{ key }`, один раз; 409 `key_limit` |
| DELETE `/api/studio/lightroom/:id` | 404 |
| GET `/api/studio/lightroom/plugin.zip` | архив с адресом сайта и языком |

Плагин, доступ по `Authorization: Bearer lr_…`; без ключа 401 `key_unknown`, чужой или удалённый альбом 404 `album_gone`:

| Метод и путь | Тело, ответ |
| --- | --- |
| GET `/api/lightroom` | `{ studio, albums: [{ id, title, date }] }` |
| POST `/api/lightroom/albums/:albumId/photos?name=&replace=` | multipart `file`, JPEG до 100 МБ; `{ id, url }`; 400 `invalid_input` (нет файла или параметров), `unsupported_type` (не JPEG); 402 `read_only`; 409 `quota_exceeded`, `pass_full`, `photo_busy`, `photo_archived`, `duplicate_photo`, `blocked` |
| POST `/api/lightroom/albums/:albumId/photos/delete` | `{ ids }`; только фото фотографа |
| GET `/api/lightroom/albums/:albumId/selection` | `{ title, sent, items: [{ id, name, note, takenAt }] }` |
