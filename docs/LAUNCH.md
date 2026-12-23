# Запуск

План для владельца: что сделать руками, в каком порядке и как понять, что шаг готов. Ничего из этого ещё не сделано. Цены и правила сервисов проверены 23.12.2026.

Ключи не присылайте в чат. Они нужны только в файле `infra/.env.prod` на сервере.

## Сначала решить

| Вопрос | Что предлагаю |
| --- | --- |
| Название и домен | **Novalbum, novalbum.com**, куплен. Реестры торговых марок не проверялись |
| Creem | у владельца своя договорённость, вопрос о выплатах закрыт |
| Возврат денег | в черновике условий: вся сумма в течение 14 дней после первой оплаты |
| Ответственность и сроки | в черновике: не больше оплаты за 12 месяцев; об изменениях за 30 дней, о закрытии за 90 |
| Где лежит код | [Klukvas/novalbum](https://github.com/Klukvas/novalbum), публичный, решено 23.12.2026. Он же проверяет, собирает и выкатывает |

## Сколько стоит в месяц

| Статья | Цена без НДС |
| --- | --- |
| [Сервер Hetzner CPX42](https://www.hetzner.com/cloud/regular-performance/), 8 vCPU и 16 ГБ | €59,49 в Хельсинки, €69,99 в Нюрнберге |
| [Hetzner Object Storage](https://www.hetzner.com/storage/object-storage/) | €6,49, внутри 1 ТБ; дальше €0,0087 за ТБ в час |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | по объёму, на старте почти ноль |
| [Brevo](https://www.brevo.com/pricing/) | $0 до [300 писем в день](https://www.brevo.com/features/email-api/), внизу письма [значок «Sent with Brevo»](https://help.brevo.com/hc/en-us/articles/208580669). Перед первой большой свадьбой нужен платный тариф: гостям уходят письма «фото готовы» |
| Creem | [3,9 % и 40 центов](https://www.creem.io/pricing) с платежа. Вывод: 7 € или 1 %, [что больше](https://docs.creem.io/merchant-of-record/finance/payouts) |

Итого около €70–80 в месяц до первых клиентов, плюс домен и юрист. Свободен ли CPX42, видно только в консоли Hetzner. Замена: CCX23 (4 выделенных ядра, 16 ГБ) за €73,49; фото будут обрабатываться медленнее.

## Шаги

Шаги 1–5 можно пройти за день. Юрист (шаг 7) идёт параллельно, начинайте с него сразу.

### 1. Домен и Cloudflare

1. Домен `novalbum.com` куплен 23.12.2026, оплачен до 23.12.2027, автопродление включено, зона в Cloudflare активна. Бакет для превью создавайте [в этом же аккаунте](https://developers.cloudflare.com/r2/buckets/public-buckets/).
2. Ящики `support@novalbum.com` и `abuse@novalbum.com` созданы 23.12.2026 через Cloudflare Email Routing: письма пересылаются на почту владельца. Это только приём. Creem требует, чтобы адрес поддержки совпадал с указанным на сайте.
3. Бакет `media` создан 23.12.2026 в юрисдикции ЕС, с CORS и удалением брошенных загрузок через 3 дня.
4. Адрес `media.novalbum.com` подключён к бакету и проверен: файл открывается и попадает в кэш, после удаления и очистки по папке отвечает 404.
5. R2 → Manage API tokens: ключ Object Read & Write только для этого бакета. Адрес S3 для ключа: `https://cfc83acb08e9aa21e14254075a014f9c.eu.r2.cloudflarestorage.com`.
6. My Profile → API Tokens: ключ с одним правом Zone → Cache Purge для этой зоны.
7. Turnstile → Add widget: `novalbum.com`, режим Invisible.
8. Caching → Configuration → [CSAM Scanning Tool](https://developers.cloudflare.com/cache/reference/csam-scanning/): включите и укажите почту. Политика приватности обещает эту проверку.
9. Правило кэша для `media.novalbum.com` и Tiered Cache включены 23.12.2026. Ошибки (4xx, 5xx) не кэшируются.

**Готово, когда** домен в Cloudflare активен, а `media.novalbum.com` в R2 имеет статус Active.

**Все записи DNS одним списком.** Значения появятся по ходу шагов.

| Тип | Имя | Значение | Облачко | Когда |
| --- | --- | --- | --- | --- |
| A | `novalbum.com` | адрес сервера | серое | шаг 2 |
| A | `www` | адрес сервера | серое | шаг 2 |
| CNAME | `media` | создаёт сам Cloudflare, когда домен привязан к бакету | оранжевое | этот шаг |
| MX, TXT | `novalbum.com` | Email Routing для `support@` и `abuse@` | — | **готово** |
| TXT или CNAME | код Brevo и DKIM | со страницы домена в Brevo | серое | шаг 3 |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:support@novalbum.com` | — | шаг 3 |

### 2. Hetzner

1. Object Storage: бакеты `originals` и `archive` в одной локации, `backups` в другой. Имена бакетов общие для всех клиентов, поэтому добавьте к ним название.
2. Ключ для копий создайте в отдельном проекте вместе с бакетом `backups`: ключ Hetzner открывает все бакеты своего проекта.
3. Сервер: Ubuntu 24.04, CPX42, та же страна, ваш SSH-ключ. В поле Cloud config вставьте [infra/server-init.sh](../infra/server-init.sh): он ставит Docker, закрывает лишние порты и вход по паролю.
4. Включите Backups сервера, если хотите ещё одну страховку (+20 % к цене).
5. DNS в Cloudflare: записи A `novalbum.com` и `www` на адрес сервера, у обеих **облачко серое (DNS only)**. `www` сам переводит на основной адрес.

**Готово, когда** `ssh root@адрес docker --version` отвечает, а в `/var/log/cloud-init-output.log` последняя строка `server is ready`.

### 3. Brevo

1. Settings → Senders, Domains & Dedicated IPs → Domains → Add a domain: `novalbum.com`, ручная настройка.
2. Перенесите в Cloudflare записи, которые покажет Brevo, без проксирования. Почтовые записи `MX` и `v=spf1`, которые уже есть, не трогайте: на них держится приём писем на `support@`.
3. DMARC: TXT `_dmarc`, значение `v=DMARC1; p=none; rua=mailto:support@novalbum.com`. Запись должна быть одна.
4. SMTP & API → API Keys: новый ключ, записать в `BREVO_API_KEY`.
5. Security → [Authorised IPs](https://developers.brevo.com/docs/ip-security): если блокировка чужих адресов включена, добавьте адрес сервера.
6. Settings → Transactional emails → Tracking: включите анонимный учёт. Полностью отключить отслеживание открытий и ссылок Brevo позволяет не на всех тарифах, поэтому юристу скажите об этом до публикации политики.

**Готово, когда** домен в Brevo имеет статус Authenticated.

### 4. Creem в тестовом режиме

1. Аккаунт, внизу слева Test Mode. Developers → API Keys: тестовый ключ начинается с `creem_test_`.
2. Developers → Webhooks: `https://novalbum.com/api/webhooks/billing`, все события. Секрет запишите в `CREEM_WEBHOOK_SECRET`.

### 5. Первый запуск, закрытый

Сервер создан с `infra/server-init.sh`, код в GitHub. Сначала дайте GitHub вход на сервер. На своём компьютере:

```bash
ssh-keygen -t ed25519 -N "" -C novalbum-deploy -f ~/.ssh/novalbum-deploy
```

```bash
ssh root@<адрес сервера> 'cat >> /home/deploy/.ssh/authorized_keys; chown deploy:deploy /home/deploy/.ssh/authorized_keys; chmod 600 /home/deploy/.ssh/authorized_keys' < ~/.ssh/novalbum-deploy.pub
```

```bash
ssh-keyscan -t ed25519 <адрес сервера>
```

В репозитории Settings → Environments → New environment: `production`. В нём Deployment branches → Selected branches → `main`, а затем:

| Что | Имя | Значение |
| --- | --- | --- |
| Secret | `DEPLOY_SSH_KEY` | содержимое `~/.ssh/novalbum-deploy`, целиком |
| Variable | `DEPLOY_HOST` | адрес сервера |
| Variable | `DEPLOY_HOST_KEY` | строка, которую напечатал `ssh-keyscan` |
| Variable | `APP_URL` | `https://novalbum.com` |

Отдельно, в Settings → Secrets and variables → Actions → Variables, включите выкатку: `DEPLOY_ENABLED` = `yes`.

Код видят все, секреты нет: чужие предложения изменений запускают только проверки, без ключей. Если закроете репозиторий, на бесплатном тарифе [environment-секреты перестанут работать](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments): перенесите `DEPLOY_SSH_KEY` и переменные в Settings → Secrets and variables → Actions. Этот ключ открывает весь сервер, поэтому доступ на запись в репозиторий давайте только тем, кому доверили бы сервер.

Запустите Actions → CI → Run workflow. Первая выкатка принесёт на сервер скрипты и остановится: настроек ещё нет. На сервере под пользователем `deploy`:

```bash
cd /opt/qr-album && cp .env.example infra/.env.prod && chmod 600 infra/.env.prod && nano infra/.env.prod
```

Что куда писать: [ENV.md](ENV.md). Пока `CREEM_LIVE=false`, `LEGAL_PUBLISHED=false`, `FACES_EU_ENABLED=false`, `DEPLOY_CONFIRMED=yes`. `BACKUP_PASSPHRASE` и копию всего файла храните ещё и в менеджере паролей: без фразы копии базы не прочитать. В GitHub этих ключей нет.

Повторите «Roll out» (Re-run job). Выкатка скачает образы и сама проверит хранилища, почту, Creem и DNS. `FAIL` нужно исправить, `warn` прочитать. Проверку можно повторять на сервере:

```bash
scripts/preflight.sh
```

Товары в Creem создаёт скрипт, цены он берёт из `config/plans.ts`. Он напечатает строку `CREEM_PRODUCTS=…`, перенесите её в `.env.prod`. Повторный запуск дублей не создаёт.

```bash
scripts/creem-products.sh
```

Когда внизу проверки `ready`, снова Re-run job, затем на сервере:

```bash
scripts/restore-check.sh
```

**Проверить руками, около часа:**

- [ ] Регистрация с Gmail и с украинской почты: письмо пришло, не в спам.
- [ ] Альбом, 50 настоящих фото, QR с iPhone и с Android. Safari на iPhone ещё не проверялся вообще.
- [ ] Гость добавил фото и видео с телефона по мобильной сети.
- [ ] Подписка Start тестовой картой `4111 1111 1111 1111`: тариф сменился. То же с «Одной подией» (в интерфейсе «Одна подія»).
- [ ] Отмена подписки и [отказ карты](https://docs.creem.io/getting-started/test-mode) `4507 9900 0000 0028`.
- [ ] Удалённое фото не открывается по старой ссылке.
- [ ] Карточка с QR распечатана и читается телефоном.
- [ ] Lightroom по списку из [LIGHTROOM.md](LIGHTROOM.md).
- [ ] `restore-check.sh` закончился без ошибок.

### 6. Creem: проверка магазина

Creem [проверяет сайт](https://docs.creem.io/merchant-of-record/account-reviews/account-reviews) за 1–2 рабочих дня. Отказ бывает окончательным, поэтому подавайте, когда готово всё:

- сайт открыт на своём домене, видны продукт и цены;
- **условия и политика приватности опубликованы** (шаг 7);
- адрес поддержки на сайте тот же, что в Business Details, и на письма отвечают;
- подписку можно отменить самому: это уже есть.

### 7. Юрист

Отдайте папку [legal/](../legal/README.md): условия, политика, договор об обработке данных, согласие на поиск по лицу, оценка рисков. На трёх языках. Спросите:

1. Подходят ли пункты «Повернення коштів», «Відповідальність» и право Украины для покупателей из ЕС?
2. Нужен ли нам представитель в ЕС (ст. 27 GDPR)?
3. Достаточно ли строки под кнопкой «Створити акаунт», чтобы условия и договор об обработке данных считались принятыми?
4. Можно ли включать поиск по лицу в ЕС, если отпечатки создаются до согласия каждого гостя? До ответа он выключен.
5. Можно ли включать его в Украине с нынешними текстами?
6. Как хранить данные о материалах с насилием над детьми, если их найдёт проверка, и кому сообщать?

После правок и **вашего** решения: `LEGAL_PUBLISHED=true`, `LEGAL_ADDRESS`, `LEGAL_DATE` и примените: `scripts/rollback.sh "$(cat infra/.current)"`. Страницы, ссылки внизу сайта и строка при регистрации появятся сами.

### 8. Открытие

1. Creem одобрил: выключите Test Mode, создайте боевой ключ и вебхук, замените в `.env.prod` `CREEM_API_KEY` и `CREEM_WEBHOOK_SECRET`, поставьте `CREEM_LIVE=true`. Затем `scripts/creem-products.sh --live` и новая строка `CREEM_PRODUCTS`.
2. Тестовые подписки в базе боевым ключом не видны. Удалите тестовые аккаунты до переключения.
3. Actions → CI → последний запуск → Re-run job «Roll out». С боевым ключом он не пойдёт дальше, если условия не опубликованы или цена в Creem отличается от сайта.
4. Купите Start настоящей картой и верните себе деньги через Creem.
5. Поставьте uptime-проверку на `https://novalbum.com/api/health` и адрес для `BACKUP_PING_URL`.
6. Создайте демо-альбом из синтетических фото или из своих с согласием людей, его ключ запишите в `DEMO_ALBUM_TOKEN`.
7. Подключите поиск: Google Search Console, Bing и `INDEXNOW_KEY`, полчаса по [SEO.md](SEO.md).
8. Первую неделю работайте с 3–5 знакомыми фотографами и раз в день смотрите журнал ошибок: команды в [RUNBOOK.md](RUNBOOK.md).

## Обновления

Изменение в ветке `main` проходит путь само: линт и типы, тесты, путь гостя и фотографа в браузере, сборка образов, репетиция с восстановлением копии и откатом, публикация в реестр GitHub, копия базы, выкатка, проверка сайта. Не прошло что-то одно: на сайте остаётся прежняя версия.

- **Вернуть прошлую версию:** Actions → Rollback → Run workflow.
- **Остановить выкатку:** переменная `DEPLOY_ENABLED` = `no`.
- **Старые образы** удаляются сами: на сервере остаются две версии, в реестре десять.
- **Лимиты:** для публичных репозиториев [проверки на обычных машинах GitHub бесплатны](https://docs.github.com/en/billing/concepts/product-billing/github-actions). У закрытого на бесплатном тарифе было бы $12 в месяц, это 2000 минут. Реестр образов [пока бесплатный](https://docs.github.com/en/billing/concepts/product-billing/github-packages).

## Что может подождать

Google Drive (`GOOGLE_API_KEY`), Sentry, цены в гривне и злотых, годовая оплата. Без них всё работает, перенос по ссылке на архив тоже.

До рекламы в Польше нужна вычитка носителем: `apps/web/messages/dictionary.tsv` и `legal/pl`.
