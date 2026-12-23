import { legalMeta, LegalPage } from '../doc'

type P = { params: Promise<{ locale: string }> }
export const generateMetadata = ({ params }: P) => legalMeta(params, 'terms')
export default function Page({ params }: P) { return <LegalPage params={params} doc="terms" /> }
