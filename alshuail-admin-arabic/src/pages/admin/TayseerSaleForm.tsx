import { useState } from 'react';

type Props = {
  role: string;
  status: string;
  working: boolean;
  maximumMonths: number;
  submit: (path: string, payload: FormData) => Promise<void>;
};

const operations: Record<string, { action: string; title: string; fields: string[]; proof?: string }> = {
  approved: { action: 'start_purchase', title: 'بدء الشراء', fields: [] },
  purchasing: { action: 'record_purchase', title: 'توثيق الشراء', fields: ['supplier', 'purchaseURL', 'purchaseDate', 'amount'], proof: 'فاتورة الشراء باسم المؤسسة' },
  purchased: { action: 'prepare_contract', title: 'عرض عقد البيع على المستفيد', fields: ['contractNumber', 'contractDate'], proof: 'نسخة عقد البيع' },
  awaiting_note: { action: 'record_note', title: 'توثيق سند الأمر', fields: ['reference'], proof: 'نسخة سند الأمر' },
  ready: { action: 'record_delivery', title: 'توثيق التسليم', fields: ['deliveryDate', 'notes'], proof: 'إثبات استلام المستفيد' },
  delivered: { action: 'activate', title: 'بدء السداد', fields: [] },
};

const labels: Record<string, string> = {
  supplier: 'المورد', purchaseURL: 'رابط الشراء (اختياري)', feeAmount: 'منه رسوم خدمة بالريال', purchaseDate: 'تاريخ الشراء', amount: 'المبلغ بالريال',
  contractNumber: 'رقم العقد', contractDate: 'تاريخ العقد', reference: 'الرقم المرجعي',
  deliveryDate: 'تاريخ التسليم', notes: 'ملاحظات التسليم', paymentDate: 'تاريخ التحصيل', number: 'رقم القسط',
};

const input = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2';

export default function TayseerSaleForm({ role, status, working, maximumMonths, submit }: Props) {
  const [installmentCount, setInstallmentCount] = useState(1);
  const collecting = ['repaying', 'late', 'defaulted'].includes(status);
  const isCollection = role === 'collections' && collecting;
  const isSettlement = role === 'executive' && collecting;
  const operation = role === 'institution' ? operations[status] : undefined;
  if (!operation && !isCollection && !isSettlement) return null;

  const isContract = operation?.action === 'prepare_contract';
  const fields = operation?.fields || ['number', 'amount', 'paymentDate', 'reference', ...(isSettlement ? ['notes'] : ['feeAmount'])];
  const title = operation?.title || (isSettlement ? 'تسجيل تسوية معتمدة' : 'تسجيل سداد قسط');
  const proof = operation?.proof || (isSettlement ? 'إثبات اعتماد التسوية' : isCollection ? 'إثبات السداد' : '');

  return (
    <form className="space-y-3 rounded-lg border border-stone-200 p-4" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      if (isContract) {
        const installments = Array.from({ length: installmentCount }, (_, index) => ({
          dueDate: data.get(`due_${index}`),
          amount: Math.round(Number(data.get(`amount_${index}`)) * 100),
        }));
        data.set('installments', JSON.stringify(installments));
        for (let index = 0; index < installmentCount; index++) {
          data.delete(`due_${index}`);
          data.delete(`amount_${index}`);
        }
      }
      void submit(operation ? `sale/${operation.action}` : isSettlement ? 'settlements' : 'collections', data);
    }}>
      <h3 className="font-bold">{title}</h3>
      <fieldset disabled={working} className="grid gap-3 sm:grid-cols-2">
        {fields.map(name => (
          <label key={name}>
            {name === 'notes' && isSettlement ? 'سبب التسوية' : labels[name]}
            <input name={name} className={input} required={isSettlement || !['notes', 'purchaseURL', 'feeAmount'].includes(name)} maxLength={2000}
              type={name.endsWith('Date') ? 'date' : ['amount', 'number', 'feeAmount'].includes(name) ? 'number' : name === 'purchaseURL' ? 'url' : 'text'}
              min={name === 'number' ? 1 : name === 'amount' && !isSettlement ? 0.01 : undefined}
              step={name === 'amount' || name === 'feeAmount' ? '0.01' : undefined} />
          </label>
        ))}
        {proof && <label>{proof}<input name="proof" className={input} type="file" required accept="application/pdf,image/png,image/jpeg,image/webp" /></label>}
        {isContract && (
          <>
            <label>عدد الأقساط
              <select className={input} value={installmentCount} onChange={event => setInstallmentCount(Number(event.target.value))}>
                {Array.from({ length: maximumMonths }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
              </select>
            </label>
            {Array.from({ length: installmentCount }, (_, index) => (
              <div key={index} className="space-y-2 rounded-lg bg-stone-100 p-2">
                <strong>القسط {index + 1}</strong>
                <label className="block">تاريخ الاستحقاق<input className={input} name={`due_${index}`} type="date" required /></label>
                <label className="block">القيمة بالريال<input className={input} name={`amount_${index}`} type="number" min="0.01" step="0.01" required /></label>
              </div>
            ))}
          </>
        )}
      </fieldset>
      <button disabled={working} className="rounded-lg bg-emerald-900 px-4 py-2 font-bold text-white disabled:opacity-50">{title}</button>
    </form>
  );
}
