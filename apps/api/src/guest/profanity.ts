/** Stems, matched after normalising look-alike characters and repeats. Owner-editable. */
const stems = {
  slavic: ['хуй', 'хуе', 'хуё', 'хуя', 'пизд', 'пізд', 'ебат', 'ебан', 'єбан', 'їбан', 'ебал', 'єбат', 'бляд', 'блят', 'мудак', 'мудил', 'підар', 'пидор', 'пидар', 'гандон', 'курва', 'залуп', 'шлюх'],
  polish: ['kurw', 'chuj', 'huj', 'pierdol', 'jeban', 'jebac', 'spierd', 'skurw', 'cipa', 'pizd', 'dziwka'],
  english: ['fuck', 'cunt', 'motherf', 'nigger', 'faggot', 'whore'],
}
const latinToCyr: Record<string, string> = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', y: 'у', x: 'х', k: 'к', m: 'м', t: 'т', b: 'б', i: 'і', 0: 'о', 3: 'з', 6: 'б', '@': 'а' }
const fold = (s: string) => s.replace(/(.)\1+/gu, '$1')
const words = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[*_.\-]/g, '').split(/[^\p{L}\p{N}@]+/u).filter(Boolean)

export function isProfane(text: string): boolean {
  return words(text).some((w) => {
    const cyr = fold([...w].map((c) => latinToCyr[c] ?? c).join('')), lat = fold(w.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/0/g, 'o').replace(/1/g, 'i'))
    // Prefixes such as "за-", "по-", "wy-" are common, so a stem may start up to three letters in.
    const at = (h: string, n: string) => { const i = h.indexOf(fold(n)); return i >= 0 && i <= 3 }
    return stems.slavic.some((s) => at(cyr, s)) && !/^(страхуй|стріхуй|підстрахуй|застрахуй|психу)/.test(w) && !/рахуй|стріхуй/.test(w) ? true : [...stems.polish, ...stems.english].some((s) => at(lat, s))
  })
}
