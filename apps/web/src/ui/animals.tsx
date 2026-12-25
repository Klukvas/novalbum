import { ANIMALS, type Animal } from '@app/shared/dist/constants'

/** An ellipse as a path, so it can sit in one evenodd path with the holes cut out of it. */
const oval = (cx: number, cy: number, rx: number, ry = rx) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`

/**
 * Hand-drawn in a 24x24 box and kept inside a circle of radius 11 around the centre, so they sit on the avatar disc.
 * One family: solid shapes, details cut out as negative space (eyes about 2 units, cuts at least 1.4 wide), round ends.
 * Each entry is a list of pieces painted in order. A piece is one evenodd path, so its holes only cut that piece:
 * later pieces must not cover an earlier piece's holes, and earlier pieces must not show through a later piece's.
 */
export const ANIMAL_SHAPES: Record<Animal, readonly string[]> = {
  otter: [
    oval(4.9, 10.6, 1.9),
    oval(19.1, 10.6, 1.9),
    oval(12, 13.4, 8, 6.6) +
      oval(8.9, 11.4, 1.05) +
      oval(15.1, 11.4, 1.05) +
      'M12 14.3C11.2 13.4 8.3 13.3 8.3 15.8C8.3 18 11 18.4 12 17.4C13 18.4 15.7 18 15.7 15.8C15.7 13.3 12.8 13.4 12 14.3Z' +
      oval(12, 15.4, 1.25, 0.85),
  ],
  hedgehog: [
    'M4.6 12.6L2.4 10.4L5.3 9.4L4.3 6.5L7.4 6.8L7.7 3.8L10.4 5.4L12 2.8L13.6 5.4L16.3 3.8L16.6 6.8L19.7 6.5L18.7 9.4L21.6 10.4L19.4 12.6C19.4 16 15 19.6 12 20.6C9 19.6 4.6 16 4.6 12.6Z' +
      'M5.4 13.4C7 10.2 9.4 9.2 12 9.2C14.6 9.2 17 10.2 18.6 13.4L17.4 13.9C15.9 11.2 14 10.6 12 10.6C10 10.6 8.1 11.2 6.6 13.9Z' +
      oval(9.3, 14.2, 1.05) +
      oval(14.7, 14.2, 1.05) +
      oval(12, 18.3, 1.2, 0.85),
  ],
  owl: [
    'M5.2 4.6L8.6 7.2C10.8 6.5 13.2 6.5 15.4 7.2L18.8 4.6C19.4 7 19.3 8.8 18.8 10.2C19.6 13.2 18.8 16.6 16.8 18.8C15.6 20.2 13.9 21 12 21C10.1 21 8.4 20.2 7.2 18.8C5.2 16.6 4.4 13.2 5.2 10.2C4.7 8.8 4.6 7 5.2 4.6Z' +
      oval(8.9, 11.2, 2.4) +
      oval(8.9, 11.2, 1.1) +
      oval(15.1, 11.2, 2.4) +
      oval(15.1, 11.2, 1.1) +
      'M11 13.8H13L12 15.6Z' +
      'M6.2 14.4C6.4 17 7.8 19 9.8 19.8C8.6 18.2 7.8 16.4 7.6 14.4Z' +
      'M17.8 14.4C17.6 17 16.2 19 14.2 19.8C15.4 18.2 16.2 16.4 16.4 14.4Z',
  ],
  fox: [
    'M4.4 4.2L9.2 8.2H14.8L19.6 4.2C20.2 6.8 20.2 9.4 19.8 11.8L21 13.4L13 20.4C12.4 20.9 11.6 20.9 11 20.4L3 13.4L4.2 11.8C3.8 9.4 3.8 6.8 4.4 4.2Z' +
      'M6.4 7.6L8 9L6.6 10.4Z' +
      'M17.6 7.6L16 9L17.4 10.4Z' +
      oval(9.1, 12.8, 1.05) +
      oval(14.9, 12.8, 1.05) +
      oval(12, 18.2, 1.2, 0.8),
  ],
  bear: [
    oval(6.1, 7, 2.8),
    oval(17.9, 7, 2.8),
    oval(12, 13.4, 8, 7) + oval(9, 11.8, 1.05) + oval(15, 11.8, 1.05) + oval(12, 16.1, 3.4, 2.6) + oval(12, 15.2, 1.3, 0.9),
  ],
  rabbit: [
    'M8.4 11C6.8 7.4 6.8 3 8.6 2.2C10.4 1.6 11.4 6.4 10.8 11Z',
    'M15.6 11C17.2 7.4 17.2 3 15.4 2.2C13.6 1.6 12.6 6.4 13.2 11Z',
    oval(12, 15, 6.6, 5.8) + oval(9.6, 14.2, 1.05) + oval(14.4, 14.2, 1.05) + 'M10.8 16.6H13.2L12 18Z',
  ],
  cat: [
    'M4.6 13.4L5.2 4.8C5.3 4.1 6 3.8 6.6 4.2L11 7.4H13L17.4 4.2C18 3.8 18.7 4.1 18.8 4.8L19.4 13.4C19.4 17.6 16.2 20.2 12 20.2C7.8 20.2 4.6 17.6 4.6 13.4Z' +
      oval(9, 13, 1.05, 1.45) +
      oval(15, 13, 1.05, 1.45) +
      'M10.9 15.8H13.1L12 17.1Z',
  ],
  panda: [
    oval(5.6, 6.6, 2.7),
    oval(18.4, 6.6, 2.7),
    oval(12, 13.5, 8.2, 7) +
      oval(12, 13.5, 6.7, 5.6) +
      'M7.31 15.53A2.6 1.8 -55 1 0 10.29 11.27A2.6 1.8 -55 1 0 7.31 15.53Z' +
      'M13.71 11.27A2.6 1.8 55 1 0 16.69 15.53A2.6 1.8 55 1 0 13.71 11.27Z' +
      oval(9.3, 12.9, 0.8) +
      oval(14.7, 12.9, 0.8) +
      oval(12, 16.6, 1.3, 0.9),
  ],
  penguin: [
    'M7.4 11.4C5.4 12.8 4.2 15.4 4.4 18.2C6 17.4 7.2 16 7.8 14.2Z',
    'M16.6 11.4C18.6 12.8 19.8 15.4 19.6 18.2C18 17.4 16.8 16 16.2 14.2Z',
    oval(9.6, 20.6, 2, 0.9) + oval(14.4, 20.6, 2, 0.9),
    'M12 2.8C15 2.8 16.6 5.4 16.4 8.4C18.4 10.4 18.9 14 18.4 17C17.9 19.8 15.4 21 12 21C8.6 21 6.1 19.8 5.6 17C5.1 14 5.6 10.4 7.6 8.4C7.4 5.4 9 2.8 12 2.8Z' +
      'M12 10.4C14.4 10.4 15.8 13.2 15.8 16C15.8 18.6 14 19.8 12 19.8C10 19.8 8.2 18.6 8.2 16C8.2 13.2 9.6 10.4 12 10.4Z' +
      oval(10.4, 6.8, 0.9) +
      oval(13.6, 6.8, 0.9) +
      'M11 8.4H13L12 9.8Z',
  ],
  squirrel: [
    'M15.6 19C19.6 18.6 21.4 15 20.8 11.4C20.4 8.8 21.6 7 20 5.6C18.4 4.4 16.4 5.4 16.8 7.4C17.2 9.4 18.6 10.8 18 13.6C17.6 15.4 16.6 16.6 15.2 17Z',
    'M5.6 9.4C5.2 7 5.4 4.8 6.2 3.6C7.6 4.6 9 6.4 9.4 8.4Z',
    'M16 9.4C16.4 7 16.2 4.8 15.4 3.6C14 4.6 12.6 6.4 12.2 8.4Z',
    oval(10.8, 13.6, 6.2, 5.8) + oval(8.4, 13, 1.05) + oval(13.2, 13, 1.05) + 'M9.8 15.8H11.8L10.8 17.1Z',
  ],
}

export const isAnimal = (value: unknown): value is Animal => typeof value === 'string' && (ANIMALS as readonly string[]).includes(value)

/** A silhouette at any size; it takes its colour from the text around it. Always beside a name, so hidden from screen readers. */
export function AnimalMark({ animal, size = 24 }: { animal: Animal; size?: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false" style={{ display: 'block' }}>
      {ANIMAL_SHAPES[animal].map((d, i) => (
        <path key={i} d={d} fillRule="evenodd" />
      ))}
    </svg>
  )
}
