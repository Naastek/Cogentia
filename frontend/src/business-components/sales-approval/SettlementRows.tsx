import { Button, DatePicker, FeedbackNotice, FormField, Input, MoneyText } from '@ds';
import { emptySettlementRow, netAmount, type ApprovalRow } from './settlement';
export function SettlementRows({rows, editable, validation, onChange, referenceBases=[]}: {referenceBases?:Array<{name:string;month:string;amount:string}>;rows:ApprovalRow[];editable:boolean;validation:boolean;onChange:(rows:ApprovalRow[])=>void}) {
  const update = (index:number, patch:Partial<ApprovalRow>) => onChange(rows.map((row,i) => {
    if(i!==index)return row;
    const next={...row,...patch};return {...next,salesAmount:netAmount(next)};
  }));
  return <>{rows.map((row,index)=>{
    const s=row.settlement!;
    const reference=referenceBases.find(item=>item.name===s.personName&&item.month===s.month);
    const updateSettlement=(patch:Partial<NonNullable<ApprovalRow['settlement']>>)=>update(index,{settlement:{...s,...patch}});
    return <section className="sales-approval-form__row" key={index} aria-label={`人员销售数据 ${index+1}`}>
      <div className="sales-approval-form__row-heading"><strong>{s.personName || `人员 ${index+1}`}</strong>{editable&&rows.length>1?<Button variant="ghost" onClick={()=>onChange(rows.filter((_,i)=>i!==index))} aria-label={`移除人员 ${index+1}`}>移除</Button>:null}</div>
      <div className="sales-approval-form__grid">
        <FormField label="销售人员" required error={validation&&!s.personName.trim()?'请填写姓名':undefined}><Input aria-label={`销售人员 ${index+1}`} value={s.personName} onChange={e=>updateSettlement({personName:e.target.value})} disabled={!editable}/></FormField>
        <FormField label="业绩月份" required><DatePicker ariaLabel={`业绩月份 ${index+1}`} mode="month" value={s.month} disabled={!editable} onValueChange={month=>{const defaults=emptySettlementRow(month);update(index,{settlement:{...s,month},startDate:defaults.startDate,endDate:defaults.endDate});}}/></FormField>
        <FormField label="平台（渠道）" required><Input aria-label={`平台（渠道） ${index+1}`} value={row.platform} disabled={!editable} onChange={e=>update(index,{platform:e.target.value})}/></FormField>
        <FormField label="销售周期" required><DatePicker ariaLabel={`销售周期 ${index+1}`} mode="range" defaultView="exact" value={{from:row.startDate,to:row.endDate}} disabled={!editable} onValueChange={v=>update(index,{startDate:v.from,endDate:v.to})}/></FormField>
        {([{key:'grossAmount',label:'原销售额'},{key:'addAmount',label:'增加金额'},{key:'deductAmount',label:'扣减金额（含投流）'}] as const).map(({key,label})=><FormField key={key} label={label} required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(s[key])?'请输入非负金额，最多两位小数':undefined}><Input aria-label={`${label} ${index+1}`} inputMode="decimal" value={s[key]} disabled={!editable} onChange={e=>updateSettlement({[key]:e.target.value})}/></FormField>)}
        <FormField label="计提成销售额" error={validation&&!row.salesAmount?'请检查加减金额，结果不能为负数':undefined}><MoneyText value={row.salesAmount || null}/></FormField>
        <FormField label="提成金额" required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(row.commissionAmount)?'请输入提成金额，最多两位小数':undefined}><Input aria-label={`提成金额 ${index+1}`} inputMode="decimal" value={row.commissionAmount} disabled={!editable} onChange={e=>update(index,{commissionAmount:e.target.value})}/></FormField>
      </div>
      {reference&&row.salesAmount&&reference.amount!==row.salesAmount?<FeedbackNotice tone="warning">统计页计提成额为 <MoneyText value={reference.amount}/>，当前核对表为 <MoneyText value={row.salesAmount}/>。原始金额的小数精度或本次修改产生差异，请确认后再提交。</FeedbackNotice>:null}
    </section>;
  })}{editable?<Button disabled={rows.length>=100} onClick={()=>onChange([...rows,emptySettlementRow(rows[0]?.settlement?.month??new Date().toISOString().slice(0,7))])}>添加人员 / 平台</Button>:null}</>;
}
