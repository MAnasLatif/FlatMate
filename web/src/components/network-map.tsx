'use client';

import { useState } from 'react';

import {
  type Expense,
  expenses,
  formatAmount,
  type LineColor,
  memberName,
  members,
  positionOf,
} from '@/lib/flat';

import styles from './network-map.module.css';

const OBJECTION_DAYS = 7;

/** Desktop schematic. Lines run at 0 and 45 degrees, 20 units apart on the shared trunk. */
const desktopLines: Record<string, { d: string; start: [number, number]; end: [number, number] }> =
  {
    ayesha: { d: 'M60 90H120L260 230H790L870 150H960', start: [60, 90], end: [960, 150] },
    bilal: { d: 'M60 390H120L260 250H798L878 170H960', start: [60, 390], end: [960, 170] },
    chen: { d: 'M60 410H128L268 270H960', start: [60, 410], end: [960, 270] },
  };

/** Where each stop sits on the desktop map, and on which side its label goes. */
const desktopStops: Record<
  string,
  { x: number; top: number; bottom: number; label: 'above' | 'below' }
> = {
  cleaning: { x: 92, top: 378, bottom: 422, label: 'below' },
  rent: { x: 345, top: 218, bottom: 282, label: 'above' },
  internet: { x: 475, top: 218, bottom: 282, label: 'below' },
  electricity: { x: 605, top: 218, bottom: 282, label: 'above' },
  groceries: { x: 735, top: 218, bottom: 282, label: 'below' },
  'movie-night': { x: 925, top: 138, bottom: 182, label: 'above' },
};

/** Phone strip map: one row per stop, lines running down at these x positions. */
const stripX: Record<string, number> = { ayesha: 36, bilal: 56, chen: 76 };
const STRIP_ROW = 84;
const STRIP_TOP = 44;

function lineVar(line: LineColor) {
  return `var(--${line})`;
}

function stopDetail(expense: Expense) {
  return `${memberName(expense.paidBy)} paid ${formatAmount(expense.amountMinor)}`;
}

