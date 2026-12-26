import type { Metadata, Viewport } from 'next';
import { Inter, Oswald } from 'next/font/google';
import { headers } from 'next/headers';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const oswald = Oswald({ subsets: ['latin'], variable: '--font-display', display: 'swap', weight: ['600', '700'] });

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
    <html lang="en-GB" className={`${inter.variable} ${oswald.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the saved theme before paint (no flash). Nonce-tagged for the strict CSP. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem('k-theme-v2')||document.cookie.match(/k-theme2=(\\w+)/)?.[1]||'fightmilk';if(['fightmilk','light','dark','celtic','system'].indexOf(t)<0)t='fightmilk';document.documentElement.dataset.theme=t==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t;var d=localStorage.getItem('k-density');if(d==='compact')document.documentElement.dataset.density='compact'}catch(e){}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
