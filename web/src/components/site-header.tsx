'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { site } from '@/lib/site';

import { Phone } from './icons';
import { LogoMark } from './logo';
import styles from './site-chrome.module.css';

const links = [
  { href: '/features', label: 'Features' },
  { href: '/support', label: 'Support' },
] as const;

export function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className={styles.header}>
      <div className={`wrap ${styles.headerInner}`}>
        <Link href="/" className={styles.brand} aria-label="FlatMate home">
          <LogoMark size={34} />
          <span className={styles.brandName}>FlatMate</span>
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={styles.navLink}
              aria-current={pathname === link.href ? 'page' : undefined}
            >
              {link.label}
            </Link>
          ))}
          <a href={site.sourceUrl} className={`${styles.navLink} ${styles.navGithub}`}>
            Source
          </a>
        </nav>
        <Link href="/#get-the-app" className={styles.getApp}>
          <Phone size={18} />
          Coming soon
        </Link>
      </div>
    </header>
  );
}
