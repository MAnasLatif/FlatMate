import type { ReactNode } from 'react';

import styles from './route.module.css';

/**
 * A section of a page drawn as a stop on one route: a line runs down the
 * page and every section heading is a station on it.
 */
export function RouteSection({
  id,
  title,
  children,
  tone = 'plain',
  terminus = false,
}: {
  id: string;
  title: ReactNode;
  children: ReactNode;
  /** 'sign' sets the section on a navy enamel panel. */
  tone?: 'plain' | 'sign';
  /** The last section ends the line with a terminus bar. */
  terminus?: boolean;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={`${styles.section} ${tone === 'sign' ? styles.sign : ''} ${terminus ? styles.terminus : ''}`}
    >
      <div className={`wrap ${styles.inner}`}>
        <h2 id={`${id}-title`} className={styles.title}>
          <span className={styles.station} aria-hidden="true" />
          {title}
        </h2>
        <div className={styles.body}>{children}</div>
      </div>
    </section>
  );
}
