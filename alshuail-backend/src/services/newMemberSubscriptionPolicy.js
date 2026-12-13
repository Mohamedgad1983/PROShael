import { SUBSCRIPTION_POLICY, clampSubscriptionBalance } from '../constants/subscriptionPolicy.js';
const localDate = value => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : String(value).slice(0,10);
export function subscriptionSinceAddition(start, balance=0, today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuwait',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) {
  if(!start) { return null; }
  const startDate=localDate(start), [y,m,d]=startDate.split('-').map(Number), [ty,tm,td]=today.split('-').map(Number);
  // One monthly instalment at enrolment, then on each monthly anniversary.
  const anniversaryDay=Math.min(d,new Date(Date.UTC(ty,tm,0)).getUTCDate());
  const months=Math.max(0,(ty-y)*12+tm-m+(td>=anniversaryDay?1:0));
  const required=Math.min(SUBSCRIPTION_POLICY.MAX_BALANCE,months*SUBSCRIPTION_POLICY.MONTHLY_FEE);
  const paid=clampSubscriptionBalance(balance), remaining=Math.max(0,required-paid);
  const paidMonths=Math.floor(paid/SUBSCRIPTION_POLICY.MONTHLY_FEE);
  const nextMonth=new Date(Date.UTC(y,m-1+paidMonths,1));
  const nextDay=Math.min(d,new Date(Date.UTC(nextMonth.getUTCFullYear(),nextMonth.getUTCMonth()+1,0)).getUTCDate());
  nextMonth.setUTCDate(nextDay);
  const nextDue=paid>=SUBSCRIPTION_POLICY.MAX_BALANCE?null:nextMonth.toISOString().slice(0,10);
  return {next_payment_due:nextDue,start_date:startDate,total_amount:required,total_required:required,amount:required,paid_amount:paid,current_balance:paid,remaining_amount:remaining,amount_due:remaining,status:remaining>0?'overdue':'active',months_paid_ahead:Math.max(0,Math.floor(paid/SUBSCRIPTION_POLICY.MONTHLY_FEE)-months)};
}
export async function syncSubscriptionSinceAddition(exec,memberId) {
  const member=(await exec('SELECT subscription_started_on,current_balance FROM members WHERE id=$1',[memberId])).rows[0];
  const state=subscriptionSinceAddition(member?.subscription_started_on,member?.current_balance);
  if(!state) { return; }
  await exec(`UPDATE subscriptions SET start_date=$2,end_date=NULL,amount=$3,total_amount=$3,paid_amount=$4,current_balance=$4,
    remaining_amount=$5,status=$6,payment_status=$7,months_paid_ahead=$8,next_payment_due=$9,updated_at=NOW() WHERE member_id=$1`,
  [memberId,state.start_date,state.total_amount,state.paid_amount,state.remaining_amount,state.status,state.remaining_amount>0?'pending':'paid',state.months_paid_ahead,state.next_payment_due]);
  await exec(`UPDATE members SET is_compliant=$2,balance_status=$3,payment_status=$4 WHERE id=$1`,[memberId,state.remaining_amount===0,state.remaining_amount===0?'sufficient':'insufficient',state.remaining_amount===0?'paid':'pending']);
}