function StopRing({
  expense,
  x,
  y,
  width,
  height,
}: {
  expense: Expense;
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const elapsed =
    expense.status === 'provisional' && expense.daysLeft !== undefined
      ? (OBJECTION_DAYS - expense.daysLeft) / OBJECTION_DAYS
      : 1;
  const radius = Math.min(width, height) / 2;
  return (
    <g className={expense.status === 'provisional' ? styles.provisional : styles.final}>
      <rect x={x} y={y} width={width} height={height} rx={radius} className={styles.stopFill} />
      {expense.status === 'provisional' ? (
        <>
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            rx={radius}
            className={styles.stopTrack}
            pathLength={1}
          />
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            rx={radius}
            className={styles.stopProgress}
            pathLength={1}
            style={{ ['--elapsed' as string]: elapsed }}
          />
        </>
      ) : (
        <rect x={x} y={y} width={width} height={height} rx={radius} className={styles.stopRing} />
      )}
    </g>
  );
}

export function NetworkMap() {
  const [selected, setSelected] = useState<string | null>(null);
  const position = selected ? positionOf(selected, expenses) : null;

  const lineClass = (id: string) =>
    selected === null
      ? styles.line
      : selected === id
        ? `${styles.line} ${styles.lineActive}`
        : `${styles.line} ${styles.lineMuted}`;
  const stopClass = (expense: Expense) =>
    selected === null || expense.sharedBy.includes(selected)
      ? styles.stop
      : `${styles.stop} ${styles.stopMuted}`;

  return (
    <figure className={styles.figure} aria-labelledby="map-title">
      <div className={styles.mapHead}>
        <p id="map-title" className={styles.mapTitle}>
          An example flat, drawn as FlatMate keeps it
        </p>
        <div role="group" aria-label="Follow one flatmate" className={styles.legend}>
          {members.map((member) => (
            <button
              key={member.id}
              type="button"
              className={styles.legendButton}
              aria-pressed={selected === member.id}
              onClick={() => setSelected((current) => (current === member.id ? null : member.id))}
              style={{ ['--line-color' as string]: lineVar(member.line) }}
            >
              <span className={styles.swatch} aria-hidden="true" />
              {member.name}
            </button>
          ))}
        </div>
      </div>

      {/* Desktop and tablet: the full schematic. */}
      <svg className={styles.desktop} viewBox="0 64 1060 440" aria-hidden="true" focusable="false">
        {members.map((member) => {
          const line = desktopLines[member.id];
          return (
            <g
              key={member.id}
              className={lineClass(member.id)}
              style={{ ['--line-color' as string]: lineVar(member.line) }}
            >
              <path d={line.d} className={styles.track} />
              <path d={`M${line.start[0]} ${line.start[1] - 14}v28`} className={styles.endTick} />
              <path d={`M${line.end[0]} ${line.end[1] - 14}v28`} className={styles.endTick} />
              <text x={line.end[0] + 16} y={line.end[1] + 5} className={styles.lineName}>
                {member.name}
              </text>
            </g>
          );
        })}
        {expenses.map((expense) => {
          const stop = desktopStops[expense.id];
          // Above a stop, a provisional label has a third line, so it starts higher.
          const extra = expense.status === 'provisional' ? 18 : 0;
          const labelY = stop.label === 'above' ? stop.top - 30 - extra : stop.bottom + 30;
          return (
            <g key={expense.id} className={stopClass(expense)}>
              <StopRing
                expense={expense}
                x={stop.x - 11}
                y={stop.top}
                width={22}
                height={stop.bottom - stop.top}
              />
              <text x={stop.x} y={labelY} textAnchor="middle" className={styles.stopName}>
                {expense.title}
              </text>
              <text x={stop.x} y={labelY + 19} textAnchor="middle" className={styles.stopDetail}>
                {stopDetail(expense)}
              </text>
              {expense.status === 'provisional' ? (
                <text x={stop.x} y={labelY + 37} textAnchor="middle" className={styles.stopWindow}>
                  {expense.daysLeft} days left to object
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Phones: a strip map, one row per stop. */}
      <svg
        className={styles.strip}
        viewBox={`0 0 360 ${STRIP_TOP * 2 + STRIP_ROW * (expenses.length - 1)}`}
        aria-hidden="true"
        focusable="false"
      >
        {members.map((member) => {
          const rows = expenses
            .map((expense, index) => (expense.sharedBy.includes(member.id) ? index : -1))
            .filter((index) => index >= 0);
          const x = stripX[member.id];
          const y1 = STRIP_TOP + rows[0] * STRIP_ROW - 30;
          const y2 = STRIP_TOP + rows[rows.length - 1] * STRIP_ROW + 30;
          return (
            <g
              key={member.id}
              className={lineClass(member.id)}
              style={{ ['--line-color' as string]: lineVar(member.line) }}
            >
              <path d={`M${x} ${y1}V${y2}`} className={styles.track} />
              <path d={`M${x - 12} ${y1}h24M${x - 12} ${y2}h24`} className={styles.endTick} />
            </g>
          );
        })}
        {expenses.map((expense, index) => {
          const xs = expense.sharedBy.map((id) => stripX[id]);
          const left = Math.min(...xs) - 11;
          const right = Math.max(...xs) + 11;
          const y = STRIP_TOP + index * STRIP_ROW;
          return (
            <g key={expense.id} className={stopClass(expense)}>
              <StopRing expense={expense} x={left} y={y - 11} width={right - left} height={22} />
              <text x={112} y={y - 4} className={styles.stopName}>
                {expense.title}
              </text>
              <text x={112} y={y + 16} className={styles.stopDetail}>
                {stopDetail(expense)}
                {expense.status === 'provisional' ? `, ${expense.daysLeft} days to object` : ''}
              </text>
            </g>
          );
        })}
      </svg>

      <div className={styles.readout} aria-live="polite">
        {position && selected ? (
          <p>
            <strong>{memberName(selected)}</strong> paid{' '}
            <span className="num">{formatAmount(position.paidMinor)}</span> and their share is{' '}
            <span className="num">{formatAmount(position.shareMinor)}</span>.{' '}
            {position.owes.map((debt) => (
              <span key={debt.creditor}>
                They owe {memberName(debt.creditor)}{' '}
                <span className="num">{formatAmount(debt.amountMinor)}</span>.{' '}
              </span>
            ))}
            {position.owed.map((debt) => (
              <span key={debt.debtor}>
                {memberName(debt.debtor)} owes them{' '}
                <span className="num">{formatAmount(debt.amountMinor)}</span>.{' '}
              </span>
            ))}
          </p>
        ) : (
          <p>
            Six shared costs: <span className={styles.finalKey}>three final</span>,{' '}
            <span className={styles.provisionalKey}>three still in their 7-day window</span>. Pick a
            flatmate to follow their line.
          </p>
        )}
      </div>

      <figcaption className="sr-only">
        Example flat with Ayesha, Bilal and Chen.
        {expenses.map((expense) => (
          <span key={expense.id}>
            {' '}
            {expense.title}, {formatAmount(expense.amountMinor)}, paid by{' '}
            {memberName(expense.paidBy)}, shared by {expense.sharedBy.map(memberName).join(', ')},{' '}
            {expense.status}.
          </span>
        ))}
      </figcaption>
      <p className={styles.synthetic}>Illustration. The people and amounts are made up.</p>
    </figure>
  );
}
