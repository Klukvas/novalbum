// Shared synthetic content. UI language: uk (product ships uk/pl/en). All people and brands are fictional.
export const brand = { product: 'QR Album', studio: 'Ольга Верес', kind: 'весільна фотографія' }
export const ev = { a: 'Соломія', b: 'Данило', date: '14 вересня 2026', short: '14.09.2026' }
export const L = 1216/832, P = 832/1216
const L_ = new Set('cover dance dance-bw kiss rings table arch manor shoes glasses guests-walk toast confetti friends-men hands car field sparklers found-1 found-4 found-6'.split(' '))
export const ratio = n => L_.has(n) ? L : P
export const pro = 'couple-wall kiss veil manor back-dress dress arch confetti hands groom table bouquet car stairs dance-bw cake rings friends candles field shoes guests-walk table-detail dance musician'.split(' ')
export const guest = 'flash-party toast phone-table glasses phone-couple sparklers found-1 friends-men found-3'.split(' ')
export const found = 'found-2 found-1 found-3 found-4 found-6 found-5 found-7'.split(' ')
export const albums = [
  ['cover', 'Соломія і Данило', '14.09.2026', '1 284', '312', '19,8 ГБ', 'Повна зйомка', '2 418'],
  ['dance-bw', 'Ірина й Максим', '05.09.2026', '968', '204', '14,1 ГБ', 'Повна зйомка', '1 906'],
  ['stairs', 'Катерина і Юрій', '29.08.2026', '28', '431', '6,3 ГБ', 'Перші кадри', '3 072'],
  ['manor', 'Злата і Остап', '22.08.2026', '1 112', '187', '17,5 ГБ', 'Повна зйомка', '1 344'],
  ['table', 'Ювілей родини Гнатюк', '16.08.2026', '540', '96', '8,2 ГБ', 'Повна зйомка', '611'],
  ['arch', 'Марія і Тарас', '03.10.2026', '0', '0', '0 ГБ', 'До події', '42'],
]
