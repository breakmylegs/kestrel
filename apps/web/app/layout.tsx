import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { headers } from 'next/headers';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

const NAME = process.env.APP_NAME ?? 'Kestrel';
export const metadata: Metadata = {
  title: { default: NAME, template: `%s · ${NAME}` },
  description: 'Recruiter sourcing CRM and screening workbench',
  icons: { icon: '/brand/favicon-64.png', apple: '/brand/apple-touch-icon-180.png' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#101828' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en-GB" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* Applies the saved theme before paint (no flash). Nonce-tagged for the strict CSP. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem('k-theme')||document.cookie.match(/k-theme=(\\w+)/)?.[1]||'system';if(['light','dark','celtic','system'].indexOf(t)<0)t='system';document.documentElement.dataset.theme=t==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t}catch(e){}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
