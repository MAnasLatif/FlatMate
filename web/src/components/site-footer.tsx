import Link from 'next/link';

import { site } from '@/lib/site';

import { LogoMark } from './logo';
import styles from './site-chrome.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.terminus} aria-hidden="true" />
      <div className={`wrap ${styles.footerGrid}`}>
        <div className={styles.footerBrand}>
          <Link href="/" className={styles.brand} aria-label="FlatMate home">
            <LogoMark size={34} />
            FlatMate
          </Link>
          <p>
            The open-source app for people who share a flat. FlatMate keeps the record of who owes
            whom. It never holds, moves or verifies money.
          </p>
        </div>
        <nav className={styles.footerCol} aria-labelledby="footer-product">
          <h2 id="footer-product">Product</h2>
          <ul>
            <li>
              <Link href="/features">Features</Link>
            </li>
            <li>
              <Link href="/#get-the-app">Download (coming soon)</Link>
            </li>
            <li>
              <a href={site.sourceUrl}>Source code</a>
            </li>
          </ul>
        </nav>
        <nav className={styles.footerCol} aria-labelledby="footer-help">
          <h2 id="footer-help">Help</h2>
          <ul>
            <li>
              <Link href="/support">Support</Link>
            </li>
            <li>
              <Link href="/delete-account">Delete your account</Link>
            </li>
            <li>
              <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
            </li>
          </ul>
        </nav>
        <nav className={styles.footerCol} aria-labelledby="footer-legal">
          <h2 id="footer-legal">Legal</h2>
          <ul>
            <li>
              <Link href="/privacy">Privacy policy</Link>
            </li>
            <li>
              <Link href="/terms">Terms of use</Link>
            </li>
            <li>
              <a href={`${site.sourceUrl}/blob/main/LICENSE`}>MIT licence</a>
            </li>
          </ul>
        </nav>
      </div>
      <div className={`wrap ${styles.footerBase}`}>
        <p>© 2026 {site.publisher}. FlatMate is open source under the MIT licence.</p>
        <p>Made for people who share a flat.</p>
      </div>
    </footer>
  );
}
