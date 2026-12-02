/** The push category a notification type belongs to; people can mute each (FR-08.3). */
export function notificationCategory(type: string): string | null {
  if (type.startsWith('expense.dispute_')) return 'disputes';
  if (type.startsWith('expense.') || type.startsWith('recurring_bill.')) return 'expenses';
  if (
    ['payment.', 'offset.', 'adjustment.', 'deposit.', 'debt_transfer.'].some((p) =>
      type.startsWith(p),
    )
  )
    return 'payments';
  if (['member.', 'join_request.', 'rejoin_invite.'].some((p) => type.startsWith(p)))
    return 'members';
  if (type.startsWith('reminder.')) return 'reminders';
  if (type.startsWith('settlement_period.')) return 'settlement';
  if (type.startsWith('budget.')) return 'budgets';
  return null;
}

export const PUSH_CATEGORIES = [
  'expenses',
  'payments',
  'disputes',
  'members',
  'reminders',
  'settlement',
  'budgets',
] as const;

/**
 * What a push says. Never names, amounts or apartment names: a lock screen
 * is not private (SRS section 8). The app shows the details once opened.
 */
const TEXT: Record<string, string> = {
  'expense.created': 'An expense that includes you was added.',
  'expense.edited': 'An expense that includes you was changed.',
  'expense.voided': 'An expense that included you was cancelled.',
  'expense.bill_paid': 'A bill that includes you was paid.',
  'expense.collector_set': 'You were asked to pay a bill for your apartment.',
  'expense.dispute_raised': 'An expense that includes you was disputed.',
  'expense.dispute_accepted': 'A dispute on an expense that includes you was answered.',
  'expense.dispute_rejected': 'A dispute on an expense that includes you was answered.',
  'expense.dispute_decided': 'A dispute on an expense that includes you was decided.',
  'expense.dispute_withdrawn': 'A dispute on an expense that includes you was withdrawn.',
  'payment.recorded': 'A flatmate recorded a payment to you. Check that it arrived.',
  'payment.proof_added': 'Proof was added to a payment to you.',
  'payment.declined': 'A payment you recorded was declined.',
  'payment.decline_withdrawn': 'An objection to your payment was withdrawn.',
  'payment.confirmed_by_app_policy':
    'Your payment is now final in FlatMate. Nobody objected in time.',
  'payment.voided': 'A payment you are part of was voided.',
  'offset.netted_off': 'Debts between you and a flatmate were netted off.',
  'adjustment.recorded': 'An adjustment between you and a flatmate was recorded.',
  'member.joined': 'Someone joined your apartment.',
  'member.left': 'A member left your apartment.',
  'member.removed': 'A member was removed from your apartment.',
  'member.you_were_removed': 'You were removed from an apartment.',
  'member.role_changed': 'Your role in an apartment changed.',
  'member.expense_permission_changed': 'Your permission to add expenses changed.',
  'settlement_period.closed': 'A settlement period closed. See the summary.',
  'join_request.requested': 'Someone asked to join your apartment.',
  'join_request.approved': 'Your request to join an apartment was approved.',
  'join_request.declined': 'Your request to join an apartment was declined.',
  'rejoin_invite.sent': 'You were invited back to an apartment.',
  'rejoin_invite.declined': 'Someone declined your invitation to rejoin.',
  'recurring_bill.amount_needed': 'A repeatable bill arrived. Enter its amount.',
  'recurring_bill.needs_review': 'A repeatable expense needs its split checked.',
  'reminder.bill_due_soon': 'A bill for your apartment is due soon and not paid yet.',
  'reminder.bill_due_today': 'A bill for your apartment is due today and not paid yet.',
  'reminder.settlement_soon': 'Settlement day is coming up. Check what you owe.',
  'budget.near_limit': 'Your apartment has used 80% of a monthly budget.',
  'budget.over_limit': 'Your apartment has reached a monthly budget.',
  'deposit.recorded': 'A security deposit with your share was recorded.',
  'deposit.share_taken_over': 'A security deposit share of yours changed hands.',
  'deposit.share_refunded': 'Your security deposit share was refunded.',
  'deposit.returned': 'A security deposit you share was returned.',
  'deposit.undone': 'A change to a security deposit you share was undone.',
  'debt_transfer.proposed': 'A flatmate suggested simplifying debts you are part of. Check it.',
  'debt_transfer.declined': 'A suggestion to simplify debts was declined.',
  'debt_transfer.applied': 'Debts you are part of were simplified.',
  'debt_transfer.lapsed': 'A suggestion to simplify debts lapsed.',
};

export const pushText = (type: string) => TEXT[type] ?? 'Something changed in FlatMate.';
