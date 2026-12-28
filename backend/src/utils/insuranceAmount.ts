// Monetary input in reais. A bare integer is reais, never centavos.
// Accept Brazilian currency and the canonical API decimal format without guessing cents.
export function insuranceAmount(input:string): string | undefined {
  const raw=input.trim().replace(/^R\$\s*/i,'');
  let canonical:string;
  if(/^\d+(?:[.,]\d{1,2})?$/.test(raw)) canonical=raw.replace(',','.');
  else if(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw)) canonical=raw.replace(/\./g,'').replace(',','.');
  else return undefined;
  const n=Number(canonical);
  return Number.isFinite(n)&&n>=0&&n<=1e12?n.toFixed(2):undefined;
}
