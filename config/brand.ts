/** Product identity. The only place that names the product; every value can be overridden by env. */
const env = (key: string, fallback: string) => process.env[key] || fallback

export const brand = {
  name: env('NEXT_PUBLIC_BRAND_NAME', 'Novalbum'),
  domain: env('NEXT_PUBLIC_BRAND_DOMAIN', 'localhost:3000'),
  supportEmail: env('NEXT_PUBLIC_BRAND_SUPPORT_EMAIL', 'support@example.com'),
  abuseEmail: env('NEXT_PUBLIC_BRAND_ABUSE_EMAIL', 'abuse@example.com'),
  legalEntity: env('NEXT_PUBLIC_BRAND_LEGAL_ENTITY', 'Novalbum'),
} as const
