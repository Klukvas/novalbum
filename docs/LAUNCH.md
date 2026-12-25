# Запуск

План для владельца: что сделать руками, в каком порядке и как понять, что шаг готов. **Шаги 1–5 выполнены 23–24.12.2026**, сайт работает (закрытый запуск); дальше шаги 6–8. Текущее состояние: [STATUS.md](STATUS.md). Цены и правила сервисов проверены 23.12.2026.

Ключи не присылайте в чат и никуда не вставляйте. Их кладёт в GitHub (environment `production`) скрипт `scripts/github-env.sh` с вашего компьютера: он спрашивает значение скрыто и передаёт его в `gh`, не показывая.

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
| [Сервер netcup VPS 1000 G12.5](https://www.netcup.com/en/server/vps), 4 vCPU, 8 ГБ, 128 ГБ | €17,24 с НДС 23 %, помесячно, «No preference Europe» |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | первые 10 ГБ бесплатно, дальше около $2 за 100 ГБ |
| [Brevo](https://www.brevo.com/pricing/) | $0 до [300 писем в день](https://www.brevo.com/features/email-api/), внизу письма [значок «Sent with Brevo»](https://help.brevo.com/hc/en-us/articles/208580669). Перед первой большой свадьбой нужен платный тариф: гостям уходят письма «фото готовы» |
| Creem | [3,9 % и 40 центов](https://www.creem.io/pricing) с платежа. Вывод: 7 € или 1 %, [что больше](https://docs.creem.io/merchant-of-record/finance/payouts) |

Итого около €18 в месяц до первых клиентов, плюс домен и юрист.

**Когда менять.** Сервер: если фото большой съёмки ждут обработки дольше часа или память занята больше чем на 80 %. Больший сервер: копия базы, восстановление на новом, смена записи A. Оригиналы: около 350 ГБ они станут дешевле в [Hetzner Object Storage](https://www.hetzner.com/storage/object-storage/) (€6,49 за 1 ТБ). Копии базы: до первых платящих клиентов перенесите к другому провайдеру, сейчас они в одном аккаунте с фото.

## Шаги

Шаги 1–5 можно пройти за день. Юрист (шаг 7) идёт параллельно, начинайте с него сразу.

### 1. Домен и Cloudflare

1. Домен `novalbum.com` куплен 23.12.2026, оплачен до 23.12.2027, автопродление включено, зона в Cloudflare активна. Бакет для превью создавайте [в этом же аккаунте](https://developers.cloudflare.com/r2/buckets/public-buckets/).
2. Ящики `support@novalbum.com` и `abuse@novalbum.com` созданы 23.12.2026 через Cloudflare Email Routing: письма пересылаются на почту владельца. Это только приём. Creem требует, чтобы адрес поддержки совпадал с указанным на сайте.
3. Бакеты `media`, `originals`, `archive`, `backups` созданы 23.12.2026 в юрисдикции ЕС. Открыт только `media`. CORS и удаление брошенных загрузок настроены.
4. Адрес `media.novalbum.com` подключён к бакету и проверен: файл открывается и попадает в кэш, после удаления и очистки по папке отвечает 404.
5. R2 → Manage API tokens, два ключа Object Read & Write. Первый для `originals`, `archive`, `media`: запишите его и в `S3_*`, и в `MEDIA_S3_*`. Второй только для `backups`: в `BACKUP_S3_*`. Адрес S3: `https://cfc83acb08e9aa21e14254075a014f9c.eu.r2.cloudflarestorage.com`.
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

### 2. Сервер netcup

**Готово 23.12.2026:** `152.53.253.52`, Нюрнберг, Ubuntu 24.04, `infra/server-init.sh` выполнен, вход для GitHub и записи DNS готовы.

1. Закажите VPS 1000 G12.5, срок 1 месяц, «No preference Europe», без автобэкапа. После первого заказа netcup [просит подтвердить личность](https://netcup.com/en/helpcenter/documentation/general/identity-verification), на это 14 дней.
2. Сервер приходит [с Debian](https://netcup.com/en/helpcenter/documentation/server/accessing-server). Поставьте Ubuntu: Server Control Panel → [Media → Images → Official Images](https://netcup.com/en/helpcenter/documentation/server/media) → Ubuntu 24.04 → Minimal → Install. В конце панель покажет новый пароль root.
3. На своём компьютере положите на сервер свой ключ. Если ключа ещё нет, сначала `ssh-keygen -t ed25519`.

```bash
ssh-copy-id root@<адрес сервера>
```

4. Настройте сервер: скрипт ставит Docker, закрывает лишние порты и вход по паролю. Без ключа из шага 3 он остановится, чтобы не закрыть вход вам.

```bash
curl -fsSL https://raw.githubusercontent.com/Klukvas/novalbum/main/infra/server-init.sh | ssh root@<адрес сервера> bash -s
```

5. DNS в Cloudflare: записи A `novalbum.com` и `www` на адрес сервера, у обеих **облачко серое (DNS only)**. `www` сам переводит на основной адрес.

netcup по умолчанию блокирует отправку почты по SMTP. Нам это не мешает: письма уходят через API Brevo.

**Готово, когда** скрипт напечатал `server is ready`.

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

Код видят все, секреты нет: чужие предложения изменений запускают только проверки, без ключей. Если закроете репозиторий, на бесплатном тарифе [environment-секреты перестанут работать](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments), а там лежат все ключи сайта: без них не пройдут ни выкатка, ни откат. Перед этим перенесите все секреты и переменные environment в Settings → Secrets and variables → Actions. `DEPLOY_SSH_KEY` открывает весь сервер, поэтому доступ на запись в репозиторий давайте только тем, кому доверили бы сервер.

Настройки заполните на своём компьютере, в папке репозитория. Нужен `gh` (`brew install gh`), вход один раз:

```bash
gh auth login
```

```bash
scripts/github-env.sh
```

Скрипт сам создаст пароли и секреты, а ключи сервисов спросит по одному и не покажет на экране. Ключа ещё нет: нажмите Enter и запустите скрипт снова, когда появится. В конце он перечислит, чего ещё не хватает. Один ключ заменить: `scripts/github-env.sh ИМЯ`. Длинное значение из буфера: `pbpaste | scripts/github-env.sh ИМЯ`.

Ключи хранит GitHub и не показывает их даже вам. Файл `infra/.env.prod` на сервере каждая выкатка и откат пишут заново, руками его не правят. `POSTGRES_PASSWORD` и `BACKUP_PASSPHRASE` скрипт предложит скопировать в буфер: сохраните их в менеджере паролей, без `BACKUP_PASSPHRASE` копии базы не прочитать. Что откуда: [ENV.md](ENV.md#прод-откуда-берутся-значения).

Запустите Actions → CI → Run workflow. Первая выкатка остановится на товарах Creem: их создаёт скрипт ниже.

Дальше повторяйте «Roll out» (Re-run job). Выкатка скачает образы и сама проверит хранилища, почту, Creem и DNS. `FAIL` нужно исправить, `warn` прочитать. Проверку можно повторять на сервере:

```bash
scripts/preflight.sh
```

Товары в Creem создаёт скрипт, цены он берёт из `config/plans.ts`. Он запускается на сервере и напечатает строку `CREEM_PRODUCTS=…`. Скопируйте её и на своём компьютере выполните `pbpaste | scripts/github-env.sh CREEM_PRODUCTS`, затем Re-run «Roll out». Повторный запуск скрипта дублей не создаёт.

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

После правок и **вашего** решения: `scripts/github-env.sh LEGAL_PUBLISHED LEGAL_ADDRESS LEGAL_DATE` (значения `true`, адрес, дата), затем Actions → CI → последний запуск → Re-run job «Roll out». В адресе вместо `'` ставьте типографский апостроф ’. Страницы, ссылки внизу сайта и строка при регистрации появятся сами.

### 8. Открытие

1. Creem одобрил: выключите Test Mode, создайте боевой ключ и вебхук, замените их: `scripts/github-env.sh CREEM_API_KEY CREEM_WEBHOOK_SECRET CREEM_LIVE` (последнее значение `true`). Re-run «Roll out» остановится на товарах: на сервере `scripts/creem-products.sh --live`, новую строку `CREEM_PRODUCTS` через `pbpaste | scripts/github-env.sh CREEM_PRODUCTS`.
2. Тестовые подписки в базе боевым ключом не видны. Удалите тестовые аккаунты до переключения.
3. Actions → CI → последний запуск → Re-run job «Roll out». С боевым ключом он не пойдёт дальше, если условия не опубликованы или цена в Creem отличается от сайта.
4. Купите Start настоящей картой и верните себе деньги через Creem.
5. Поставьте uptime-проверку на `https://novalbum.com/api/health` и адрес для `BACKUP_PING_URL` (`scripts/github-env.sh BACKUP_PING_URL`).
6. Создайте демо-альбом из синтетических фото или из своих с согласием людей, его ключ запишите: `scripts/github-env.sh DEMO_ALBUM_TOKEN`, затем Re-run «Roll out».
   Ключ попадает в QR-код карточки в первом экране сайта, так что любой посетитель откроет этот альбом как гость. До записи ключа в настройках альбома выключите гостевые загрузки (`guestUploads`) и комментарии (`comments`) или включите премодерацию (`premoderate`), и оставьте в нём только синтетические фото. Иначе чужие фото и тексты появятся на витрине сервиса.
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
