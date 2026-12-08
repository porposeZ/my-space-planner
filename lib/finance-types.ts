export type FinanceKind = 'expense' | 'income' | 'refund' | 'transfer';
export type FinanceTransaction = {id:string;source:'manual'|'alfa';account:string;bankId?:string;at:string;day:string;amount:number;kind:FinanceKind;status:'pending'|'posted'|'cancelled';merchant:string;category:string;note:string;incomeKey?:string|null;billKey?:string|null;linkedId?:string|null;duplicateOf?:string|null;includedInOpening?:boolean;reviewed?:boolean};
export type FinanceRule = {id:string;title:string;amount:number;day:number|null};
export type FinanceSettings = {incomes:FinanceRule[];bills:FinanceRule[];cushion:number|null;opening:{amount:number;at:string;covered:string[];pending?:Record<string,{amount:number;kind:FinanceKind}>}|null;startDay:string|null;paidReviewedMonth:string|null};
export type FinanceState = {settings:FinanceSettings;transactions:FinanceTransaction[];bank:{lastSuccess:string|null;lastAttempt:string|null;error:string|null;statementBalance:number|null;balanceDay:string|null;accountLabel:string|null;scannedThrough:string|null};receipts:{id:string;hash:string}[]};
export type FinancePayload = {revision:number;state:FinanceState;bankConfigured:boolean;today:string;now:string};
