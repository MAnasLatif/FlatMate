'use client';

import { useState } from 'react';

import {
  type Debt,
  expenses,
  formatAmount,
  memberName,
  members,
  netPairs,
  pairDebts,
  simplify,
} from '@/lib/flat';

import styles from './settle-up.module.css';

const all = pairDebts(expenses);
const netted = netPairs(all);
const simplified = simplify(netted);

const steps = [
  {
    id: 'all',
    label: 'Every debt',
    debts: all,
    text: 'Six costs leave six debts running both ways between three people.',
  },
  {
    id: 'net',
    label: 'Net off',
    debts: netted,
    text: 'Netting cancels what two people owe each other. Each pair now owes one way only, and FlatMate shows exactly which amounts were offset.',
  },
  {
    id: 'simplify',
    label: 'Simplify',
    debts: simplified,
    text: 'When everyone involved agrees, debts can route through one person. Two payments settle the whole flat, and nobody ends up owing a different amount overall.',
  },
] as const;

// Stations sit on the map's grid: every route between them runs flat or at 45 degrees.
const nodes: Record<string, { x: number; y: number }> = {
  ayesha: { x: 320, y: 80 },
  bilal: { x: 90, y: 310 },
  chen: { x: 550, y: 310 },
};

const lineOf = Object.fromEntries(members.map((member) => [member.id, member.line]));

/**
 * A debt drawn as a route from debtor to creditor, nudged sideways so both
 * directions show. It ends in a terminus bar at the person who is owed.
 */
function Route({ debt }: { debt: Debt }) {
  const from = nodes[debt.debtor];
  const to = nodes[debt.creditor];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  // Perpendicular offset, always to the route's right, so A to B and B to A sit side by side.
  const px = -uy;
  const py = ux;
  const ox = px * 12;
  const oy = py * 12;
  const inset = 50;
  const x1 = from.x + ux * inset + ox;
  const y1 = from.y + uy * inset + oy;
  const x2 = to.x - ux * inset + ox;
  const y2 = to.y - uy * inset + oy;
  const mx = (x1 + x2) / 2 + px * 30;
  const my = (y1 + y2) / 2 + py * 30;
  return (
    <g
      className={styles.route}
      style={{ ['--line-color' as string]: `var(--${lineOf[debt.debtor]})` }}
    >
      <path d={`M${x1} ${y1}L${x2} ${y2}`} className={styles.routeLine} />
      <path
        d={`M${x2 - px * 13} ${y2 - py * 13}L${x2 + px * 13} ${y2 + py * 13}`}
        className={styles.routeEnd}
      />
      <text x={mx} y={my} textAnchor="middle" dominantBaseline="middle" className={styles.amount}>
        {formatAmount(debt.amountMinor)}
      </text>
    </g>
  );
}

export function SettleUp() {
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];

  return (
    <div className={styles.wrap}>
      <div role="group" aria-label="Settle-up step" className={styles.steps}>
        {steps.map((candidate, index) => (
          <button
            key={candidate.id}
            type="button"
            aria-pressed={index === stepIndex}
            className={styles.stepButton}
            onClick={() => setStepIndex(index)}
          >
            <span className={`${styles.stepCount} num`}>{candidate.debts.length}</span>
            {candidate.label}
          </button>
        ))}
      </div>

      <div className={styles.diagram}>
        <svg
          viewBox="0 0 640 400"
          aria-hidden="true"
          focusable="false"
          key={step.id}
          className={styles.svg}
        >
          {step.debts.map((debt) => (
            <Route key={`${debt.debtor}-${debt.creditor}`} debt={debt} />
          ))}
          {members.map((member) => {
            const node = nodes[member.id];
            return (
              <g key={member.id} style={{ ['--line-color' as string]: `var(--${member.line})` }}>
                <circle cx={node.x} cy={node.y} r={34} className={styles.station} />
                <text
                  x={node.x}
                  y={node.y + (node.y < 200 ? -50 : 62)}
                  textAnchor="middle"
                  className={styles.person}
                >
                  {member.name}
                </text>
              </g>
            );
          })}
        </svg>
        <div className={styles.caption} aria-live="polite">
          <p>{step.text}</p>
          <table className={styles.timetable}>
            <caption className="sr-only">{step.label}: who owes whom</caption>
            <tbody>
              {step.debts.map((debt) => (
                <tr key={`${debt.debtor}-${debt.creditor}`}>
                  <th scope="row">
                    <span
                      className={styles.swatch}
                      style={{ ['--line-color' as string]: `var(--${lineOf[debt.debtor]})` }}
                      aria-hidden="true"
                    />
                    {memberName(debt.debtor)} owes {memberName(debt.creditor)}
                  </th>
                  <td className="num">{formatAmount(debt.amountMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
