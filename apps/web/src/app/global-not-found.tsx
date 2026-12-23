import './base.css'
import { detectLocale } from '@/i18n'
import { Gone } from '@/ui/gone'
import { Shell } from '@/ui/shell'
export default async function NotFound() { return <Shell locale={await detectLocale()} ns={[]}><Gone /></Shell> }
