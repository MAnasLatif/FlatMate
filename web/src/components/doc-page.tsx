import type { ReactNode } from 'react';

import styles from './doc-page.module.css';

export type DocSection = { id: string; title: string; body: ReactNode };

/**
 * A reading page: the title, then the sections, with their names down a line
 * of stations on the left as the contents.
 */
export function DocPage({
  title,
  lead,
  updated,
  sections,
  children,
}: {
  title: string;
  lead?: ReactNode;
  /** An ISO date, shown as "Last updated". */
  updated?: string;
  sections: readonly DocSection[];
  children?: ReactNode;
}) {
  return (
    <div className={`wrap ${styles.page}`}>
      <header className={styles.head}>
        <h1 className={styles.title}>{title}</h1>
        {lead ? <div className={`lead ${styles.lead}`}>{lead}</div> : null}
        {updated ? (
          <p className={styles.updated}>
            Last updated{' '}
            <time dateTime={updated}>
              {new Date(`${updated}T00:00:00Z`).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              })}
            </time>
          </p>
        ) : null}
      </header>
      <div className={styles.layout}>
        <nav className={styles.toc} aria-label="On this page">
          <ol>
            {sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        <article className={styles.article}>
          {sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              aria-labelledby={`${section.id}-title`}
              className={styles.section}
            >
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.body}
            </section>
          ))}
          {children}
        </article>
      </div>
    </div>
  );
}
