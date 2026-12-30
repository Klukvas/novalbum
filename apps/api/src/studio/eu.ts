import { facesAllowed } from '@app/shared'
import { env } from '../core/env'

export const canProcessFaces = (country: string) => facesAllowed(country, env.FACES_ENABLED, env.FACES_EU_ENABLED)
