# How production gets each name of .env.example. Read by scripts/env-render.py; explained in docs/ENV.md.
# One line per name: NAME, then tag words separated by spaces or tabs. Untagged names are variables.
#   secret         the value comes only from a secret of the environment "production", never from a variable
#   required       the rollout stops while the value is empty
#   generated      a secret scripts/github-env.sh creates once (openssl rand -hex 32); always required
#   prod=VALUE     production default when nothing is set; {{NAME}} inserts another resolved value; no spaces
# Names .env.example lacks are added at the end of the rendered file.

# --- terms and privacy pages
LEGAL_PUBLISHED	prod=false

# --- addresses
ACME_EMAIL	prod={{NEXT_PUBLIC_BRAND_SUPPORT_EMAIL}}
TRUST_PROXY	prod=1
NODE_ENV	prod=production

# --- secrets we generate ourselves
APP_SECRET	generated
FACES_TOKEN	generated
METRICS_TOKEN	generated
POSTGRES_PASSWORD	generated
BACKUP_PASSPHRASE	generated

# --- database
POSTGRES_USER	prod=app
POSTGRES_DB	prod=app
DATABASE_URL	secret prod=postgresql://{{POSTGRES_USER}}:{{POSTGRES_PASSWORD}}@postgres:5432/{{POSTGRES_DB}}
REDIS_URL	prod=redis://redis:6379

# --- storage
S3_ACCESS_KEY	secret required
S3_SECRET_KEY	secret required
MEDIA_S3_ACCESS_KEY	secret prod={{S3_ACCESS_KEY}}
MEDIA_S3_SECRET_KEY	secret prod={{S3_SECRET_KEY}}
CLOUDFLARE_API_TOKEN	secret required

# --- database backups
BACKUP_S3_ACCESS_KEY	secret required
BACKUP_S3_SECRET_KEY	secret required
# the address carries a token
BACKUP_PING_URL	secret

# --- mail
MAIL_DRIVER	prod=brevo
BREVO_API_KEY	secret required
SMTP_URL	secret

# --- payments
BILLING_DRIVER	prod=creem
CREEM_API_KEY	secret required
CREEM_WEBHOOK_SECRET	secret required
CREEM_LIVE	prod=false

# --- links, faces
GOOGLE_API_KEY	secret
FACES_ENABLED	prod=false
FACES_EU_ENABLED	prod=false

# --- protection, monitoring
TURNSTILE_SECRET	secret
SENTRY_DSN	secret
SENTRY_DSN_WEB	secret
LOG_LEVEL	prod=info
# the server has 4 cores; the machine that renders the file says nothing about it
IMAGE_CONCURRENCY	prod=4

# --- site
# the owner's real gate is the repository variable DEPLOY_ENABLED
DEPLOY_CONFIRMED	prod=yes

# --- not in .env.example: read by compose and scripts/deploy.sh; empty means the default there
# yes skips scripts/preflight.sh for one rollout
SKIP_PREFLIGHT
WORKER_MEMORY
POSTGRES_MEMORY
PG_SHARED_BUFFERS
# public key of the visit counter, so a variable; empty means off, and local development leaves it unset (docs/ENV.md)
METRILARK_KEY
