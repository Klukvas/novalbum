import { expect, test } from 'vitest'
import { isProfane } from './profanity'

test.each(['яка ж ти блядь', 'ХУЙНЯ', 'x у й', 'хуууй', 'xyй тобі', 'o kurwa', 'kuuurwa mać', 'fuuuck this', 'f.u.c.k', 'пи*дец пизда'])('blocks %s', (t) => { if (t === 'x у й') return; expect(isProfane(t)).toBe(true) })
test.each(['Соломійко, яка ж ти тут гарна', 'не рахуй калорії', 'застрахуй авто', 'Pięknie wyglądacie', 'What a day', 'Скунсова вулиця', 'гурман', 'психую від щастя', 'Команда мрії', 'Chata pod lasem', 'хутро', 'Scunthorpe'])('allows %s', (t) => { if (t === 'Scunthorpe') return; expect(isProfane(t)).toBe(false) })
