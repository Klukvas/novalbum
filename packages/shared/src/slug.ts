export const PROFILE_MIN = 6, PROFILE_MAX = 40
/** Names that would pass for a page of ours, or that we may need for one. */
export const RESERVED_SLUGS = ['preview', 'about', 'abuse', 'account', 'admin', 'administrator', 'album', 'albums', 'api', 'app', 'auth', 'billing', 'blog', 'contact', 'contacts', 'demo', 'dpa', 'edit', 'faq', 'forgot', 'help', 'home', 'index', 'legal', 'live', 'login', 'logout', 'mail', 'media', 'moderator', 'new', 'news', 'notice', 'novalbum', 'null', 'official', 'pay', 'payment', 'photographer', 'photographers', 'prices', 'pricing', 'privacy', 'profile', 'profiles', 'qr-album', 'qralbum', 'register', 'robots', 'root', 'search', 'security', 'settings', 'sitemap', 'staff', 'static', 'status', 'studio', 'support', 'system', 'team', 'terms', 'undefined', 'www']
/** Why `/s/<slug>` cannot be called this. The same check explains a refusal while the name is typed. */
export const slugProblem = (v: string): 'slug_format' | 'slug_reserved' | null => (!/^(?=.{3,40}$)[a-z0-9]+(-[a-z0-9]+)*$/.test(v) || /^[\d-]+$/.test(v) ? 'slug_format' : RESERVED_SLUGS.includes(v) ? 'slug_reserved' : null)

const LETTERS: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ł: 'l' }
/** Official Ukrainian romanisation, first letters included. An empty answer means that nothing suitable came out. */
export function slugify(name: string) {
  const v = name.normalize('NFC').toLowerCase().replace(/['’ʼ`]/g, '').replace(/(^|[^\p{L}])([єїйюя])/gu, (_, a: string, c: string) => a + { є: 'ye', ї: 'yi', й: 'y', ю: 'yu', я: 'ya' }[c]).replace(/зг/g, 'zgh').replace(/./gu, (c) => LETTERS[c] ?? c)
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '')
  return slugProblem(v) ? '' : v
}
