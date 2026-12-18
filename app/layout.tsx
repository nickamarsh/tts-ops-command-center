import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = { title:'TTS Ops Command Center', description:'Private TikTok Shop portfolio operations' };

export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
