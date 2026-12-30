# DRAFT: Privacy policy

> **DRAFT.** Not legal advice. Do not publish or connect to the site before a lawyer has reviewed it and the owner has confirmed it.

Version 0.2. Effective: {date}.

**Who we are.** {entity}, {address}, {contact}. For account data we are the controller. For album content the photographer is the controller and we are the processor.

| Data | Purpose | Basis | Kept |
|---|---|---|---|
| Photographer account: name, e-mail, country, password hash | providing the service | contract | until the account is deleted + 30 days |
| Album photos and videos | gallery | contract with the photographer, who determines the basis towards people pictured | until the album is deleted |
| Guest: random identifier in a cookie, a name (a ready-made one such as “Cheerful otter” by default, or their own; their own is required when the photographer turns ready-made names off), the animal shown as the avatar | signing comments and photos, deleting own ones, for the couple: showing one guest’s photos | legitimate interest | until the album is deleted |
| Voice wish | passing to the couple | legitimate interest | until the guest or the couple deletes it, or the album is deleted |
| Guest e-mail | "photos are ready" message | consent | until unsubscribing or album deletion |
| IP address | abuse protection | legitimate interest | in counters up to 1 hour; for counting visitors only a hash, 90 days, not kept in logs |
| Visit of a public page: its address (of its parameters only the `utm_*` campaign tags), the site you came from (its domain only), time, and from the connection the IP address and browser string (User-Agent) | counting visits with Metrilark | legitimate interest | single records up to 13 months, totals up to 25 months; the IP address and the full browser string are not stored |
| Faces: crops and templates | face search | explicit consent | until the search is turned off or the album is deleted |
| Selfie | one search | explicit consent | deleted immediately |
| Shoot enquiry | passing to the photographer | consent | until the photographer deletes it |

**Who receives data.** netcup GmbH (servers; Germany, Austria or the Netherlands), Cloudflare (photos and videos, backups, form protection; storage in the EU jurisdiction, delivery worldwide), Brevo (e-mail; France, EU), Creem (payments, Merchant of Record), Sentry (technical errors), Metrilark (visit counting on public pages). We do not sell data. Transfers outside the EEA: standard contractual clauses.

**Cookies and similar storage.** Only what the site needs to work. There are no advertising or analytics cookies, so no consent is needed; the site shows a short notice once.

| Name | Where | Purpose | Kept |
|---|---|---|---|
| `sid` | cookie | photographer session | 60 days |
| `g_<token>` | cookie | guest identifier in one album | 365 days |
| `p_<token>` | cookie | confirms the album PIN was entered | 90 days |
| `locale`, `theme` | cookie | chosen language and theme | 1 year |
| `fav:*`, `searched:*`, `subscribed:*` | browser storage (localStorage) | in an album: favourites, face search was used, "photos are ready" subscription | until cleared in the browser |
| `moved:*`, `card` | browser storage (localStorage) | in the studio: an import report was closed, the last card design | until cleared in the browser |
| `cookie-note`, `cookie-note-visits` | browser storage (localStorage) | this notice was closed (the second key: its version that mentions visit counting) | until cleared in the browser |
| `album-uploads`, `studio-uploads` | browser database (IndexedDB) | unfinished uploads of guests and of the photographer, so a closed tab can carry on | until the upload ends or is cleared |

**Visit counting.** On public pages of the site (home page, blog, articles, legal texts) we count visits with Metrilark. For each counted page Metrilark receives its address, the domain of the site you came from, the time, and from the connection your IP address and browser string (User-Agent). It does not store the IP address, the full browser string or the full address of the previous site. It stores the browser and system name with the main version, the device type and a daily hash of the IP address and browser string. The hash uses a random key that is destroyed at the latest about an hour after the day ends. Metrilark also receives how long the page stayed open: the milliseconds until you hide or close the tab or open the next counted page, including time on uncounted pages of the site opened from it. Counting sets no cookie, uses no browser storage, does not determine location and assigns no user identifier. It does not run in albums, the slideshow for the screen, the studio, sign-in and registration, or on photographers' own domains, and it does not run at all when the browser sends Do Not Track or Global Privacy Control.

**Form protection.** When it is enabled, a guest's first action in an album loads Cloudflare Turnstile from challenges.cloudflare.com to tell people from bots. Cloudflare receives the technical data of the browser needed for this check. Pages that need no check do not load it.

**Location and camera serial numbers** are removed from guest photos on upload. Previews carry no metadata.

**Illegal content.** Use "Report illegal content" at the bottom of the site. Previews are checked by an automated tool that detects child sexual abuse material.

**Your rights.** Access, rectification, erasure, portability, restriction, objection, withdrawal of consent, complaint. Write to {contact}; we answer within 30 days. Guests can delete their own photos and comments from the same device.

**Children.** The service is not aimed at children. Face search is not available under 16.
