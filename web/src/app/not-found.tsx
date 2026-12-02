import type { Metadata } from 'next';
import Link from 'next/link';

import styles from './not-found.module.css';

export const metadata: Metadata = {
  title: 'Page not found',
};

export default function NotFound() {
  return (
    <div className={`wrap ${styles.page}`}>
      <svg className={styles.line} viewBox="0 0 600 60" aria-hidden="true" focusable="false">
        <path d="M10 30H330" className={styles.track} />
        <path d="M330 16v28" className={styles.end} />
        <path d="M380 30H590" className={styles.missing} />
        <circle cx="170" cy="30" r="14" className={styles.station} />
      </svg>
      <h1 className={styles.title}>This stop isn’t on the map</h1>
      <p className="lead">
        The page may have moved, or the link was mistyped. These lines are still running:
      </p>
      <ul className={styles.links}>
        <li>
          <Link href="/">Home</Link>
        </li>
        <li>
          <Link href="/features">Features</Link>
        </li>
        <li>
          <Link href="/support">Support</Link>
        </li>
      </ul>
    </div>
  );
}
