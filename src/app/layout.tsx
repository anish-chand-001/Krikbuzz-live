import type { Metadata } from 'next';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { SessionProvider } from '@/components/auth/SessionProvider';
import { Navbar } from '@/components/layout/Navbar';
import { MobileNav } from '@/components/layout/MobileNav';
import { Footer } from '@/components/layout/Footer';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Krikbuzz Live — Live Cricket Match Centre',
    template: '%s | Krikbuzz Live',
  },
  description:
    'Follow live cricket scores, over-by-over timelines, ball-by-ball updates, and match schedules in one fast, reliable match centre.',
};

// Synchronous pre-paint theme initialization prevents flash of wrong theme (FOUC).
const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('krikbuzz-theme');var p=(s==='light'||s==='dark'||s==='system')?s:'system';var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.setAttribute('data-theme',d?'dark':'light');r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;500;600;700&family=Noto+Sans+Devanagari:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="flex min-h-screen flex-col bg-kb-bg font-sans text-kb-fg antialiased">
        <ThemeProvider>
          <SessionProvider>
            <a
              href="#main-content"
              className="sr-only z-50 rounded-md bg-kb-primary px-4 py-2 text-sm font-semibold text-kb-on-primary focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
            >
              Skip to main content
            </a>
            <Navbar />
            <main id="main-content" className="min-w-0 flex-1">
              {children}
            </main>
            <Footer />
            <MobileNav />
          </SessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
