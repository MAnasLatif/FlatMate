import { site } from '@/lib/site';

import styles from './store-signs.module.css';

const stores = [
  { id: 'google-play', name: 'Google Play', platform: 'Android', url: site.stores.googlePlay },
  { id: 'app-store', name: 'App Store', platform: 'iPhone', url: site.stores.appStore },
] as const;

/**
 * The store actions, drawn as platform signs. Until a store URL exists the
 * sign says "coming soon" and is not a link, so nobody lands on a dead page.
 */
export function StoreSigns({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <ul
      className={`${styles.signs} ${size === 'lg' ? styles.large : ''}`}
      aria-label="Download FlatMate"
    >
      {stores.map((store) => (
        <li key={store.id}>
          {store.url ? (
            <a href={store.url} className={styles.sign}>
              <span className={styles.platform}>{store.platform}</span>
              <span className={styles.store}>Get it on {store.name}</span>
            </a>
          ) : (
            <span className={`${styles.sign} ${styles.soon}`}>
              <span className={styles.platform}>Coming soon to</span>
              <span className={styles.store}>{store.name}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
